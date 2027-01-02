import * as RowId from "#/timeline/rowId.ts";
import { goesOnNow } from "#/timeline/row.ts";
import type { Row, RowOf } from "#/timeline/row.ts";

/** What is drawn: a row, or the place of what folds, which is empty while it is folded. */
export type Part =
  | { readonly kind: "row"; readonly row: Row; readonly next: Row | undefined }
  | {
      readonly kind: "fold";
      readonly id: string;
      readonly parts: ReadonlyArray<Part>;
      /** Whether it is within the row before it, and not beside that. */
      readonly isWithin?: boolean | undefined;
      /** What stood there without a fold until now, when the turn ended by itself. */
      readonly leaving?: ReadonlyArray<Part>;
    };

const idsOf = (row: Row): ReadonlyArray<string> =>
  "holds" in row
    ? row.holds
    : row.kind === "work-group"
      ? row.works.map(({ id }) => id)
      : row.kind === "subagents"
        ? row.subagents.map(({ id }) => id)
        : [row.id];

/** Whether it is under what folds in a turn. The next prompt is not, nor what goes on now, nor what is asked for. */
export const endsTurn = (row: Row) =>
  row.kind === "news" ||
  row.kind === "turn-fold" ||
  (row.kind === "user" && !row.steer) ||
  row.kind === "working" ||
  row.kind === "request" ||
  row.kind === "gap";

type Header = RowOf<"turn-fold" | "working" | "news">;
/** What says how long a turn took, or takes, or what it was woken by, and unfolds it. */
const isHeader = (row: Row | undefined): row is Header =>
  row?.kind === "turn-fold" || row?.kind === "working" || row?.kind === "news";
/** The name of its fold, which is the same while the turn goes on and once it is over. */
const foldOf = (row: Header) => (row.kind === "working" ? row.groupId : row.id);

/** Rows one after another, each followed by the place of what it opens. */
function withGroups(rows: ReadonlyArray<Row>, after: Row | undefined): ReadonlyArray<Part> {
  return rows.flatMap((row, index): ReadonlyArray<Part> => {
    if (row.kind === "work-group") {
      return [];
    }
    const next = rows[index + 1];
    const part: Part = { kind: "row", row, next: next ?? after };
    const groupId = "groupId" in row ? row.groupId : undefined;
    if (groupId === undefined) {
      return [part];
    }
    const content = next?.kind === "work-group" ? next : undefined;
    const behind = rows[index + 2] ?? after;
    return [
      part,
      {
        kind: "fold",
        id: `${groupId}:fold`,
        parts: content === undefined ? [] : [{ kind: "row", row: content, next: behind }],
      },
    ];
  });
}

interface Section {
  readonly rows: ReadonlyArray<Row>;
  readonly after: Row | undefined;
  readonly parts: ReadonlyArray<Part>;
}

/** A section ends at a header or where its turn ends. Its last row also depends on the next one. */
function sections(rows: ReadonlyArray<Row>, known?: WeakMap<Row, Section>): ReadonlyArray<Part> {
  const all: Array<Part> = [];
  let start = 0;
  while (start < rows.length) {
    const first = rows[start];
    if (first === undefined) {
      break;
    }
    const previous = known?.get(first);
    if (
      previous !== undefined &&
      previous.after === rows[start + previous.rows.length] &&
      previous.rows.every((row, i) => rows[start + i] === row)
    ) {
      all.push(...previous.parts);
      start += previous.rows.length;
      continue;
    }

    const stops = isHeader(first) ? endsTurn : isHeader;
    let end = start + 1;
    for (let row = rows[end]; row !== undefined && !stops(row); row = rows[end]) {
      end += 1;
    }
    const parts = isHeader(first)
      ? foldedParts(rows, start, end, first)
      : withGroups(rows.slice(start, end), rows[end]);
    known?.set(first, { rows: rows.slice(start, end), after: rows[end], parts });
    all.push(...parts);
    start = end;
  }
  return all;
}

export const foldsIn = (rows: ReadonlyArray<Row>) => sections(rows);

/** A folded turn still shows some of its rows, so it has a place before the first and after each of them. */
function foldedParts(rows: ReadonlyArray<Row>, start: number, end: number, first: Header): ReadonlyArray<Part> {
  const parts: Array<Part> = [];
  const held = new Set(first.holds);
  parts.push({ kind: "row", row: first, next: rows[start + 1] });
  let place = foldOf(first);
  let folded: Array<Row> = [];
  const close = (next: Row | undefined) => {
    const isWithin = first.kind === "news" && place === first.id;
    parts.push({
      kind: "fold",
      id: `${place}:fold`,
      parts: withGroups(folded, next),
      ...(isWithin ? { isWithin } : {}),
    });
    folded = [];
  };
  for (let index = start + 1; index < end; index += 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    if (!goesOnNow(row) && idsOf(row).every((id) => held.has(id))) {
      folded.push(row);
    } else {
      close(row);
      // With the group that it opens.
      const more = rows[index + 1]?.kind === "work-group" ? 1 : 0;
      parts.push(...withGroups(rows.slice(index, index + 1 + more), rows[index + 1 + more]));
      index += more;
      place = row.id;
    }
  }
  close(rows[end]);
  return parts;
}

/**
 * As it is drawn: the line of a turn above all of it, under all of it, or not at all. What goes on now has it under
 * messages too that no agent has taken yet.
 */
export function arranged(parts: ReadonlyArray<Part>): ReadonlyArray<Part> {
  const all: Array<Part> = [];
  let below: { readonly part: Part; readonly isLast: boolean } | undefined;
  for (const part of parts) {
    const row = part.kind === "row" ? part.row : undefined;
    if (below !== undefined && !below.isLast && row !== undefined && endsTurn(row)) {
      all.push(below.part);
      below = undefined;
    }
    if (!isHeader(row) || row.kind === "news" || row.place === "above") {
      all.push(part);
    } else if (row.place === "below") {
      below = { part, isLast: row.kind === "working" };
    }
  }
  return below === undefined ? all : [...all, below.part];
}

/** More than fit on a screen: the others are gone at once, where nobody sees it. */
const MOST_LEAVING = 40;

/** Rows that stood together, with the one after them: by that they had their room below. */
interface Leaving {
  readonly rows: ReadonlyArray<Row>;
  readonly next: Row | undefined;
}

/** What of a turn is folded now, by the place in which it stood: after the last row before it that is still there. */
function leavingIn(rows: ReadonlyArray<Row>, before: ReadonlyArray<Row>) {
  const now = new Set(rows.map(({ id }) => id));
  const removed: Array<{ row: Row; next: Row | undefined; after: string | undefined }> = [];
  let after: string | undefined;
  for (const [index, row] of before.entries()) {
    if (endsTurn(row) && row.kind !== "news") {
      after = undefined;
    } else if (now.has(row.id)) {
      after = row.id;
    } else if (!goesOnNow(row)) {
      removed.push({ row, next: before[index + 1], after });
    }
  }
  if (removed.length === 0) {
    return undefined;
  }

  const groups = new Set(rows.flatMap((row) => (row.kind === "work-toggle" ? row.holds : [])));
  const working = new Set(rows.flatMap((row) => (goesOnNow(row) ? row.holds : [])));
  const news = new Set(rows.flatMap((row) => (row.kind === "news" ? row.holds : [])));
  const opens = new Set(rows.flatMap((row) => (row.kind === "news" ? [row.opens] : [])));
  const thought = before.some((row) => row.id === RowId.LIVE_THOUGHT)
    ? rows.flatMap(idsOf).findLast(RowId.isThought)
    : undefined;

  return (header: Header): ReadonlyMap<string, Leaving> => {
    const held = new Set(header.holds);
    const holds = (id: string) =>
      !opens.has(id) &&
      (held.has(id) ||
        groups.has(id) ||
        (header.kind === "working" && working.has(id)) ||
        (header.kind === "news" && news.has(id)));
    if (header.kind === "working" && thought !== undefined && holds(thought)) {
      held.add(RowId.LIVE_THOUGHT);
    }

    const places = new Map<string, Leaving>();
    for (const entry of removed) {
      if (idsOf(entry.row).every(holds)) {
        const place = entry.after ?? foldOf(header);
        places.set(place, { rows: [...(places.get(place)?.rows ?? []), entry.row], next: entry.next });
      }
    }
    return places;
  };
}

interface Place {
  /** What was folded there last. */
  readonly leaving: ReadonlyArray<Part> | undefined;
  /** How often something was folded while the place was there. Each time it is another fold, which begins with that. */
  readonly times: number;
}

/**
 * As `foldsIn`, for one thread again and again: when something of a turn is folded by itself, its place has the rows that
 * stood there before, so that they can fold away. The lines of turns are where they are drawn.
 */
export function makeFolds() {
  const cache = new WeakMap<Row, Section>();
  let before: ReadonlyArray<Row> = [];
  let known: ReadonlyMap<string, Place> = new Map();
  return (rows: ReadonlyArray<Row>): ReadonlyArray<Part> => {
    const wasOpen = new Set(before.flatMap((row) => (isHeader(row) && row.expanded ? [foldOf(row)] : [])));
    const leaving = leavingIn(rows, before);
    const next = new Map<string, Place>();
    let left: ReadonlyMap<string, Leaving> = new Map();
    const parts = sections(rows, cache).map((part): Part => {
      if (part.kind === "row") {
        const { row } = part;
        if (isHeader(row)) {
          // What was open a person has folded.
          const isByItself = leaving !== undefined && !row.expanded && !wasOpen.has(foldOf(row));
          left = isByItself ? leaving(row) : new Map();
        } else if (endsTurn(row)) {
          left = new Map();
        }
        return part;
      }
      const own = left.get(part.id.replace(/:fold$/, ""));
      const last = known.get(part.id);
      const place =
        own === undefined
          ? (last ?? { leaving: undefined, times: 0 })
          : {
              leaving: withGroups(own.rows.slice(-MOST_LEAVING), own.next),
              times: last === undefined ? 0 : last.times + 1,
            };
      next.set(part.id, place);
      return place.leaving === undefined
        ? part
        : {
            kind: "fold",
            id: place.times === 0 ? part.id : `${part.id}#${place.times}`,
            parts: part.parts,
            isWithin: part.isWithin,
            leaving: place.leaving,
          };
    });
    known = next;
    before = rows;
    return arranged(parts);
  };
}
