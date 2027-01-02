import { expect, it } from "vite-plus/test";

import { EACH, LONG, LONG_WORDS, WORDS, wordsAt } from "#/timeline/waitingWords.ts";

const during = (what: string, from: number, count: number) =>
  Array.from({ length: count }, (_, index) => wordsAt(what, from + index * EACH));

it("has many words, each of them once and short enough for a phone", () => {
  const all = [...WORDS, ...LONG_WORDS];
  expect(all.length).toBeGreaterThan(200);
  expect(new Set(all).size).toBe(all.length);
  expect(all.filter((words) => words.length > 38)).toEqual([]);
});

it("says the same for a while, and says nothing twice in a wait of many minutes", () => {
  for (const what of ["a", "b", "c", "d", "e", "1798910664203"]) {
    expect(wordsAt(what, 0)).toBe(wordsAt(what, EACH - 1));
    const early = during(what, 0, Math.ceil(LONG / EACH));
    expect(early.every((words) => WORDS.includes(words))).toBe(true);
    const all = during(what, 0, 40);
    expect(new Set(all).size).toBe(all.length);
  }
});

it("begins otherwise the next time, and says of a long wait that it is one", () => {
  const first = Array.from({ length: 50 }, () => wordsAt(crypto.randomUUID(), 0));
  expect(new Set(first).size).toBeGreaterThan(25);
  expect(during("a", LONG, 4).some((words) => LONG_WORDS.includes(words))).toBe(true);
});
