import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { rowOf } from "#/message/sent.ts";
import { itemAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { makeNames } from "#/timeline/names.ts";
import type { Row } from "#/timeline/row.ts";
import { withPending } from "#/timeline/rows.ts";

const LABEL = "Compacting the thread";
const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };
const SUMMING: Thread.Live = { ...NOTHING_LIVE, summingUpSince: 7 };
const SPOKEN = turnOf([userAt(1, "hi"), itemAt(2, says("Yes"))]);
const SUMMARY = itemAt(3, { _tag: "Compaction", summary: "They said hi." });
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

interface Shown {
  readonly turns?: ReadonlyArray<Thread.Turn>;
  readonly live?: Thread.Live;
  readonly sent?: ReadonlyArray<Row>;
  readonly running?: boolean;
}
const shown = ({ turns = [SPOKEN], live = NOTHING_LIVE, sent = [], running = false }: Shown) => {
  const rows = timelineRows({
    turns,
    live,
    running,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
  });
  return withPending(rows, { turns, sent, live, running, handover: undefined });
};

it("is under the message that waits for it, and is stopped as any work is", () => {
  const rows = shown({ live: SUMMING, sent: [SENT], running: true });
  expect(rows.map(({ kind }) => kind)).toEqual(["user", "assistant", "user", "thinking"]);
  expect(rows.at(-1)).toMatchObject({ label: LABEL, since: 7, isToStop: false });
});

it("says under a message that waits for its agent that this starts, and nothing where no agent works", () => {
  const live = { ...NOTHING_LIVE, startingSince: 7 };
  const rows = shown({ live, sent: [SENT], running: true });
  expect(rows.map(({ kind }) => kind)).toEqual(["user", "assistant", "user", "thinking"]);
  expect(rows.at(-1)).toMatchObject({ label: "Starting the agent", since: 7 });
  expect(shown({ live })).toEqual(shown({}));
});

it("can be stopped at its own line while the agent rests", () => {
  expect(shown({ live: SUMMING }).at(-1)).toMatchObject({ label: LABEL, since: 7, isToStop: true });
});

it("is said by the line for what goes on now, which keeps its place and what it holds", () => {
  const called = itemAt(2, {
    ...says(""),
    toolCalls: [{ callId: CallId.make("c"), name: "bash", arguments: { command: "ls" } }],
  });
  const result = itemAt(3, { _tag: "ToolResult", callId: CallId.make("c"), name: "bash", text: "a", isError: false });
  const cases = [
    turnOf([userAt(1, "hi")], { state: "running" }),
    turnOf([userAt(1, "hi"), called, result], { state: "running" }),
  ];
  for (const turn of cases) {
    const before = shown({ turns: [turn], running: true });
    const rows = shown({ turns: [turn], live: SUMMING, running: true });
    expect(rows.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    const [was, now] = [before, rows].map((all) => all.find(({ kind }) => kind === "thinking" || kind === "work-live"));
    expect(now).toMatchObject({ kind: "thinking", label: LABEL, since: 7 });
    expect(now).toMatchObject({ holds: was !== undefined && "holds" in was ? was.holds : [] });
  }
});

it("has the summary take its place where nothing was waiting for that", () => {
  const namesOf = makeNames();
  const named = (rows: ReadonlyArray<Row>) => {
    const names = namesOf(rows, () => true);
    return { ...names, name: names.of.get(rows.at(-1)?.id ?? "") };
  };
  named(shown({}));
  const summing = named(shown({ live: SUMMING }));
  const done = named(shown({ turns: [turnOf([userAt(1, "hi"), itemAt(2, says("Yes")), SUMMARY])] }));
  expect(done.name).toBe(summing.name);
  expect(done.gone).toEqual([]);
});

it("keeps the activity's place and steps while waiting for a retry, but never offers one at rest", () => {
  const retry = { id: "second", until: 7000 };
  const live = { ...NOTHING_LIVE, retry };
  const turns = [turnOf([userAt(1, "hi"), itemAt(2, says("", [], "Checking"))], { state: "running" })];
  const before = shown({ turns, running: true });
  const waiting = shown({ turns, running: true, live });

  expect(waiting.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
  const last = before.at(-1);
  expect(last?.kind).toBe("work-live");
  expect(waiting.at(-1)).toEqual({ ...last, retry });
  expect(shown({ live })).toEqual(shown({}));
});
