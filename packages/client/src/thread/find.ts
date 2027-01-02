import { CallId, outermost } from "@loft/domain/CallId";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import { isLeave } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type { ItemPlace, Match } from "@loft/domain/Search";
import type * as Thread from "@loft/domain/Thread";

import { questionsOf } from "#/timeline/mail.ts";
import { callsIn } from "#/timeline/turnIndex.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

// The way from the places that the server finds in a thread to rows on the page. The server knows all of the thread,
// and the page has rows only for what is loaded and unfolded.

/** The turn that has a position; nothing while that is not loaded. */
const turnAt = (turns: ReadonlyArray<Thread.Turn>, position: number): Thread.Turn | undefined =>
  turns.findLast(({ items }) => (items[0]?.position ?? Infinity) <= position);

/** The `data-anchor` of the element that shows a place; nothing while its item is not loaded. */
export function anchorOf(input: TimelineInput, place: ItemPlace): string | undefined {
  const id = RowId.item(place.position);
  const turn = turnAt(input.turns, place.position);
  const item = turn?.items.find(({ position }) => position === place.position);
  if (turn === undefined || item === undefined) {
    return undefined;
  }
  /** Questions of the agent are there in the place of their call. */
  const rowOf = (callId: CallId) =>
    input.requests.find((one) => one.callId === callId && one.ask._tag === "Questions")?.id ?? callId;
  switch (place._tag) {
    case "Call": {
      const { content } = item;
      // What an agent ended with has no row for its call, but one for the files that it gave.
      const isEnd = content._tag === "ToolResult" && content.name === STATUS_TOOL && !content.isError;
      return isEnd ? RowId.part(id, "files") : rowOf(place.callId);
    }
    case "Happening":
      return RowId.happening(place.position, place.index);
    case "Thought":
      return RowId.part(id, "thought");
    case "Error":
      return RowId.part(id, "error");
    case "Text": {
      const { content } = item;
      if (content._tag === "Outcome") {
        return rowOf(content.callId);
      }
      if (content._tag !== "Report") {
        return content._tag === "Assistant" ? RowId.part(id, "text") : id;
      }
      // The answer of a subagent is mostly at the call that started it.
      const isAlone = timelineRows({ ...input, expanded: { has: () => true } }, [turn]).some((row) => row.id === id);
      const child = input.children.find((one) => one.id === content.threadId);
      return isAlone ? id : (child?.parent?.callId ?? id);
    }
  }
}

/** What goes along with the words of an answer, where what it told another agent stands apart from them. */
export function toldBeside(id: string | undefined): string | undefined {
  const name = id === undefined ? undefined : RowId.parse(id);
  return name?._tag === "Item" && name.part === "text" ? RowId.part(RowId.item(name.position), "told") : undefined;
}

/**
 * What has to be open besides, by the names of `TimelineContext`, so that all of what has the ID is on the page. It is
 * in the turn of a place, or in the one before that started a subagent.
 */
export function openingsFor(input: TimelineInput, id: string, position: number): ReadonlySet<string> {
  const ask = input.requests.find((one) => one.id === id)?.ask;
  const questions = ask?._tag === "Questions" ? ask.questions.map((_, index) => RowId.question(id, index)) : [];
  // Itself, a long message, a long command, and long questions. Names that nothing goes by do no harm.
  const asked = questionsOf(input.turns, position);
  const opened = new Set([id, RowId.full(id), RowId.command(id), ...questions, ...asked]);
  const expanded = { has: (name: string) => opened.has(name) || input.expanded.has(name) };
  const turn = turnAt(input.turns, position);
  const isThere = (row: Row) =>
    row.id === id ||
    ("holds" in row && row.holds.includes(id)) ||
    (row.kind === "subagents" && row.subagents.some((one) => one.id === id)) ||
    (row.kind === "user" && row.mail?.answers.some((one) => one.id === id) === true);
  const own = turn === undefined ? [] : [turn];
  const { hasEvents } = input.look.view;
  const withEvents = (one: TimelineInput): TimelineInput =>
    hasEvents ? one : { ...one, look: { ...one.look, view: { ...one.look.view, hasEvents: true } } };
  const some = timelineRows(withEvents({ ...input, expanded }), own).some(isThere) ? own : input.turns;
  // What nobody wants to see may have no row that says it is there.
  const ofTurn = turn === undefined ? [] : [RowId.fold(turn.first), RowId.whole(turn.first)];
  for (;;) {
    const rows = timelineRows({ ...input, expanded }, some);
    const hiding =
      rows.find((row) => "holds" in row && !row.expanded && row.holds.includes(id)) ??
      (hasEvents || rows.some(isThere)
        ? undefined
        : timelineRows(withEvents({ ...input, expanded }), some).find(
            (row) => row.kind === "news" && !row.expanded && row.holds.includes(id),
          ));
    const rest = rows.flatMap((row) =>
      "rest" in row && row.rest?.expanded === false && row.rest.holds.includes(id) ? [row.rest.toggles] : [],
    )[0];
    const list = rows.find((row) => row.kind === "subagents" && row.subagents.some((one) => one.id === id));
    const name =
      hiding === undefined
        ? (rest ?? list?.id ?? (rows.some(isThere) ? undefined : ofTurn.find((one) => !opened.has(one))))
        : "opens" in hiding
          ? hiding.opens
          : "groupId" in hiding
            ? hiding.groupId
            : hiding.id;
    if (name === undefined || opened.has(name)) {
      return opened;
    }
    opened.add(name);
  }
}

/** The rows of leave for calls that something was found in. They say it too, and are counted with the call. */
export function leaveBeside(requests: ReadonlyArray<Request>, matches: ReadonlyArray<Match>): ReadonlyArray<string> {
  const calls = new Set<string>(matches.flatMap(({ place }) => (place._tag === "Call" ? [place.callId] : [])));
  return requests.flatMap(({ id, callId, ask }) => (isLeave(ask) && calls.has(outermost(callId)) ? [id] : []));
}

/** What a call was given, or what it answered. */
const callsAt = (turns: ReadonlyArray<Thread.Turn>, callId: CallId, isAnswer: boolean): ReadonlyArray<Source> =>
  turns.flatMap(({ items }) =>
    items.flatMap(({ position, content }): ReadonlyArray<Source> => {
      const place: ItemPlace = { _tag: "Call", position, callId };
      return isAnswer
        ? content._tag === "ToolResult" && content.callId === callId
          ? [{ place, path: "/text" }]
          : []
        : content._tag === "Assistant" && content.toolCalls.some((call) => call.callId === callId)
          ? [{ place }]
          : [];
    }),
  );

/** Where a text on the page is from. */
export interface Source {
  readonly place: ItemPlace;
  readonly path?: string;
}

const PLACES = { text: "Text", told: "Text", thought: "Thought", error: "Error" } as const;

/** The other way than `anchorOf`: where the texts of a row are from; nothing for what is not stored yet. */
export function sourceOf(turns: ReadonlyArray<Thread.Turn>, id: string, isAnswer: boolean): Source | undefined {
  const name = RowId.parse(id);
  switch (name._tag) {
    case "Item":
      return name.part === "files" || name.part === "cards"
        ? undefined
        : { place: { _tag: PLACES[name.part ?? "text"], position: name.position } };
    case "Happening":
      return { place: name };
    case "Own":
      return callsAt(turns, CallId.make(name.id), isAnswer).at(-1);
    case "Turn":
    case "Around":
    case "Live":
      return undefined;
  }
}

function placeOf(turns: ReadonlyArray<Thread.Turn>, name: RowId.RowId): number {
  switch (name._tag) {
    case "Item":
    case "Happening":
    case "Turn":
      return name.position;
    case "Around":
      return placeOf(turns, name.first);
    case "Live":
      return Infinity;
    case "Own":
      return callsIn(turns).first.get(CallId.make(name.id)) ?? Infinity;
  }
}

/** Where in the thread something on the page is, by its ID; the end for what is not stored yet. */
export const positionOf = (turns: ReadonlyArray<Thread.Turn>, id: string): number => placeOf(turns, RowId.parse(id));
/** The turn that a row is of; nothing while that is not loaded. */
export const turnOfRow = (turns: ReadonlyArray<Thread.Turn>, id: string): Thread.Turn | undefined =>
  turnAt(turns, positionOf(turns, id));

/** Where somebody was: at the end, or at a row, with those that came after it. */
type Reached =
  | { readonly _tag: "End" }
  | { readonly _tag: "Row"; readonly id: string; readonly after: ReadonlyArray<string> };

/**
 * How far back a thread has to be read to show a place where somebody was. Rows about a whole turn say little of that:
 * of a long one only the end may be loaded.
 */
export function startOf(turns: ReadonlyArray<Thread.Turn>, anchor: Reached | undefined): number | undefined {
  if (anchor?._tag !== "Row") {
    return undefined;
  }
  const names = [anchor.id, ...anchor.after].filter((id) => RowId.parse(id)._tag !== "Turn");
  return names.map((id) => positionOf(turns, id)).find((position) => position !== Infinity);
}

/** One of all that match: its place, and which one of those in it. */
export interface Occurrence {
  readonly place: ItemPlace;
  readonly nth: number;
}

export const totalOf = (matches: ReadonlyArray<Match>): number => matches.reduce((sum, { count }) => sum + count, 0);

const isSame = (one: ItemPlace, other: ItemPlace): boolean =>
  one._tag === other._tag &&
  one.position === other.position &&
  (one._tag !== "Call" || (other._tag === "Call" && one.callId === other.callId)) &&
  (one._tag !== "Happening" || (other._tag === "Happening" && one.index === other.index));

/** Its number among all, from 0 on; nothing when it does not match any more. */
export function numberOf(matches: ReadonlyArray<Match>, { place, nth }: Occurrence): number | undefined {
  const index = matches.findIndex((match) => isSame(match.place, place));
  const match = matches[index];
  return match === undefined ? undefined : totalOf(matches.slice(0, index)) + Math.min(nth, match.count - 1);
}

/** The one with a number, which goes round at both ends. */
export function occurrenceAt(matches: ReadonlyArray<Match>, number: number): Occurrence | undefined {
  const total = totalOf(matches);
  let nth = total === 0 ? 0 : ((number % total) + total) % total;
  for (const { place, count } of matches) {
    if (nth < count) {
      return { place, nth };
    }
    nth -= count;
  }
  return undefined;
}

/** The first from a position on, or the very first. */
export function firstFrom(matches: ReadonlyArray<Match>, position: number): Occurrence | undefined {
  const match = matches.find(({ place }) => place.position >= position) ?? matches[0];
  return match === undefined ? undefined : { place: match.place, nth: 0 };
}
