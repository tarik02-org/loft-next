import { EngineId } from "@loft/domain/Engine";
import type { HandoverPreview } from "@loft/domain/Handover";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";
import type * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { rowOf } from "#/message/sent.ts";
import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { fromTo, takesOf } from "#/timeline/handoverWords.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import { pendingHandover, wayBack } from "#/timeline/pendingHandover.ts";
import { makeAbove } from "#/timeline/pendingPlace.ts";
import type { RowOf } from "#/timeline/row.ts";
import { waitingRows, withPending } from "#/timeline/rows.ts";

const CLAUDE = EngineId.make("claude");
const PREVIEW: HandoverPreview = {
  engine: "Pi",
  because: "engine",
  from: { engine: CLAUDE, name: "Claude Agent", model: ModelId.make("a/one"), effort: "high", profile: null },
  upTo: 2,
  options: [
    { id: "record", name: "Record", tokens: 30_000, cost: null, options: {} },
    { id: "handover/summary", name: "Summary", tokens: 12_000, cost: 0.05, options: {} },
  ],
  way: "handover/summary",
  said: null,
  missing: null,
};
const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };
const MAKING: Thread.Live = {
  ...NOTHING_LIVE,
  handover: { engine: "Pi", from: "Claude Agent", how: "Summary", way: "handover/summary", since: 7 },
};
const SPOKEN = turnOf([userAt(1, "hi"), itemAt(2, says("Yes"))]);
const WORKING = turnOf([userAt(1, "hi")], { state: "running" });
const NOTE = itemAt(3, {
  _tag: "Handover",
  engine: "Pi",
  because: "engine",
  how: "Summary",
  way: "handover/summary",
});
const SENT = rowOf({
  id: "one",
  at: 5,
  after: 2,
  text: "go on",
  recording: undefined,
  files: [],
  captures: [],
  lineComments: [],
  folders: [],
  credentials: [],
  isSteer: false,
});

const shown = (
  turns: ReadonlyArray<Thread.Turn>,
  preview: HandoverPreview | null,
  live = NOTHING_LIVE,
  sent: ReadonlyArray<RowOf<"user">> = [],
) => {
  const running = turns.at(-1)?.state === "running";
  const rows = timelineRows({
    turns,
    live,
    running,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
  });
  const row = pendingHandover(preview, live, turns);
  const coming = row === undefined ? [] : [{ row, above: makeAbove()(preview?.carrier, sent) }];
  return withPending(rows, { sent, coming, live, running });
};
const kinds = (...of: Parameters<typeof shown>) => shown(...of).map(({ kind }) => kind);

it("says from whom to whom a conversation goes, how, and about what that takes", () => {
  const row = pendingHandover(PREVIEW, NOTHING_LIVE, [SPOKEN]);
  expect(row).toMatchObject({ how: "Summary", since: undefined });
  expect(row && [fromTo(row), takesOf(row)]).toEqual(["Claude Agent → Pi", "~12K tokens, about $0.05"]);
  expect(fromTo({ engine: "Pi", from: "Pi", because: "fork" })).toBe("Pi");
  expect(fromTo({ engine: "Pi", from: "Pi", because: "lost" })).toBe("Pi lost its session");
});

it("is there from the choice until the note is, and nowhere if nothing is handed over", () => {
  expect(pendingHandover(null, NOTHING_LIVE, [SPOKEN])).toBeUndefined();
  expect(pendingHandover(undefined, NOTHING_LIVE, [SPOKEN])).toBeUndefined();
  // Who comes to a thread meanwhile sees it too, before the preview is read.
  expect(pendingHandover(undefined, MAKING, [SPOKEN])).toMatchObject({ since: 7, from: "Claude Agent" });
  // The preview is still the one of before.
  const handed = turnOf([NOTE, userAt(4, "go on")], { ordinal: 2, state: "running" });
  expect(pendingHandover(PREVIEW, NOTHING_LIVE, [SPOKEN, handed])).toBeUndefined();
  // Another one, after that.
  expect(pendingHandover({ ...PREVIEW, upTo: 5 }, NOTHING_LIVE, [SPOKEN, handed])).toBeDefined();
});

it("stands over the message that it is for, and at the end while the agent works on another", () => {
  expect(kinds([SPOKEN], PREVIEW)).toEqual(["user", "assistant", "handover"]);
  expect(kinds([SPOKEN], PREVIEW, MAKING, [SENT])).toEqual(["user", "assistant", "handover", "user"]);
  expect(kinds([WORKING], PREVIEW).at(-1)).toBe("handover");
  expect(kinds([WORKING], PREVIEW).length).toBeGreaterThan(2);

  // The agent before has the first one, and the second waits for the other agent.
  const content: Thread.UserItem = { _tag: "User", text: "go on" };
  const both = waitingRows(
    [
      { id: "one", at: 5, content },
      { id: "two", at: 6, content },
    ],
    true,
  );
  expect(kinds([WORKING], PREVIEW, NOTHING_LIVE, both).slice(-3)).toEqual(["user", "user", "handover"]);
  const carried = { ...PREVIEW, carrier: "two" };
  expect(kinds([WORKING], carried, NOTHING_LIVE, both).slice(-3)).toEqual(["user", "handover", "user"]);
});

it("has the note take its place, and folds away if it is taken back", () => {
  const namesOf = makeNames();
  const named = (rows: ReturnType<typeof shown>, kind: string) => {
    const names = namesOf(rows, () => true);
    return { ...names, name: names.of.get(rows.find((row) => row.kind === kind)?.id ?? "") };
  };
  const chosen = named(shown([SPOKEN], PREVIEW), "handover");
  const making = named(shown([SPOKEN], PREVIEW, MAKING), "handover");
  const turn = turnOf([NOTE, userAt(4, "go on")], { ordinal: 2, state: "running" });
  const done = named(shown([SPOKEN, turn], PREVIEW), "note");
  expect(chosen.name).toBeDefined();
  expect([making.name, done.name]).toEqual([chosen.name, chosen.name]);
  expect(done.gone).toEqual([]);
  named(shown([SPOKEN, turn], { ...PREVIEW, upTo: 5 }), "handover");
  const back = named(shown([SPOKEN, turn], null), "handover");
  expect(back.gone.map(({ row }) => row.kind)).toEqual(["handover"]);
});

const model: Model = {
  id: ModelId.make("a/one"),
  engine: CLAUDE,
  name: "One",
  vendor: "v",
  provider: "a",
  efforts: ["high"],
  defaultEffort: "high",
  superseded: false,
  facts: NOTHING_KNOWN,
};
const profile: Profile = {
  id: ProfileId.make("careful"),
  name: "Careful",
  engine: CLAUDE,
  model: model.id,
  effort: "high",
  compactAt: null,
  maxSteps: null,
  options: {},
};
it("goes back to what the thread had, as far as that is still there", () => {
  const offered = { models: [model], profiles: [profile] };
  const onceMore = { model: model.id, engine: CLAUDE, effort: "high", handover: null };
  expect(wayBack(PREVIEW, offered)).toEqual(onceMore);
  const from = PREVIEW.from && { ...PREVIEW.from, profile: "Careful" };
  expect(wayBack({ ...PREVIEW, from }, offered)).toEqual({
    model: { profile: profile.id },
    effort: null,
    handover: null,
  });
  const other = { ...profile, id: ProfileId.make("other"), engine: EngineId.make("pi") };
  expect(wayBack({ ...PREVIEW, from }, { ...offered, profiles: [other, profile] })?.model).toEqual({
    profile: profile.id,
  });
  // The profile is deleted.
  expect(wayBack({ ...PREVIEW, from }, { ...offered, profiles: [] })).toEqual(onceMore);
  expect(wayBack(PREVIEW, { models: [{ ...model, engine: EngineId.make("pi") }], profiles: [] })).toBeUndefined();
  expect(wayBack({ ...PREVIEW, from: null }, offered)).toBeUndefined();
  // It is the same engine, which has only lost its record.
  expect(wayBack({ ...PREVIEW, because: "lost" }, offered)).toBeUndefined();
});
