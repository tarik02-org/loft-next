import { goesOnNow } from "#/timeline/row.ts";
import type { Row } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/** Something that is over with nothing in its place, and after what it stood. */
export interface Gone {
  readonly name: string;
  readonly after: string | undefined;
  readonly row: Row;
}

export interface Names {
  /** By the IDs of the rows. */
  readonly of: ReadonlyMap<string, string>;
  /** Rows that somebody is to see come, by their names. */
  readonly arriving: ReadonlySet<string>;
  readonly gone: ReadonlyArray<Gone>;
  /** What is stored now and was live until now: the ID that it had, and its own. */
  readonly stored: ReadonlyArray<readonly [was: string, id: string]>;
}

/** What folds away once it is over, beside what goes on now. */
const isPassing = ({ kind, id }: Row) => kind === "working" || kind === "handover" || id === RowId.PENDING_INSTRUCTIONS;

const gapsIn = (rows: ReadonlyArray<Row>): string =>
  rows.flatMap((row) => (row.kind === "gap" ? [`${row.gap.after}-${row.gap.upTo}`] : [])).join(" ");

/** Of a long text the stored row has only the beginning, and the live one may lack the last words. */
const isSameText = (one: string, other: string) => one.startsWith(other) || other.startsWith(one);

/** The thoughts that a row holds or is. */
const thoughtsIn = (row: Row): ReadonlyArray<string> =>
  (row.kind === "work" ? [row.id] : "holds" in row ? row.holds : []).filter(RowId.isThought);

/** Cards whose answers do not stand where they did: something that was above them is under them now. */
function movedIn(before: ReadonlyArray<Row>, rows: ReadonlyArray<Row>): ReadonlySet<string> {
  const placeOf = new Map(rows.map(({ id }, index) => [id, index]));
  return new Set(
    before.flatMap(({ id, kind }, index) => {
      const now = placeOf.get(id);
      return kind === "request" &&
        now !== undefined &&
        rows[now]?.kind === "answered" &&
        before.slice(0, index).some((one) => (placeOf.get(one.id) ?? -1) > now)
        ? [id]
        : [];
    }),
  );
}

/** All that was stored since the page last showed the rows: React may drop a render, and what only that one was told. */
export function makeStored() {
  let all: Names["stored"] = [];
  return {
    withThose: (stored: Names["stored"]): Names["stored"] => {
      all = [...all.filter(([was]) => !stored.some(([now]) => now === was)), ...stored];
      return all;
    },
    onShown: () => {
      all = [];
    },
  };
}

/** The names that are open of what was live, each with the one it has once that is stored. */
export const renamed = (open: ReadonlySet<string>, stored: Names["stored"]) =>
  stored.length === 0
    ? []
    : [...open].flatMap((name) =>
        stored.flatMap(([was, id]) => {
          const now = RowId.moved(name, was, id);
          return now === undefined ? [] : [[name, now] as const];
        }),
      );

/**
 * Names for the rows of one thread, again and again, by which what is live stays the same thing on the page when it is
 * stored, or when it turns into what came of it. A message has the name that it was sent under until the agent has it.
 * `isSeen` is asked with other rows: whether somebody is to see now what comes. With other gaps nobody is: what was read
 * in one was there before.
 */
export function makeNames() {
  let before: ReadonlyArray<Row> = [];
  let names: ReadonlyMap<string, string> = new Map();
  let thoughtsBefore: ReadonlySet<string> = new Set();
  let count = 0;
  let last: Names = { of: names, arriving: new Set(), gone: [], stored: [] };
  return (rows: ReadonlyArray<Row>, isSeen: () => boolean): Names => {
    if (rows === before) {
      return last;
    }
    const isRead = gapsIn(rows) !== gapsIn(before);
    const isPlayed = !isRead && isSeen();
    const known = new Map(before.map((row) => [row.id, row]));
    const now = new Set(rows.map(({ id }) => id));
    const activity = before.find(goesOnNow);
    const isActivityOver = activity !== undefined && !rows.some(goesOnNow);
    const text = known.get(RowId.LIVE_TEXT);
    const used = new Set<string>();
    const next = new Map<string, string>();
    const arriving = new Set<string>();
    const give = (id: string, name: string | undefined) => {
      if (name === undefined || used.has(name)) {
        return false;
      }
      used.add(name);
      next.set(id, name);
      return true;
    };
    const isNew = (row: Row) => !known.has(row.id);
    const fresh = rows.filter(isNew);
    const stored: Array<readonly [string, string]> = [];
    for (const row of fresh) {
      if (row.kind === "user" && row.item?.content._tag === "User") {
        give(row.id, names.get(row.item.content.sentAs ?? ""));
      } else if (row.kind === "assistant" && row.item !== undefined && text?.kind === "assistant") {
        if (isSameText(row.text, text.text)) {
          give(row.id, names.get(RowId.LIVE_TEXT));
          stored.push([RowId.LIVE_TEXT, row.id]);
        }
      } else if (row.kind === "work" && row.work.content._tag === "Thought" && row.id !== RowId.LIVE_THOUGHT) {
        give(row.id, names.get(RowId.LIVE_THOUGHT));
      } else if (row.kind === "note" && row.item?.content._tag === "Handover") {
        give(row.id, names.get(RowId.HANDING_OVER));
      } else if (row.kind === "note" && row.item?.content._tag === "Instructions") {
        // One that is only read now, of long ago, is no heir of what is still to come.
        if (!now.has(RowId.PENDING_INSTRUCTIONS) && give(row.id, names.get(RowId.PENDING_INSTRUCTIONS))) {
          stored.push([RowId.PENDING_INSTRUCTIONS, row.id]);
        }
      } else if (row === rows.at(-1) && row.kind === "note" && row.item?.content._tag === "Compaction") {
        // Before a message it stands above that, and is no longer at the end.
        give(row.id, names.get(RowId.SUMMING_UP));
      } else if (row.kind === "news") {
        // Until now the first of it stood there by itself.
        give(row.id, names.get(row.all[0].id));
      } else if (row.kind === "turn-fold" || row.kind === "working") {
        // The turn is over, or goes on once more.
        const other = row.kind === "working" ? "turn-fold" : "working";
        give(row.id, names.get(before.findLast(({ kind, id }) => kind === other && !now.has(id))?.id ?? ""));
      }
    }
    const thoughts = rows.flatMap(thoughtsIn);
    const thought = thoughts.findLast((id) => !thoughtsBefore.has(id) && id !== RowId.LIVE_THOUGHT);
    if (thoughtsBefore.has(RowId.LIVE_THOUGHT) && thought !== undefined) {
      stored.push([RowId.LIVE_THOUGHT, thought]);
    }
    // What the agent did last folds into the line that says so, or its place is that of the answer.
    if (isActivityOver) {
      const heir =
        fresh.findLast((row) => (row.kind === "work" || row.kind === "work-toggle") && !next.has(row.id)) ??
        fresh.findLast((row) => row.kind === "assistant" && !next.has(row.id));
      if (heir !== undefined) {
        give(heir.id, names.get(activity.id));
      }
    }
    // A card at the end may have its answer further up, where it was asked. It goes from where it was.
    const moved = isPlayed ? movedIn(before, rows) : new Set<string>();
    for (const id of moved) {
      used.add(names.get(id) ?? id);
    }
    const first = rows.findIndex((row) => !isNew(row));
    for (const [index, row] of rows.entries()) {
      if (next.has(row.id) || give(row.id, names.get(row.id))) {
        continue;
      }
      let name = row.id;
      while (used.has(name) || (name !== row.id && names.has(name))) {
        count += 1;
        name = `${row.id}#${count}`;
      }
      give(row.id, name);
      // What is before all that was here is only read later. A message at the end is just there: what goes up for it is
      // the conversation.
      const isLastWord = row.kind === "user" && index === rows.length - 1;
      if (isPlayed && first !== -1 && index > first && !isLastWord && row.kind !== "work-group") {
        arriving.add(name);
      }
    }
    const gone = isPlayed
      ? before.flatMap((row, index): ReadonlyArray<Gone> => {
          const name = names.get(row.id) ?? row.id;
          const place = row.kind === "working" ? row.place : "above";
          const previous =
            place === "below" ? before.findLast(({ id }) => id !== row.id && now.has(id)) : before[index - 1];
          return moved.has(row.id) || ((isPassing(row) || goesOnNow(row)) && place !== "hidden" && !used.has(name))
            ? [{ name, row, after: previous === undefined ? undefined : names.get(previous.id) }]
            : [];
        })
      : [];
    before = rows;
    names = next;
    thoughtsBefore = new Set(thoughts);
    last = { of: next, arriving, gone, stored };
    return last;
  };
}

/** How many places of what is gone are kept: they are empty as soon as it has folded away. */
const MOST_GONE = 4;

/** What is gone by the name of the row that it stood after: its place has to stay there while it folds away. */
export function makePlaces() {
  let last: ReadonlyArray<Gone> | undefined;
  let all: ReadonlyArray<Gone> = [];
  return (gone: ReadonlyArray<Gone>): ReadonlyMap<string, ReadonlyArray<Gone>> => {
    if (gone !== last) {
      last = gone;
      all = [...all, ...gone].slice(-MOST_GONE);
    }
    return Map.groupBy(all, ({ after }) => after ?? "");
  };
}
