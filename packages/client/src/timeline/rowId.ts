// What rows of a conversation go by on the page, and what is open in them. The server keeps these names, for what a
// person has unfolded and where they were, so each stays as it is.

/** A row that goes by the position of its item, or by a part of what that has. */
export const item = (position: number): string => String(position);
/** Goes by it in place of a position while it is written. */
export const LIVE = "live";
type Part = "text" | "told" | "thought" | "error" | "files" | "cards";
export const part = (of: string, name: Part): string => `${of}:${name}`;
export const LIVE_TEXT = part(LIVE, "text");
export const LIVE_THOUGHT = part(LIVE, "thought");
const LIVE_PARTS: ReadonlySet<string> = new Set([LIVE_TEXT, LIVE_THOUGHT, part(LIVE, "told")]);
/** One of those that woke the agent together. */
export const happening = (position: number, index: number): string => `${position}:${index}`;

/** Rows about a whole turn, which goes by the position of its first item. A fold is at its end, as its beginning may not be loaded. */
export const fold = (turn: number): string => `fold:${turn}:end`;
/** Where a turn is open until somebody folds it: that they did, and that it is open all the same for what is in it. */
export const foldedByHand = (turn: number): string => `folded:${turn}`;
/** That all of an open turn is there, also what a person does not want to see. */
export const whole = (turn: number): string => `unfolded:${turn}`;
/** All names that say how far a turn is open. */
export const ofTurn = (turn: number): ReadonlyArray<string> => [fold(turn), foldedByHand(turn), whole(turn)];
export const working = (turn: number): string => `${turn}:working`;
export const stopped = (turn: number): string => `${turn}:stopped`;
/** The files that a turn has changed. */
export const changed = (turn: number): string => `${turn}:changed`;
/** What it took, in the row of its answer. */
export const price = (turn: number): string => `${turn}:price`;
/** That somebody has shut what is open by itself. */
export const shut = (of: string): string => `${of}:shut`;

/** Work that stands together, by the first of it. */
export const group = (first: string): string => `group:${first}`;
export const isGroup = (name: string): boolean => name.startsWith("group:");
export const groupToggle = (of: string): string => `${of}:toggle`;
export const groupContent = (of: string): string => `${of}:content`;
export const subagents = (first: string): string => `subagents:${first}`;
/** All that came of one thing, by the first of it. */
export const news = (first: string): string => `news:${first}`;

/** A message that no agent has taken yet. */
export const sent = (newId: string): string => `sent:${newId}`;

/** What is not read after a position. */
export const gap = (after: number): string => `gap:${after}`;

/** There is one of each. */
export const ACTIVITY = "live-activity";
export const HANDING_OVER = "handing-over";
export const SUMMING_UP = "summing-up";
export const PENDING_INSTRUCTIONS = "pending-instructions";

/** What unfolds within a row: a long message, the request that an automation sent it for, what stood above
 * it in a service, and a long command. */
export const full = (of: string): string => `${of}:full`;
export const request = (of: string): string => `${of}:request`;
export const before = (of: string): string => `${of}:before`;
export const command = (callId: string): string => `${callId}:command`;
/** One of the questions of a request, by its number. */
export const question = (of: string, index: number): string => `${of}:question:${index}`;

export type RowId =
  | { readonly _tag: "Item"; readonly position: number; readonly part: Part | undefined }
  | { readonly _tag: "Happening"; readonly position: number; readonly index: number }
  | { readonly _tag: "Turn"; readonly position: number }
  /** What stands together, or what unfolds: it is where the first of it is. */
  | { readonly _tag: "Around"; readonly first: RowId }
  /** Not stored yet. */
  | { readonly _tag: "Live" }
  /** A call, a request or a thread by an ID of its own, and what there is one of. */
  | { readonly _tag: "Own"; readonly id: string };

const AROUND = [
  /^group:(?<first>.+):(?:toggle|content)$/s,
  /^(?:group|subagents|news):(?<first>.+)$/s,
  /^(?<first>.+):(?:full|request|before|command|shut)$/s,
];
const TURN = /^(?:fold:(?<folded>\d+)(?::end)?|(?<position>\d+):(?:working|stopped|changed))$/;
const ITEM = /^(?<position>\d+)(?::(?:(?<index>\d+)|(?<part>text|told|thought|error|files|cards)))?$/;
const isPart = (name: string | undefined): name is Part =>
  name === "text" || name === "told" || name === "thought" || name === "error" || name === "files" || name === "cards";

/** What a name says. */
export function parse(name: string): RowId {
  for (const around of AROUND) {
    const { first } = around.exec(name)?.groups ?? {};
    if (first !== undefined) {
      return { _tag: "Around", first: parse(first) };
    }
  }
  if (LIVE_PARTS.has(name)) {
    return { _tag: "Live" };
  }
  const { folded, position = folded } = TURN.exec(name)?.groups ?? {};
  if (position !== undefined) {
    return { _tag: "Turn", position: Number(position) };
  }
  const { position: at, index, part: of } = ITEM.exec(name)?.groups ?? {};
  if (at === undefined) {
    return { _tag: "Own", id: name };
  }
  return index === undefined
    ? { _tag: "Item", position: Number(at), part: isPart(of) ? of : undefined }
    : { _tag: "Happening", position: Number(at), index: Number(index) };
}

export const isThought = (id: string): boolean => id === LIVE_THOUGHT || /^\d+:thought$/.test(id);

/** All that a name is within, itself among them: what is within something is after a `:` or a `/`. */
export const startsOf = (name: string): ReadonlyArray<string> => [
  ...[...name.matchAll(/[:/]/g)].flatMap(({ index }) => (index === 0 ? [] : [name.slice(0, index)])),
  name,
];

/** The name of what was within `was`, or was a group that began with it, now that this goes by another ID; nothing for any other. */
export function moved(name: string, was: string, id: string): string | undefined {
  const [, around = "", inside = ""] = /^(group:)?(.*)$/s.exec(name) ?? [];
  return startsOf(inside).includes(was) ? `${around}${id}${inside.slice(was.length)}` : undefined;
}
