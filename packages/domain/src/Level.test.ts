import { expect, it } from "vite-plus/test";

import { MadeLevelId } from "./LevelId.ts";
import { visibleLevels } from "./LevelList.ts";
import { isWithin, levelNamed, problemWithLevel, strictestLevel } from "./Level.ts";
import type { Level } from "./Level.ts";
import type { LevelId } from "./LevelId.ts";
import { chainOf } from "./Permission.ts";
import type { Line } from "./Permission.ts";

it("finds what is there in the place of one that was removed, and the least for one that never was", () => {
  const [first, second, unknown] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}` as LevelId);
  const made: ReadonlyArray<Level> = [
    { id: first ?? "read", name: "Night", lines: [], replacedBy: second ?? null },
    { id: second ?? "read", name: "Late", lines: [], replacedBy: "colleague" },
  ];
  expect(levelNamed(made, first ?? "full").name).toBe("Colleague");
  expect(levelNamed(made, unknown ?? "full").name).toBe("Read only");
});

const FOLLOWS = ["read", "ask", "colleague", "work", "full"] as const;
const made = (...lines: ReadonlyArray<Line>): Level => ({ ...levelNamed([], "work"), name: "Night", lines });
const within = (other: LevelId) => FOLLOWS.filter((id) => isWithin(levelNamed([], id), levelNamed([], other)));
it("knows which go no further than one of them", () => {
  for (const [at, id] of FOLLOWS.entries()) {
    expect([id, within(id)]).toEqual([id, FOLLOWS.slice(0, at + 1)]);
  }
  const work = levelNamed([], "work");
  const writes = { _tag: "Tools", category: "write" } as const;
  // Allowed anyway, but some policy may have it asked on the other.
  expect(isWithin(made({ thing: writes, word: "allow" }), work)).toBe(false);
  expect(isWithin(made({ thing: writes, word: "never" }), work)).toBe(true);
  expect(isWithin(work, made({ thing: writes, word: "never" }))).toBe(false);
  // Full access alone looks beyond the family unasked, which none of its rules says.
  const copy = made(...levelNamed([], "full").lines);
  expect([isWithin(copy, levelNamed([], "full")), isWithin(levelNamed([], "full"), copy)]).toEqual([true, false]);
});

const looking = (id: string, thing: Line["thing"]): Level => ({
  ...made({ thing: { _tag: "Own", what: "files.change" }, word: "never" }, { thing, word: "never" }),
  id: id as LevelId,
});
it("finds the strictest of several, also of two that are there to look", () => {
  const read = levelNamed([], "read");
  const still: Level = {
    ...read,
    id: "00000000-0000-4000-8000-000000000001" as LevelId,
    lines: read.lines.map(({ thing }) => ({ thing, word: "never" })),
  };
  expect(strictestLevel([read, still])).toBe(still);
  // Neither of these goes no further than the other.
  const noThreads = looking("00000000-0000-4000-8000-000000000002", { _tag: "Own", what: "threads" });
  const noWriting = looking("00000000-0000-4000-8000-000000000003", { _tag: "Tools", category: "write" });
  expect(strictestLevel([noThreads, noWriting])).toEqual(read);
  expect(strictestLevel([levelNamed([], "full"), read, levelNamed([], "ask")])).toEqual(read);
});

it("does not offer an Allow that loses to a final or more exact rule", () => {
  const one = { _tag: "Tool", tool: "issues/create" } as const;
  const all = { _tag: "Set", set: "issues" } as const;
  const chains = [[one, all, { _tag: "Tools", category: "write" }]] as const;
  expect(problemWithLevel(levelNamed([], "read"), [one], "allow", chains)).toBeDefined();
  const blocked = made({ thing: all, word: "never" });
  const specific = made({ thing: one, word: "ask" });

  expect(problemWithLevel(blocked, [one], "allow", chains)).toBeDefined();
  expect(problemWithLevel(specific, [all], "allow", chains)).toBeDefined();
  expect(problemWithLevel(specific, [all], "never", chains)).toBeUndefined();
  expect(problemWithLevel(made({ thing: all, word: "ask" }), [one], "allow", chains)).toBeUndefined();
});

it("lets an explicit rule for all equipment cover sandboxes on a copy of Colleague", () => {
  const chain = chainOf({ kind: "environment.create", target: "node" });
  const all = { _tag: "Own", what: "bring" } as const;
  expect(problemWithLevel(levelNamed([], "colleague"), [all], "allow", [chain])).toBeUndefined();
});

it("orders visible choices without changing the level a thread has", () => {
  const id = MadeLevelId.make("00000000-0000-4000-8000-000000000001");
  const levels = [{ ...made(), id }];
  const shown = visibleLevels(levels, { levelOrder: [id, "full", "work", id], hiddenLevels: ["work", "ask"] });
  expect(shown.map((level) => level.name)).toEqual(["Night", "Full access", "Read only", "Colleague"]);
  expect(levelNamed(levels, "work").name).toBe("Standard");
  expect(visibleLevels(levels, { hiddenLevels: [...FOLLOWS, id] })).toEqual([]);
});
