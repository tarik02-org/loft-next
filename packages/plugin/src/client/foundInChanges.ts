import type { CodeLine, DiffLine } from "@loft/domain/LineComment";
import type { ChangedFile } from "@loft/domain/Repository";
import type { Loaded } from "@loft/domain/changes";
import { hunksOf } from "@loft/domain/commentedLines";
import { showHidden } from "@loft/domain/hiddenText";
import * as Listed from "@loft/utils/Listed";
import * as Plural from "@loft/utils/Plural";
import * as SearchWords from "@loft/utils/SearchWords";

/** One of all that match in changes. */
export interface FoundInChanges {
  readonly path: string;
  /** In which line, or else in which name: the one that it has, or the one that it had. */
  readonly place: CodeLine | "name" | "nameBefore";
  /** Which one it is there. */
  readonly nth: number;
  /** A number that grows from the first file to the last, and from line to line. */
  readonly at: number;
}

export const isSameFound = (one: FoundInChanges, other: FoundInChanges): boolean =>
  one.path === other.path &&
  one.nth === other.nth &&
  (typeof one.place === "string" || typeof other.place === "string"
    ? one.place === other.place
    : one.place.side === other.place.side && one.place.number === other.place.number);

interface InLine {
  readonly line: CodeLine;
  readonly nth: number;
  /** How far down in the file it is, from 0 to 1. */
  readonly depth: number;
}

const codeLineOf = ({ old, new: now }: DiffLine): CodeLine =>
  now === null ? { side: "old", number: old ?? 0 } : { side: "new", number: now };

/** What was found last in each: files come one by one, and all others are as they were. */
const known = new WeakMap<object, { readonly phrase: string; readonly found: ReadonlyArray<InLine> }>();

function inLines({ diff }: Loaded, phrase: string): ReadonlyArray<InLine> {
  const before = known.get(diff.hunks);
  if (before?.phrase === phrase) {
    return before.found;
  }
  const lines = hunksOf(diff).flat();
  const found = lines.flatMap((line, index) =>
    SearchWords.occurrencesIn(line.text, [phrase]).map((_, nth) => ({
      line: codeLineOf(line),
      nth,
      depth: (index + 1) / (lines.length + 1),
    })),
  );
  known.set(diff.hunks, { phrase, found });
  return found;
}

/** Where a line of a file is among all, as `at` says it of what is found. */
export function depthOf(files: ReadonlyArray<ChangedFile>, path: string, line: CodeLine | undefined, one?: Loaded) {
  const index = files.findIndex((file) => file.path === path);
  if (line === undefined || one === undefined) {
    return Math.max(0, index);
  }
  const lines = hunksOf(one.diff).flat();
  const at = lines.findIndex((other) => (other[line.side] ?? 0) >= line.number);
  return Math.max(0, index) + (at === -1 ? lines.length : at + 1) / (lines.length + 1);
}

export interface LookedThrough {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly loaded: ReadonlyMap<string, Loaded>;
  /** Why those of single files could not be read. */
  readonly errors: ReadonlyMap<string, string>;
  /** Whether there are more files than these. */
  readonly isCut: boolean;
}

const isLeftOut = ({ folds }: ChangedFile, { diff, isTooLong = false }: Loaded) =>
  isTooLong || (folds === "noDiff" && diff.hunks.length === 0);

/** A phrase in the names and the lines of changed files, as they stand below each other. */
export function findInChanges({ files, loaded, errors, isCut }: LookedThrough, phrase: string) {
  const found: FoundInChanges[] = [];
  const awaited: number[] = [];
  let unread = 0;
  let leftOut = 0;
  for (const [index, file] of files.entries()) {
    const { path, from } = file;
    for (const [place, name] of [
      ["nameBefore", from],
      ["name", path],
    ] as const) {
      for (const nth of SearchWords.occurrencesIn(showHidden(name ?? ""), [phrase]).keys()) {
        found.push({ path, place, nth, at: index });
      }
    }
    const one = loaded.get(path);
    if (one !== undefined) {
      leftOut += isLeftOut(file, one) ? 1 : 0;
      for (const { line, nth, depth } of inLines(one, phrase)) {
        found.push({ path, place: line, nth, at: index + depth });
      }
    } else if (errors.has(path)) {
      unread += 1;
    } else {
      awaited.push(index);
    }
  }
  const lacks = [
    ...(unread === 0 ? [] : [`${Plural.count(unread, "file")} couldn't be read`]),
    ...(leftOut === 0 ? [] : [`the lines of ${Plural.count(leftOut, "file")} aren't shown`]),
    ...(isCut ? ["there are more files than are shown here"] : []),
  ];
  return {
    found,
    /** Which files still have their lines to come, by their numbers. */
    awaited,
    /** In words, why there may be more. */
    lacks: lacks.length === 0 ? undefined : `There may be more: ${Listed.and(lacks)}.`,
  };
}

/** The number of the first one from a place on, or else of the first of all. */
export const firstFoundFrom = (found: ReadonlyArray<FoundInChanges>, from: number): number =>
  Math.max(
    0,
    found.findIndex(({ at }) => at >= from),
  );

/** Whether that can't be another one any more, as the lines of all files before it are here. */
export function isFirstSure(
  { found, awaited }: Pick<ReturnType<typeof findInChanges>, "found" | "awaited">,
  from: number,
): boolean {
  const first = found[firstFoundFrom(found, from)];
  const file = Math.floor(from);
  return first === undefined
    ? awaited.length === 0
    : first.at >= from
      ? !awaited.some((index) => index >= file && index < first.at)
      : !awaited.some((index) => index >= file || index < first.at);
}
