import * as Latin from "@loft/utils/Latin";

import type { MemoryLine, MemoryScope } from "../Memory.ts";
import type { Reach } from "./Memories.ts";

/** Of a first message: a file that somebody has pasted says no more by its end. */
const LONGEST = 20_000;

const SHORTEST_WORD = 3;
/** Where the ends begin that a word has in Ukrainian and English: `причал` and `причалів` are one. */
const STEM = 5;

const stemsOf = (latin: string): ReadonlySet<string> =>
  new Set(
    (latin.match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter((word) => word.length >= SHORTEST_WORD)
      .map((word) => word.slice(0, STEM)),
  );

/**
 * Each doubling counts from the fourth time on, and no single look before: a list must not become another one because
 * somebody has read what is in it, or what is not.
 */
const oftenRead = (readCount: number): number => (readCount < 4 ? 0 : Math.floor(Math.log2(readCount)) - 1);

/** Where a thread is itself, without what is above it and beside it. */
interface Here {
  readonly own: Pick<Reach["own"], "id">;
  readonly zone: Pick<Reach["zone"], "repositories">;
}
const isOfHere = (scope: MemoryScope, { own, zone }: Here): boolean =>
  scope._tag === "Environment" ||
  (scope._tag === "Project" && scope.projectId === own.id) ||
  (scope._tag === "Repository" && zone.repositories.includes(scope.repository));

/** What one doubling counts, and that it is of here, beside the 1 that the likest has for its words. */
const STEP = 1 / 8;

/** The same order for the same memories, whoever has looked at them since. */
export const inOrder = (a: MemoryLine, b: MemoryLine): number =>
  Number(b.isPinned) - Number(a.isPinned) ||
  b.changedAt - a.changedAt ||
  a.name.localeCompare(b.name, "en") ||
  a.id.localeCompare(b.id, "en");

/** How much each has of the words of a text, where a word counts more the fewer memories have it. */
const withWords = (memories: ReadonlyArray<MemoryLine>, text: string) => {
  const wanted = stemsOf(Latin.written(text.slice(0, LONGEST)).text);
  const all = memories.map((memory) => ({ memory, stems: stemsOf(Latin.of(`${memory.name} ${memory.description}`)) }));

  const having = new Map<string, number>();
  for (const stem of all.flatMap(({ stems }) => [...stems])) {
    having.set(stem, (having.get(stem) ?? 0) + 1);
  }

  return all.map(({ memory, stems }) => ({
    memory,
    words: [...stems]
      .filter((stem) => wanted.has(stem))
      .reduce((sum, stem) => sum + Math.log(1 + all.length / (having.get(stem) ?? 1)), 0),
  }));
};

/** Those with at least one of the words, the likest first. */
export const likest = (memories: ReadonlyArray<MemoryLine>, text: string): ReadonlyArray<MemoryLine> =>
  withWords(memories, text)
    .filter(({ words }) => words > 0)
    .toSorted((one, other) => other.words - one.words || inOrder(one.memory, other.memory))
    .map(({ memory }) => memory);

/**
 * The most useful first, for a thread that begins with such a text: those that have its words, and those that agents
 * read often, as what every task needs is in no message.
 */
export function nearestFirst(memories: ReadonlyArray<MemoryLine>, text: string, here: Here): ReadonlyArray<MemoryLine> {
  const alike = withWords(memories, text);
  const most = Math.max(1, ...alike.map(({ words }) => words));

  return alike
    .map(({ memory, words }) => ({
      memory,
      near: words / most + STEP * (oftenRead(memory.readCount) + Number(isOfHere(memory.scope, here))),
    }))
    .toSorted((one, other) => other.near - one.near || inOrder(one.memory, other.memory))
    .map(({ memory }) => memory);
}
