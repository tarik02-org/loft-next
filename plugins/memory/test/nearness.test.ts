import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "@effect/vitest";

import { MemoryId } from "../src/Memory.ts";
import type { MemoryLine } from "../src/Memory.ts";
import { nearestFirst } from "../src/server/nearness.ts";
import { ASKED, NOTES } from "./harborNotes.ts";

const line = (name: string, description: string, more: Partial<MemoryLine> = {}): MemoryLine => ({
  id: MemoryId.make(name),
  version: 1,
  name,
  description,
  type: "project",
  scope: { _tag: "Global" },
  isPinned: false,
  isByAgent: true,
  threadId: null,
  createdAt: 0,
  changedAt: 0,
  lastReadAt: null,
  readCount: 0,
  ...more,
});
const MEMORIES = NOTES.map(([name, description]) => line(name, description));
const AT = { own: { id: ProjectId.make("p") }, zone: { repositories: [] } };
/** The first twelve. The needed one is the oldest, so that it is behind all others that are as near. */
const shownFor = (memories: ReadonlyArray<MemoryLine>, message: string, needed: string) =>
  nearestFirst(
    memories.map((one) => ({ ...one, changedAt: one.name === needed ? 0 : 1 })),
    message,
    AT,
  )
    .slice(0, 12)
    .map(({ name }) => name);

it("has the one that a thread needs among the first twelve, unless the two have no word in common", () => {
  const missed = ASKED.filter(([message, needed]) => !shownFor(MEMORIES, message, needed).includes(needed));
  expect(ASKED).toHaveLength(44);
  expect(missed.map(([, needed]) => needed)).toEqual([
    "react-table-virtualised",
    "tariff-calculation",
    "email-delivery-spf",
    "depth-survey-import",
    "sms-to-crews",
    "passkeys-trial",
    "dangerous-goods-list",
  ]);
});

it("finds a word with another end, and a name in the other alphabet", () => {
  const memories = [line("silpo-orders", "Замовлення, де склад"), ...MEMORIES];
  expect(shownFor(memories, "Подивись, що із Сільпо", "silpo-orders")[0]).toBe("silpo-orders");
  expect(shownFor(memories, "ранкові звіти нічною зміною", "night-shift-report")[0]).toBe("night-shift-report");
});

it("has what agents read often without a word of it, and what the thread is about before it", () => {
  const memories = [...MEMORIES, line("how-to-run", "Starting all of it here", { readCount: 20 })];
  const message = "в pdf рахунку замість літер квадратики";
  expect(shownFor(memories, message, "invoice-pdf-fonts")[0]).toBe("invoice-pdf-fonts");
  expect(shownFor(memories, message, "how-to-run")).toContain("how-to-run");
  expect(shownFor(MEMORIES, message, "ice-season-mode")).not.toContain("ice-season-mode");
});
