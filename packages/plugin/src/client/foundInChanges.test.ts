import type { ChangedFile } from "@loft/domain/Repository";
import type { Loaded } from "@loft/domain/changes";
import { loadedFrom } from "@loft/ui/patch";
import { expect, it } from "vite-plus/test";

import { depthOf, findInChanges, firstFoundFrom, isFirstSure } from "./foundInChanges.ts";

const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  from: null,
  kind: "Modified",
  added: 1,
  removed: 1,
  ...more,
});
const patch = (path: string, ...lines: ReadonlyArray<string>) => {
  const [old, now] = ["+", "-"].map((sign) => lines.filter((line) => !line.startsWith(sign)).length);
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -7,${old} +7,${now} @@\n${lines.join("\n")}\n`;
};
const all = (...of: ReadonlyArray<readonly [ChangedFile, string | undefined, boolean?]>) => ({
  files: of.map(([one]) => one),
  loaded: new Map<string, Loaded>(
    of.flatMap(([one, text, isTooLong = false]) =>
      text === undefined ? [] : [[one.path, loadedFrom(one, { text, isTooLong })]],
    ),
  ),
  errors: new Map<string, string>(),
  isCut: false,
});
const placesIn = ({ found }: ReturnType<typeof findInChanges>) =>
  found.map(
    ({ path, place, nth }) => `${path} ${typeof place === "string" ? place : place.side + place.number} ${nth}`,
  );

it("finds a phrase in names and in lines, in the order in which they stand, and a line that stays only once", () => {
  const tide = file("src/tide.ts", { kind: "Renamed", from: "src/Tides.ts" });
  const changes = all(
    [tide, patch("src/tide.ts", " The tide of tides", "-low TIDE", "+high tide")],
    [file("b.ts"), patch("b.ts", "-a tide", "+nothing")],
  );
  expect(placesIn(findInChanges(changes, "tide"))).toEqual([
    "src/tide.ts nameBefore 0",
    "src/tide.ts name 0",
    "src/tide.ts new7 0",
    "src/tide.ts new7 1",
    "src/tide.ts old8 0",
    "src/tide.ts new8 0",
    "b.ts old7 0",
  ]);
});

it("says what it did not look through, and nothing of files that have no lines", () => {
  const changes = all(
    [file("picture.png", { added: null, removed: null }), "\nBinary files a/picture.png and b/picture.png differ\n"],
    [file("long.ts"), "", true],
    [file("yarn.lock", { folds: "noDiff" }), "\nBinary files a/yarn.lock and b/yarn.lock differ\n"],
    [file("away.ts"), undefined],
  );
  expect(findInChanges({ ...changes, files: changes.files.slice(0, 1) }, "x").lacks).toBeUndefined();
  const some = findInChanges({ ...changes, errors: new Map([["away.ts", "It is asleep"]]), isCut: true }, "x");
  expect(some.awaited).toEqual([]);
  expect(some.lacks).toBe(
    "There may be more: 1 file couldn't be read, the lines of 2 files aren't shown, and there are more files than are shown here.",
  );
  expect(findInChanges(changes, "x").awaited).toEqual([3]);
});

it("goes on from where somebody is, and not before the files on the way are read", () => {
  const [a, b, c] = [file("a.ts"), file("b.ts"), file("c.ts")];
  const [inA, inC] = [patch("a.ts", "+one"), patch("c.ts", "+one", "+two", "+one")];
  const known = [
    [a, inA],
    [b, patch("b.ts", "+two")],
    [c, inC],
  ] as const;
  const changes = all(...known);
  const line = { side: "new", number: 8 } as const;
  const from = depthOf(changes.files, "c.ts", line, changes.loaded.get("c.ts"));
  const { found } = findInChanges(changes, "one");
  expect(found[firstFoundFrom(found, from)]?.place).toEqual({ side: "new", number: 9 });
  expect(found[firstFoundFrom(found, 1)]?.path).toBe("c.ts");

  const coming = findInChanges(all([a, inA], [b, undefined], [c, inC]), "one");
  expect(isFirstSure(coming, 0)).toBe(true);
  expect(isFirstSure(coming, 1)).toBe(false);
  expect(isFirstSure(coming, 2)).toBe(true);
  // After the last one it goes on with the first.
  expect(isFirstSure(coming, 3)).toBe(true);
  expect(isFirstSure(findInChanges(all([a, undefined], [c, inC]), "one"), 2)).toBe(false);
  expect(isFirstSure(findInChanges(all([a, undefined], [c, inC]), "three"), 0)).toBe(false);
});
