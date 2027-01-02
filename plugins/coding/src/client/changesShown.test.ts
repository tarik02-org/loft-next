import { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import type { ChangedFile } from "@loft/domain/Repository";
import { expect, it } from "vite-plus/test";

import { canBegin, carriedChanges, filesRead } from "./changesShown.ts";

const file = (path: string): ChangedFile => ({ path, from: null, kind: "Modified", added: 1, removed: 1 });
const files = ["a", "b", "c", "d", "e", "f", "g"].map(file);
const none = new Set<string>();
const read = (looking: Partial<Parameters<typeof filesRead>[1]>) =>
  filesRead(files, { near: none, folded: none, start: undefined, isSearched: false, ...looking }).map(
    ({ path }) => path,
  );
const at = (start: string | undefined, folded: ReadonlySet<string> = none) => ({ start, folded });

it("reads the first files, those that somebody is near to, and the one that the view begins at", () => {
  expect(read({})).toEqual(["a", "b", "c", "d"]);
  expect(read({ near: new Set(["g"]), start: "f" })).toEqual(["a", "b", "c", "d", "f", "g"]);
  // Nobody sees the lines of a folded one, and no other is read in its place.
  expect(read({ folded: new Set(["b", "g"]), near: new Set(["g"]) })).toEqual(["a", "c", "d"]);
  // But they are to be found.
  expect(read({ folded: new Set(["b", "g"]), isSearched: true })).toEqual(files.map(({ path }) => path));
});

it("begins at the top at once, and at another file once its lines are there", () => {
  const nothing = { loaded: new Map(), errors: new Map() };
  expect(canBegin([], at(undefined), nothing)).toBe(false);
  expect(canBegin(files, at(undefined), nothing)).toBe(true);
  expect(canBegin(files, at("f"), nothing)).toBe(false);
  expect(canBegin(files, at("f"), { ...nothing, loaded: new Map([["f", {}]]) })).toBe(true);
  // It would wait for good for what cannot be read, or is not asked for.
  expect(canBegin(files, at("f"), { ...nothing, errors: new Map([["f", "too large"]]) })).toBe(true);
  expect(canBegin(files, at("f", new Set(["f"])), nothing)).toBe(true);
});

it("gives a message files and folders of the repository, by their whole paths", () => {
  const repository = { id: RepositoryId.make("1"), path: "/a/loft" };
  expect(carriedChanges(ProjectId.make("p"), repository, ["src/a.ts", "src/web/"])).toEqual([
    { mention: { kind: "file", id: "p/repository:1/src/a.ts", label: "a.ts" }, path: "/a/loft/src/a.ts" },
    { mention: { kind: "file", id: "p/repository:1/src/web/", label: "web/" }, path: "/a/loft/src/web/" },
  ]);
});
