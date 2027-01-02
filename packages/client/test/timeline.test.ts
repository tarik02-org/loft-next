import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { AttachmentId } from "@loft/domain/Attachment";
import { PluginItemKind } from "@loft/domain/Plugin";
import { EngineId } from "@loft/domain/Engine";
import { RequestId } from "@loft/domain/Request";
import type { Answer, Request } from "@loft/domain/Request";
import type { ThreadLook } from "@loft/domain/ThreadView";
import * as Thread from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { commandsIn, leftIn } from "#/thread/running.ts";
import { askedRows, withAsked, withSent } from "#/timeline/rows.ts";
import { makeTimeline, timelineRows } from "#/timeline/makeTimeline.ts";
import { openIn } from "#/timeline/openNames.ts";
import type { Row, WorkUnder } from "#/timeline/row.ts";
import { bash, headOf, itemAt, resultAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { EACH as EACH_STEP, lookWith } from "@loft/client/testing/looks";

const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };
const child = Thread.ThreadId.make("child");

const edit = (callId: string, path: string): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "edit",
  arguments: { path },
});
const report = (position: number, state: Thread.ReportItem["state"] = "done") =>
  itemAt(position, { _tag: "Report", threadId: child, title: "Helper", state, text: "found it" });
const subagent = (callId: string, state: Thread.ThreadState): Thread.Thread => ({
  id: child,
  projectId: ProjectId.make("workspace"),
  title: "Helper",
  model: ModelId.make("m"),
  state,
  parent: { threadId: Thread.ThreadId.make("parent"), callId: CallId.make(callId) },
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  engine: null,
  effort: null,
  unread: false,
  createdAt: 0,
  updatedAt: 0,
});

type Options = Partial<Omit<Parameters<typeof timelineRows>[0], "turns">>;
const rowsOfTurns = (turns: ReadonlyArray<Thread.Turn>, options: Options = {}) =>
  timelineRows({
    turns,
    live: NOTHING_LIVE,
    running: false,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
    ...options,
  });
/** Of a thread with one turn, which goes on for as long as the thread works. */
const rowsFor = (items: ReadonlyArray<Thread.Item>, options: Options = {}) =>
  rowsOfTurns([turnOf(items, options.running === true ? { state: "running", endedAt: null } : {})], options);

const brief = (row: Row): string => {
  switch (row.kind) {
    case "user":
      return `${row.steer ? "steer" : "user"}: ${row.text}`;
    case "assistant":
      return `${row.final ? "answer" : "text"}: ${row.text}`;
    case "turn-fold":
      return `fold: ${row.label}`;
    case "work-toggle":
      return `group: ${row.summary}`;
    case "thinking":
      return `thinking: ${row.label}`;
    case "changed":
      return `changed: ${row.files.map(({ path }) => path).join(", ")}`;
    case "files":
      return `files: ${(row.along.attachments ?? []).map(({ name }) => name).join(", ")}`;
    case "cards":
      return `cards: ${row.cards.flatMap(({ credentials }) => credentials.map(({ ref }) => ref)).join(", ")}`;
    case "subagents":
      return `subagents: ${row.subagents.map(({ title, state }) => `${title} ${state}`).join(", ")}`;
    case "request":
      return `request: ${row.request.id}${row.by === undefined ? "" : ` by ${row.by}`}`;
    case "woken":
      return `woken: ${row.happening._tag} ${"event" in row.happening ? row.happening.event : row.happening.text}`;
    case "plugin":
      return `plugin: ${row.content.text}`;
    case "answered":
      return `answered: ${row.answer._tag}`;
    case "note":
      return `note: ${row.label}`;
    case "handover":
      return `handover ${row.how}`;
    case "work":
    case "work-live":
    case "work-group":
    case "working":
    case "news":
    case "told":
    case "took":
    case "report":
    case "error":
    case "gap":
    case "interrupted":
      return row.kind;
  }
};

const finished = [
  userAt(1, "go"),
  itemAt(2, says("Looking.", [bash("a"), bash("b")])),
  resultAt(3, "a"),
  resultAt(4, "b"),
  itemAt(5, says("", [edit("c", "x.ts")])),
  resultAt(6, "c"),
  itemAt(7, says("Done.")),
];

it("folds a finished turn over its answer", () => {
  const rows = rowsFor(finished);
  expect(rows.map(brief)).toEqual(["user: go", "fold: Worked for 6s", "answer: Done.", "changed: x.ts"]);
});

it("keeps in sight what the agent has sent to somebody in a service on its way", () => {
  const sent = `<reply to="harbour">I look into it.</reply>`;
  const items = [
    userAt(1, "go"),
    itemAt(2, says(`${sent}\n\nFirst the log.`, [bash("a")])),
    resultAt(3, "a"),
    itemAt(4, says(`<reply to="nobody"/>`, [bash("b")])),
    resultAt(5, "b"),
    itemAt(6, says("Then the crane.", [bash("c")])),
    resultAt(7, "c"),
    itemAt(8, says("Done.")),
  ];
  const said = rowsFor(items).filter(({ kind }) => kind === "assistant");
  expect(said.map(brief)).toEqual([`text: ${sent}\n\nFirst the log.`, "answer: Done."]);
});

const NO_LINE = lookWith({ line: "hidden" });
/** The line of the turn, by where it is drawn, and the work in the row under each answer. */
const workIn = (rows: ReadonlyArray<Row>) =>
  rows.flatMap((row): ReadonlyArray<WorkUnder | ThreadLook["view"]["line"]> =>
    row.kind === "turn-fold" || row.kind === "working"
      ? [row.place]
      : row.kind === "assistant" && row.work !== undefined
        ? [row.work]
        : [],
  );

it("has the work of a turn in the row under its answer where the line is hidden", () => {
  const rows = rowsFor(finished, { look: NO_LINE });
  const work = { expanded: false, took: "6s", steps: 3, activeAgents: 0 };
  expect(workIn(rows)).toMatchObject(["hidden", work]);
  const names = rows.find((row) => row.kind === "turn-fold")?.toggles;
  expect(workIn(rows)[1]).toMatchObject({ toggles: names });
  const open = rowsFor(finished, { look: NO_LINE, expanded: new Set(names) });
  expect(workIn(open)).toMatchObject(["hidden", { ...work, expanded: true }]);
  expect(open.length).toBeGreaterThan(rows.length);
});

it("says under the answer of a stopped turn that it was stopped, and has no line for it", () => {
  const cut = turnOf(finished, { state: "stopped" });
  expect(workIn(rowsOfTurns([cut, turnOf([userAt(20, "and now")])], { look: NO_LINE }))).toMatchObject([
    "hidden",
    { took: "Stopped after 6s", steps: 3 },
  ]);
});

it("has the work under the answer also where the turn failed after it", () => {
  const failed = itemAt(8, { ...says(""), error: "overloaded" });
  expect(workIn(rowsFor([...finished, failed], { look: NO_LINE }))).toMatchObject(["hidden", { took: "7s", steps: 3 }]);
});

it("shows the only step of a turn without an answer unless it has a line of its own", () => {
  const silent = [userAt(1, "go"), itemAt(2, says("", [bash("a")])), resultAt(3, "a")];
  const hiddenRows = rowsFor(silent, { look: NO_LINE });
  expect(hiddenRows.map(brief)).toEqual(["user: go", "work"]);

  const belowRows = rowsFor(silent, { look: lookWith({ line: "below" }) });
  expect(workIn(belowRows)).toEqual(["below"]);
  expect(belowRows.find((row) => row.kind === "turn-fold")?.label).toBe("Worked for 2s");
});

it("says nothing of a turn that goes on where the line is hidden, but of what it had folded before", () => {
  const look = NO_LINE;
  expect(workIn(rowsFor([userAt(1, "go")], { running: true, look }))).toEqual(["hidden"]);
  const outcome = itemAt(8, {
    _tag: "Outcome",
    callId: CallId.make("z"),
    call: "call-1",
    name: "bash",
    state: "done",
    text: "",
  });
  expect(workIn(rowsFor([...finished, outcome], { running: true, look }))).toMatchObject([
    "hidden",
    { took: undefined, steps: 3, expanded: false },
  ]);
});

const told = (position: number) =>
  itemAt(position, { _tag: "User", text: "Nobody got it.", from: "automation", note: "Told: not sent to #pier" });
it("shows in a line what a plugin told the agent of its work, also while that works", () => {
  const [note, ...rest] = rowsFor([told(1), itemAt(2, says("I see."))]);
  expect([note, ...rest].map((row) => row && brief(row))).toEqual(["note: Told: not sent to #pier", "answer: I see."]);
  expect(note).toMatchObject({ text: "Nobody got it.", expanded: false });
  expect(rowsFor([userAt(1, "go"), itemAt(2, says("Yes.")), told(3)], { running: true }).map(brief)).toContain(
    "note: Told: not sent to #pier",
  );
});

it("groups neighboring calls of an opened turn", () => {
  const fold = rowsFor(finished).find((row) => row.kind === "turn-fold");
  expect(rowsFor(finished, { expanded: new Set([fold?.id ?? ""]) }).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 6s",
    "text: Looking.",
    "group: Ran 2 commands and changed 1 file",
    "answer: Done.",
    "changed: x.ts",
  ]);
});

it("shows only the call that runs now at the end of a working turn", () => {
  const rows = rowsFor(finished.slice(0, 3), { running: true });
  expect(rows.map(brief)).toEqual(["user: go", "working", "text: Looking.", "work-live"]);
  expect(rows.at(-1)).toMatchObject({ work: { id: "b", status: "running" } });
});

it("goes back to thinking after a call failed, and between calls and text", () => {
  const failed = [userAt(1, "go"), itemAt(2, says("", [bash("a")])), resultAt(3, "a", { isError: true })];
  expect(rowsFor(failed, { running: true }).map(brief)).toEqual(["user: go", "working", "thinking: Thinking"]);
  expect(rowsFor([userAt(1, "go")], { running: true }).map(brief)).toEqual([
    "user: go",
    "working",
    "thinking: Thinking",
  ]);
  const writing = { partial: says("So far"), tools: [] };
  expect(rowsFor([userAt(1, "go")], { running: true, live: writing }).map(brief)).toEqual([
    "user: go",
    "working",
    "text: So far",
  ]);
});

it("keeps a message sent while the agent works in the turn it steers", () => {
  const rows = rowsFor([
    userAt(1, "go"),
    itemAt(2, says("", [bash("a")])),
    resultAt(3, "a"),
    userAt(4, "also this"),
    itemAt(5, says("", [bash("b")])),
    resultAt(6, "b"),
    itemAt(7, says("Both.")),
  ]);
  expect(rows.map(brief)).toEqual(["user: go", "fold: Worked for 6s", "steer: also this", "work", "answer: Both."]);
});

/** As the owner had it: a command runs on, a person asks, is answered, and hears later what the command came to. */
const asked = [
  userAt(1, "start something long"),
  itemAt(2, says("", [bash("a", "sleep 60")], "I start it.")),
  itemAt(3, {
    _tag: "ToolResult",
    callId: CallId.make("a"),
    name: "bash",
    text: "goes on",
    isError: false,
    left: "goesOn",
  }),
  userAt(4, "still waiting?"),
  itemAt(5, says("Yes, it still runs.", [], "They want to know.")),
];
const ended = [
  ...asked,
  itemAt(60, {
    _tag: "Outcome",
    callId: CallId.make("a"),
    call: "call-1",
    name: "bash",
    state: "done",
    text: "finished",
  }),
  itemAt(65, says("It has finished.")),
];

it("reads as one turn that goes on, with every answer that it gave in sight", () => {
  const rows = rowsFor(ended);
  expect(rows.map(brief)).toEqual([
    "user: start something long",
    "fold: Worked for 1m 4s",
    "steer: still waiting?",
    "answer: Yes, it still runs.",
    "note: Done · sleep 60",
    "answer: It has finished.",
  ]);
  // Each can be copied, and only the end says what the turn took.
  const answers = rows.flatMap((row) => (row.kind === "assistant" ? [row] : []));
  expect(answers.map(({ isWithin }) => isWithin)).toEqual([true, false]);
  expect(answers.map(({ spent }) => spent === undefined)).toEqual([true, false]);
  expect(answers.map(({ answer: said }) => said.map(({ text }) => text))).toEqual([
    ["Yes, it still runs."],
    ["It has finished."],
  ]);
  const fold = rows.find(({ kind }) => kind === "turn-fold")?.id ?? "";
  expect(rowsFor(ended, { expanded: new Set([fold]) }).map(brief)).toEqual([
    "user: start something long",
    "fold: Worked for 1m 4s",
    "group: Ran 1 command",
    "steer: still waiting?",
    "work",
    "answer: Yes, it still runs.",
    "note: Done · sleep 60",
    "answer: It has finished.",
  ]);
});

it("keeps folded what was folded while it rested, as it goes on, and its line over it", () => {
  const live = { ...NOTHING_LIVE, partial: says("It has") };
  const goesOn = (expanded: ReadonlySet<string> = new Set()) =>
    rowsFor(ended.slice(0, -1), { running: true, live, expanded });
  expect(goesOn().map(brief)).toEqual([
    "user: start something long",
    "working",
    // What it hears of stays in sight until it has said something of it.
    "work",
    "steer: still waiting?",
    "answer: Yes, it still runs.",
    "note: Done · sleep 60",
    "text: It has",
  ]);
  expect(rowsFor(ended.slice(0, -1)).map(brief)).toEqual([
    "user: start something long",
    "fold: Worked for 59s",
    "work",
    "steer: still waiting?",
    "answer: Yes, it still runs.",
    "note: Done · sleep 60",
  ]);
  const [rested, resumed] = [rowsFor(asked), goesOn()];
  const fold = rested.find(({ kind }) => kind === "turn-fold")?.id;
  expect(resumed.find((row) => row.kind === "working")).toMatchObject({ groupId: fold, expanded: false });
  expect(goesOn(new Set([fold ?? ""])).map(brief)).toContain("group: Ran 1 command");
});

it("keeps a call in sight that has ended until the agent has heard of it", () => {
  // As the server says it for a moment, or for as long as nobody writes after a person has stopped it.
  const rows = rowsFor(asked);
  expect(rows.map(brief)).toEqual([
    "user: start something long",
    "fold: Worked for 4s",
    "work",
    "steer: still waiting?",
    "answer: Yes, it still runs.",
  ]);
  expect(rows.at(-1)).toMatchObject({ isWithin: true });
});

it("says how long it worked also where nothing is behind that, so that it does not come and go", () => {
  const live = { ...NOTHING_LIVE, tools: [leftOne("a")] };
  const calls = [userAt(1, "go"), itemAt(2, says("", [bash("a")])), ...asked.slice(2, 4), itemAt(5, says("Yes."))];
  const rows = rowsFor(calls, { live });
  expect(rows.map(brief)).toEqual(["user: go", "fold: Worked for 4s", "work", "steer: still waiting?", "answer: Yes."]);
  expect(rows[1]).toMatchObject({ holds: [] });
  // As close to what follows as it is once that has come.
  expect(rows.at(-1)).toMatchObject({ isWithin: true });
});

/** An agent that answers a message in the middle of its work, and goes on with that. */
const steeredBy = (message: Partial<Thread.UserItem>) => [
  userAt(1, "go"),
  itemAt(2, says("I begin.", [bash("a")])),
  resultAt(3, "a"),
  itemAt(4, { _tag: "User", text: "which database?", ...message }),
  itemAt(5, says("Postgres. I go on.", [bash("b")], "They ask.")),
  resultAt(6, "b"),
  itemAt(7, says("Now the last one.", [bash("c")])),
  resultAt(8, "c"),
  itemAt(9, says("Done.")),
];

it("keeps the answer to a message in sight also where the agent goes on with a call in the same breath", () => {
  const items = steeredBy({});
  const rows = rowsFor(items);
  expect(rows.map(brief)).toEqual([
    "user: go",
    "fold: Worked for 8s",
    "steer: which database?",
    "answer: Postgres. I go on.",
    "group: Ran 2 commands",
    "answer: Done.",
  ]);
  expect(rows[3]).toMatchObject({ final: true, isWithin: true, answer: [{ text: "Postgres. I go on." }] });
  // While it works too.
  expect(rowsFor(items.slice(0, 5), { running: true }).map(brief)).toContain("answer: Postgres. I go on.");
  // It may have to look first.
  const looked = [
    ...items.slice(0, 4),
    itemAt(5, says("", [bash("look")])),
    resultAt(6, "look"),
    itemAt(7, says("Postgres.", [bash("b")])),
    resultAt(8, "b"),
    itemAt(9, says("Done.")),
  ];
  expect(rowsFor(looked).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 8s",
    "steer: which database?",
    "work",
    "answer: Postgres.",
    "work",
    "answer: Done.",
  ]);
  // Only a person waits for an answer.
  for (const from of ["automation", "outside"] as const) {
    expect(rowsFor(steeredBy({ from })).map(brief)).not.toContain("answer: Postgres. I go on.");
  }
});

it("shows what the agent did after a message as a group where it did that, and folds what it said between calls", () => {
  const items = [
    userAt(1, "go"),
    itemAt(2, says("I begin.", [bash("a")])),
    resultAt(3, "a"),
    userAt(4, "and the docs"),
    itemAt(5, says("I look at them.", [bash("b")])),
    resultAt(6, "b"),
    itemAt(7, says("Now the last one.", [bash("c")])),
    resultAt(8, "c"),
    userAt(9, "thanks"),
    itemAt(10, says("Done.", [], "Nothing to do.")),
  ];
  const rows = rowsFor(items);
  expect(rows.map(brief)).toEqual([
    "user: go",
    "fold: Worked for 9s",
    "steer: and the docs",
    "answer: I look at them.",
    "group: Ran 2 commands",
    "steer: thanks",
    "answer: Done.",
  ]);
  // Nothing is behind the line where all that it did is in sight. It still says how long that took.
  const plain = rowsFor([
    userAt(1, "go"),
    itemAt(2, says("Yes.")),
    userAt(3, "and?"),
    itemAt(4, says("", [bash("b")])),
    resultAt(5, "b"),
    itemAt(8, says("So.")),
  ]);
  expect(plain.map(brief)).toEqual([
    "user: go",
    "fold: Worked for 7s",
    "answer: Yes.",
    "steer: and?",
    "work",
    "answer: So.",
  ]);
  expect(plain[1]).toMatchObject({ holds: [] });
});

const kinds = (rows: ReadonlyArray<Row>) => rows.map(({ kind }) => kind);

it("keeps a waiting message at the end above the composer until the agent takes it", () => {
  const sent = rowsFor([userAt(9, "and?")]).slice(0, 1);
  const working = rowsFor(asked.slice(0, 2), { running: true });
  expect(kinds(withSent(working, sent))).toEqual(["user", "working", "work-live", "user"]);
  const taken = rowsFor(asked.slice(0, 4), { running: true });
  expect(kinds(taken)).toEqual(["user", "working", "work-toggle", "user", "thinking"]);
  expect(taken.at(-1)?.id).toBe(working.at(-1)?.id);
  expect(taken.at(-1)).toMatchObject({ isJustAsked: true });
  const open = new Set(["group:2:thought"]);
  expect(kinds(withSent(rowsFor(asked.slice(0, 2), { running: true, expanded: open }), sent))).toEqual([
    "user",
    "working",
    "work-live",
    "work-group",
    "user",
  ]);
  expect(kinds(withSent(rowsFor([userAt(1, "go"), itemAt(2, says("Yes."))]), sent))).toEqual([
    "user",
    "assistant",
    "user",
  ]);
});

const delegated = [
  userAt(1, "go"),
  itemAt(
    2,
    says("", [{ callId: CallId.make("d"), name: "delegate", arguments: { title: "Helper", task: "find it" } }]),
  ),
  resultAt(3, "d"),
  itemAt(4, says("I wait.")),
];

it("shows a subagent at work above the answer, while the agent itself is idle", () => {
  expect(rowsFor(delegated, { children: [subagent("d", "running")] }).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 3s",
    "subagents: Helper running",
    "answer: I wait.",
  ]);
});

const leftOne = (callId: string, name = "bash") =>
  ({ callId: CallId.make(callId), name, output: "so far", calls: [], isLeft: true }) as const;
it("folds the subagent's answer into the turn, and keeps what the agent said before it rested", () => {
  const items = [...delegated, report(5), itemAt(6, says("It found it."))];
  const rows = rowsFor(items, { children: [subagent("d", "idle")] });
  expect(rows.map(brief)).toEqual(["user: go", "fold: Worked for 5s", "answer: I wait.", "answer: It found it."]);
  // Also as it goes on with that.
  const live = { ...NOTHING_LIVE, partial: says("It found") };
  const children = [subagent("d", "idle")];
  expect(rowsFor(items.slice(0, -1), { running: true, live, children }).map(brief)).toEqual([
    "user: go",
    "working",
    "answer: I wait.",
    "text: It found",
  ]);
});

it("keeps a failed subagent in sight", () => {
  const items = [...delegated, report(5, "failed"), itemAt(6, says("It broke."))];
  expect(rowsFor(items, { children: [subagent("d", "idle")] }).map(brief)).toContain("subagents: Helper failed");
});

it("leaves a stopped turn open until the next one", () => {
  const stopped = [
    userAt(1, "go"),
    itemAt(2, says("", [bash("a")])),
    resultAt(3, "a", { isError: true, stopped: true }),
  ];
  expect(rowsFor(stopped).map(brief)).toEqual(["user: go", "work", "interrupted"]);
  const nextTurn = [turnOf(stopped), turnOf([userAt(9, "again"), itemAt(10, says("Yes."))])];
  expect(rowsOfTurns(nextTurn).map(brief)).toEqual([
    "user: go",
    "fold: Stopped · 1 step",
    "user: again",
    "answer: Yes.",
  ]);
  expect(rowsOfTurns(nextTurn, { look: lookWith({ line: "above" }) }).map(brief)).toEqual([
    "user: go",
    "fold: You stopped after 2s",
    "user: again",
    "answer: Yes.",
  ]);
});

it("shows an error of the model outside the fold", () => {
  const items = [userAt(1, "go"), itemAt(2, { ...says("", [bash("a")]), error: null }), resultAt(3, "a")];
  const failed = itemAt(4, { ...says(""), error: "overloaded" });
  expect(rowsFor([...items, failed]).map(brief)).toEqual(["user: go", "work", "error"]);
  expect(rowsFor([...items, failed], { look: lookWith({ line: "above" }) }).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 3s",
    "error",
  ]);
});

const file = (name: string) => ({ id: AttachmentId.make(name), name, mimeType: "text/plain", size: 1 });

it("keeps files an agent saved in sight when the work folds, and shows those of a message with it", () => {
  const rows = rowsFor([
    itemAt(1, { _tag: "User", text: "make a report", attachments: [file("data.csv")] }),
    itemAt(2, says("", [bash("a"), { callId: CallId.make("b"), name: "save_attachment", arguments: {} }])),
    resultAt(3, "a"),
    itemAt(4, {
      _tag: "ToolResult",
      callId: CallId.make("b"),
      name: "save_attachment",
      text: "Saved",
      isError: false,
      attachments: [file("report.pdf")],
    }),
    itemAt(5, says("Here it is")),
  ]);
  expect(rows[0]).toMatchObject({ kind: "user", files: [{ name: "data.csv" }] });
  expect(rows.map(brief)).toEqual([
    "user: make a report",
    "fold: Worked for 4s",
    "files: report.pdf",
    "answer: Here it is",
  ]);
});

it("shows of a subagent that it only waits, also once it was told that it does so for long", () => {
  const items = [userAt(1, "go"), itemAt(2, says("", [bash("d")])), resultAt(3, "d"), itemAt(4, says("Started."))];
  const children = [subagent("d", "idle")];
  const shown = (all: ReadonlyArray<Thread.Item>, waiting: ReadonlyArray<Thread.ThreadId>) =>
    rowsFor(all, { children, waiting }).map(brief);
  expect(shown(items, [child])).toContain("subagents: Helper waiting");
  expect(shown([...items, report(5, "waiting")], [child])).toContain("subagents: Helper waiting");
  expect(shown([...items, report(5, "blocked")], [])).toContain("subagents: Helper blocked");
});

it("shows what an agent finished with as its answer, and the call only if it was not taken", () => {
  const finish = { callId: CallId.make("f"), name: "finish", arguments: { status: "completed" } };
  const items = [userAt(1, "go"), itemAt(2, says("It is lit.", [finish]))];
  expect(rowsFor([...items, resultAt(3, "f")]).map(brief)).toEqual(["user: go", "answer: It is lit."]);
  const refused = itemAt(3, {
    _tag: "ToolResult",
    callId: finish.callId,
    name: "finish",
    text: "Not yet",
    isError: true,
  });
  const rows = rowsFor([...items, refused, itemAt(4, says("I wait."))], { expanded: new Set() });
  expect(rows.map(brief).at(-1)).toBe("answer: I wait.");
});

const answersIn = (rows: ReadonlyArray<Row>) => rows.flatMap((row) => (row.kind === "assistant" ? [row] : []));

it("keeps what an agent says to a message at work in sight, without a row for the call, whatever follows", () => {
  const say = { callId: CallId.make("s"), name: "say", arguments: {} };
  const items = [
    userAt(1, "go"),
    itemAt(2, says("", [bash("a")])),
    resultAt(3, "a"),
    userAt(4, "which database?"),
    itemAt(5, says("Postgres. I go on.", [say])),
  ];
  const working = rowsFor(items, { running: true });
  expect(working.map(brief)).toEqual([
    "user: go",
    "working",
    "work",
    "steer: which database?",
    "text: Postgres. I go on.",
    "thinking: Thinking",
  ]);
  const said = resultAt(6, "s");
  const again = [itemAt(7, says("", [bash("b")])), resultAt(8, "b"), itemAt(9, says("Done."))];
  const ends = ["steer: which database?", "answer: Postgres. I go on.", "work", "answer: Done."];
  const rows = rowsFor([...items, said, ...again]);
  expect(rows.map(brief).slice(-4)).toEqual(ends);
  expect(answersIn(rows).map(({ isBetween }) => isBetween)).toEqual([true, undefined]);
  // Neither what a call came to nor another message makes it the end of an answer.
  const call = { callId: CallId.make("a"), call: "call-1", name: "bash" };
  const outcome = itemAt(7, { _tag: "Outcome", ...call, state: "done", text: "so far" });
  for (const comes of [outcome, userAt(7, "and the cache?")]) {
    const [first] = answersIn(rowsFor([...items, said, comes, itemAt(8, says("Done."))]));
    expect(first).toMatchObject({ text: "Postgres. I go on.", final: true, isBetween: true });
  }
  // Nothing may come between it and the end but a thought.
  for (const thinking of ["", "Is that all?"]) {
    const answers = answersIn(rowsFor([...items, said, itemAt(7, says("Done.", [], thinking))]));
    expect(answers.map(({ text, final }) => [text, final])).toEqual([
      ["Postgres. I go on.", true],
      ["Done.", true],
    ]);
  }
  const refused = itemAt(6, { _tag: "ToolResult", callId: say.callId, name: "say", text: "No", isError: true });
  expect(rowsFor([...items, refused, ...again]).map(brief)).toContain("group: Used 1 tool and ran 1 command");
});

it("shows subagents that a script started beside it, and their answers in them", () => {
  const script = { callId: CallId.make("s"), name: "codemode", arguments: { code: "" } };
  const items = [userAt(1, "go"), itemAt(2, says("", [script])), resultAt(3, "s"), report(4), itemAt(5, says("Done."))];
  const shown = rowsFor(items, { children: [subagent("s/c1", "idle")] }).map(({ kind }) => kind);
  const stranger = rowsFor(items, { children: [subagent("other/c1", "idle")] }).map(({ kind }) => kind);
  expect(shown).not.toContain("report");
  expect(stranger).not.toContain("subagents");
  const running = rowsFor(items.slice(0, 2), { children: [subagent("s/c1", "running")], running: true });
  expect(running.map(brief)).toContain("subagents: Helper running");
});

const request = (id: string, callId: string, given: Answer | null = null, threadId = "parent"): Request => ({
  id: RequestId.make(id),
  threadId: Thread.ThreadId.make(threadId),
  callId: CallId.make(callId),
  ask: { _tag: "Approval", action: { kind: "tool.call", target: "a/b", detail: "" } },
  answer: given,
  createdAt: 0,
});
const allowed = { _tag: "Approved" } as const;

it("shows what a call asks right after it, in place of thinking", () => {
  const asking = [userAt(1, "go"), itemAt(2, says("", [bash("a"), bash("b")])), resultAt(3, "b")];
  expect(rowsFor(asking, { running: true, requests: [request("r", "a")] }).map(brief)).toEqual([
    "user: go",
    "working",
    "work",
    "request: r",
    "work-live",
  ]);
  const script = [userAt(1, "go"), itemAt(2, says("", [bash("s")]))];
  const both = [request("one", "s/c1", allowed), request("two", "s/c2")];
  expect(rowsFor(script, { running: true, requests: both }).map(brief)).toEqual([
    "user: go",
    "working",
    "work",
    "answered: Approved",
    "request: two",
  ]);
});

it("has what waits for the person at the very end, last what its agent does not go on without", () => {
  const rows = rowsFor([userAt(1, "go"), itemAt(2, says("", [bash("a"), bash("b")])), resultAt(3, "b")], {
    running: true,
    requests: [request("r", "a")],
  });
  const quiet: Request = {
    ...request("quiet", "b", null, "child"),
    ask: { _tag: "Questions", questions: [], isAwaited: false },
  };
  const left: Request = { ...request("left", "b"), leftAt: 1 };
  const waiting = askedRows(
    [request("r", "a"), left, quiet, request("over", "b", allowed)],
    [subagent("d", "running")],
  );
  expect(withAsked(rows, waiting).map(brief)).toEqual([
    "user: go",
    "working",
    "work",
    "work-live",
    "request: quiet by Helper",
    "request: left",
    "request: r",
  ]);
  expect(withAsked(rows, [])).toBe(rows);
});

it("shows questions of the agent in the place of the call that asks them", () => {
  const ask = { callId: CallId.make("a"), name: "ask_person", arguments: { questions: [] } };
  const items = [userAt(1, "go"), itemAt(2, says("", [ask]))];
  const open = rowsFor(items, { running: true, requests: [request("r", "a")] }).map(brief);
  expect(open).toEqual(["user: go", "working", "request: r"]);
  // One that asks nothing, as its arguments were wrong, is a call like others.
  expect(rowsFor(items, { running: true }).map(brief)).toEqual(["user: go", "working", "work-live"]);
});

it("folds leave with the work that it was for, and keeps what a person answered to questions", () => {
  const leave = rowsFor(finished, { requests: [request("r", "a", { _tag: "Declined" })] });
  expect(leave.map(brief)).toEqual(["user: go", "fold: Worked for 6s", "answer: Done.", "changed: x.ts"]);
  const questions: Request = {
    ...request("q", "a", { _tag: "Said", said: [] }),
    ask: { _tag: "Questions", questions: [], isAwaited: true },
  };
  const said = rowsFor(finished, { requests: [questions] });
  expect(said.map(brief)).toEqual([
    "user: go",
    "fold: Worked for 6s",
    "answered: Said",
    "answer: Done.",
    "changed: x.ts",
  ]);
});

it("has what an approver allowed at its call, so that the steps stay together", () => {
  const items = [userAt(1, "go"), itemAt(2, says("", [bash("a"), bash("b")])), resultAt(3, "a"), resultAt(4, "b")];
  const byApprover = { _tag: "Approved", approver: { name: "Small model", reason: "you asked for it" } } as const;
  const shown = (answer: Answer) =>
    rowsFor([...items, itemAt(5, says("Done."))], {
      requests: [request("r", "a", answer)],
      expanded: { has: () => true },
    });
  const groups = shown(byApprover).flatMap((row) => (row.kind === "work-group" ? [row.works] : []));
  expect(groups.map((works) => works.map(({ id, answered = [] }) => [id, answered.length]))).toEqual([
    [
      ["a", 1],
      ["b", 0],
    ],
  ]);
  // Opened, the approver's row is told of it, though it is in the row of the calls.
  expect(shown(byApprover).map(openIn(new Set(["r"])))).toContain("r");
  // What a person allowed is where its card was.
  expect(shown(allowed).map(brief)).toContain("answered: Approved");
});

it("shows what a subagent asks beside it, also once its agent went on to another turn", () => {
  const children = [subagent("d", "running")];
  const requests = [request("r", "a", null, "child")];
  expect(rowsFor(delegated, { children, requests }).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 3s",
    "subagents: Helper running",
    "request: r by Helper",
    "answer: I wait.",
  ]);
  const later = [turnOf(delegated), turnOf([userAt(9, "meanwhile"), itemAt(10, says("Yes."))])];
  expect(rowsOfTurns(later, { children, requests }).map(brief)).toContain("request: r by Helper");
});

const wake = (position: number, ...events: ReadonlyArray<string>) =>
  itemAt(position, {
    _tag: "Wake",
    happenings: events.map((event) => ({ _tag: "Gap", server: "github", event, notes: [] })),
  });

it("begins anew with what happened outside, and keeps it in sight", () => {
  const turns = [
    turnOf([userAt(1, "wait for it"), itemAt(2, says("I wait"))]),
    turnOf([
      wake(3, "merged", "closed"),
      itemAt(4, says("", [bash("c1")])),
      resultAt(5, "c1"),
      itemAt(6, says("Deployed")),
    ]),
  ];
  expect(rowsOfTurns(turns).map(brief)).toEqual([
    "user: wait for it",
    "answer: I wait",
    "woken: Gap merged",
    "woken: Gap closed",
    "fold: Worked for 3s",
    "answer: Deployed",
  ]);
  // While the agent works it is a part of what it does, and does not fold with the rest.
  const steered = [
    userAt(1, "go"),
    itemAt(2, says("", [bash("c1")])),
    resultAt(3, "c1"),
    wake(4, "merged"),
    itemAt(5, says("Done")),
  ];
  expect(rowsFor(steered).map(brief)).toEqual(["user: go", "fold: Worked for 4s", "woken: Gap merged", "answer: Done"]);
});

it("shows what the agent waits for at the end, also after something came meanwhile", () => {
  const begun = [userAt(1, "go"), itemAt(2, says("", [bash("a")]))];
  const woken = [...begun, wake(3, "merged")];
  const rows = rowsFor(woken, { running: true });
  expect(rows.map(brief)).toEqual(["user: go", "working", "woken: Gap merged", "work-live"]);
  expect(rows.at(-1)).toMatchObject({ work: { id: "a", status: "running" }, steps: 1 });
  const asks = rowsFor([...begun, userAt(3, "and?")], { running: true });
  expect(asks.map(brief)).toEqual(["user: go", "working", "steer: and?", "work-live"]);
  // Once it has ended it is where it began.
  const over = rowsFor([...woken, resultAt(4, "a")], { running: true });
  expect(over.map(brief)).toEqual(["user: go", "working", "work", "woken: Gap merged", "thinking: Thinking"]);
});

it("does not say that the agent waits for what it went on without", () => {
  const live = { partial: null, tools: GOES_ON };
  const rows = rowsFor(leftItems.slice(0, 5), { running: true, live });
  expect(rows.slice(-2).map(brief)).toEqual(["steer: be quick", "thinking: Thinking"]);
});

const notice = (position: number, text: string) =>
  itemAt(position, { _tag: "Plugin", kind: PluginItemKind.make("coding/notice"), version: 1, data: {}, text });

it("shows what a plugin put there where it came, in sight also when the turn is folded", () => {
  const turns = [
    turnOf(
      [
        userAt(1, "go"),
        itemAt(2, says("", [bash("c1")])),
        notice(3, "checks failing"),
        resultAt(4, "c1"),
        itemAt(5, says("Done")),
        // After the turn, which has it only for its place.
        notice(6, "merged"),
      ],
      { endedAt: 5000 },
    ),
    // It wakes the agent, and says nothing itself.
    turnOf([itemAt(7, { _tag: "Wake", happenings: [] }), itemAt(8, says("Good"))]),
  ];
  expect(rowsOfTurns(turns).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 4s",
    "plugin: checks failing",
    "answer: Done",
    "plugin: merged",
    "answer: Good",
  ]);
});

const attached = (id: string) => ({ id: AttachmentId.make(id), name: id, mimeType: "image/png", size: 1 });
it("shows the files of a capture with it, and not beside it", () => {
  const capture = {
    id: "button",
    title: "A button",
    source: null,
    url: null,
    text: "",
    attachmentIds: [AttachmentId.make("shot")],
  };
  const [row] = rowsFor([
    itemAt(1, { _tag: "User", text: "look", attachments: [attached("own"), attached("shot")], captures: [capture] }),
  ]);
  expect(row).toMatchObject({
    files: [{ id: "own" }],
    captures: [{ title: "A button", files: [{ id: "shot" }] }],
  });
});

it("shows all of an answer that an engine told in several items, and copies it with its last one", () => {
  const items = [
    userAt(1, "go"),
    itemAt(2, says("", [bash("a")])),
    resultAt(3, "a"),
    itemAt(4, says("First.")),
    itemAt(5, says("Then.")),
  ];
  const rows = rowsFor(items);
  expect(rows.map(brief)).toEqual(["user: go", "fold: Worked for 4s", "text: First.", "answer: Then."]);
  expect(rows.at(-1)).toMatchObject({ answer: [{ text: "First." }, { text: "Then." }] });
});

it("ties identical answers to their own items across separate runs of work", () => {
  const rows = rowsFor([
    userAt(1),
    itemAt(2, says("Yes.")),
    userAt(3),
    itemAt(4, says("", [bash("a")])),
    resultAt(5, "a"),
    itemAt(6, says("Yes.")),
    userAt(7),
    itemAt(8, says("", [bash("b")])),
    resultAt(9, "b"),
    itemAt(10, says("Yes.")),
    itemAt(11, says("Yes.")),
  ]);

  expect(worked(rows)).toEqual(["a", "b"]);
  const answers = rows.filter((row) => row.kind === "assistant");
  expect(answers.map(({ answer }) => answer.map(({ item }) => item?.position))).toEqual([[2], [6], [], [10, 11]]);
  expect(answers.map(({ id, isWithin, spent }) => [id, isWithin, spent?.first])).toEqual([
    ["2:text", true, undefined],
    ["6:text", true, undefined],
    ["10:text", false, undefined],
    ["11:text", false, 1],
  ]);
});

it("shows the end of a turn whose beginning is not loaded, and keeps open what was opened there", () => {
  const items = [
    userAt(1, "go"),
    itemAt(2, says("", [bash("a")])),
    resultAt(3, "a"),
    userAt(4, "faster"),
    itemAt(5, says("", [bash("b")])),
    resultAt(6, "b"),
    itemAt(7, says("Done.")),
  ];
  const whole = turnOf(items);
  const end = { ...whole, items: whole.items.slice(4) };
  const partly = rowsOfTurns([end]);
  // The server knows how long all of it took.
  expect(partly.map(brief)).toEqual(["fold: Worked for 6s", "answer: Done."]);
  const opened = new Set([partly[0]?.id ?? ""]);
  expect(rowsOfTurns([end], { expanded: opened }).map(({ kind }) => kind)).toContain("work");
  expect(rowsOfTurns([whole], { expanded: opened }).map(brief)).toEqual([
    "user: go",
    "fold: Worked for 6s",
    "work",
    "steer: faster",
    "work",
    "answer: Done.",
  ]);
});

it("shows what is not read as a gap, and of a turn in parts the line over it only where its end is", () => {
  const part = {
    ...turnOf([itemAt(20, says("Halfway.", [bash("a")])), resultAt(21, "a")]),
    first: 5,
    goesOn: true,
  } as const;
  const end = {
    ...turnOf([itemAt(40, says("", [bash("b")])), resultAt(41, "b"), itemAt(42, says("Done."))]),
    first: 5,
  };
  const gaps = [
    { after: 0, upTo: 19 },
    { after: 21, upTo: 39 },
  ];
  const shown = ["gap", "assistant", "work", "gap", "turn-fold", "assistant"];
  expect(kinds(rowsOfTurns([part, end], { gaps }))).toEqual(shown);
  const input = {
    live: NOTHING_LIVE,
    running: false,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set<string>(),
  };
  expect(kinds(makeTimeline()({ ...input, turns: [part, end], gaps }))).toEqual(shown);
});

it("knows what a subagent came to where its answer stands in a gap", () => {
  const children = [subagent("d", "idle")];
  const shown = (later: ReadonlyArray<Thread.ItemHead>) => {
    const expanded = { has: () => true };
    const gaps = [{ after: delegated.at(-1)?.position ?? 0, upTo: 80 }];
    return rowsFor(delegated, { children, gaps, later, expanded }).map(brief);
  };
  expect(shown([headOf(report(70))])).toContain("subagents: Helper done");
  expect(shown([])).toContain("subagents: Helper stopped");
});

it("draws only rows again in which something has changed", () => {
  const rowsOf = makeTimeline();
  const first = turnOf(finished);
  const going = turnOf([userAt(11, "more"), itemAt(12, says("", [bash("d"), bash("e")])), resultAt(13, "d")], {
    ordinal: 2,
    state: "running",
    endedAt: null,
  });
  const input = {
    turns: [first, going],
    live: NOTHING_LIVE,
    running: true,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set<string>(),
  };
  const before = rowsOf(input);
  const changed = (after: ReadonlyArray<Row>) => after.filter((row) => !before.includes(row)).map(({ kind }) => kind);
  const live = { partial: null, tools: [{ callId: CallId.make("e"), name: "bash", output: "line", calls: [] }] };
  expect(changed(rowsOf({ ...input, live }))).toEqual(["work-live"]);
  const again = rowsOf(input);
  const expanded = new Set([before.find(({ kind }) => kind === "turn-fold")?.id ?? ""]);
  const opened = rowsOf({ ...input, expanded });
  expect(opened.map(brief)).toEqual(timelineRows({ ...input, expanded }).map(brief));
  expect(opened.at(-1)).toBe(again.at(-1));
  expect(opened[0]).toBe(before[0]);
});

it("says with which model or profile a thread goes on, after what was said before", () => {
  const choice = { _tag: "Choice", engine: EngineId.make("pi"), model: ModelId.make("cpa/gpt-6-sol") } as const;
  const rows = rowsFor([
    userAt(1, "hi"),
    itemAt(2, says("hello")),
    itemAt(3, { ...choice, effort: "low" }),
    userAt(4, "again"),
    itemAt(5, says("yes")),
    itemAt(6, { ...choice, effort: null, profile: "Careful" }),
  ]);
  const labels = rows.flatMap((row) => (row.kind === "note" ? [row.label] : []));
  expect(labels).toEqual([
    "Continues with gpt-6-sol · Low reasoning",
    "Continues with the profile “Careful” as it is now: gpt-6-sol",
  ]);
});

it("says in one line that a provider could not go on, and what does instead", () => {
  const insteadOf = ModelId.make("harbor/gpt-6-sol");
  const choice = {
    _tag: "Choice",
    engine: EngineId.make("pi"),
    model: ModelId.make("lighthouse/gpt-6-sol"),
    effort: null,
    through: "lighthouse",
  } as const;
  const rowsAfter = (failed: Partial<Thread.AssistantItem>, isByItself = true) =>
    rowsOfTurns([
      turnOf([
        userAt(1, "go"),
        itemAt(2, { ...says(""), error: "Busy" }),
        itemAt(3, { ...says(""), error: "Busy", ...failed }),
        itemAt(4, choice),
      ]),
      turnOf(
        [
          itemAt(5, { _tag: "Restart", calls: [], said: [], ...(isByItself ? { insteadOf } : { after: "failed" }) }),
          itemAt(6, says("done")),
        ],
        { ordinal: 2 },
      ),
    ]).flatMap((row) =>
      row.kind === "error" ? ["error"] : row.kind === "note" ? [`${row.label} (${row.text ?? ""})`] : [],
    );
  expect(rowsAfter({ limit: { resetsAt: 5 } })).toEqual([
    "harbor has reached its limit · gpt-6-sol (harbor → lighthouse) (Busy)",
  ]);
  expect(rowsAfter({ error: "Your credit balance is too low" })).toEqual([
    "harbor has no usage left · gpt-6-sol (harbor → lighthouse) (Your credit balance is too low)",
  ]);
  expect(rowsAfter({})).toEqual(["harbor couldn't answer · gpt-6-sol (harbor → lighthouse) (Busy)"]);
  // Where a person had to do something, it is an error.
  expect(rowsAfter({}, false)).toContain("error");
});

it("says in one line that the agent went on after the server stopped", () => {
  const text = "The server stopped while the model answered.";
  const rowsAfter = (goesOn: boolean) =>
    rowsOfTurns([
      turnOf([userAt(1, "go"), itemAt(2, { _tag: "Failure", text, ...(goesOn ? { goesOn } : {}) })], {
        state: "failed",
      }),
      turnOf([itemAt(3, { _tag: "Restart", calls: [], said: [] }), itemAt(4, says("done"))], { ordinal: 2 }),
    ]).flatMap((row) => (row.kind === "error" ? ["error"] : row.kind === "note" ? [row.label] : []));
  const went = "Loft's server stopped, and Loft asked the agent to continue";
  expect(rowsAfter(true)).toEqual([went]);
  expect(rowsAfter(false)).toEqual(["error", went]);
});

const choiceAt = (position: number, model: string) =>
  itemAt(position, { _tag: "Choice", model: ModelId.make(model), engine: EngineId.make("pi"), effort: null });

it("keeps the previous harness and names the new profile on fallback", () => {
  const insteadOf = ModelId.make("harbor/one");
  const engine = EngineId.make("other");
  const model = ModelId.make("bay/two");
  const failed = [
    userAt(4),
    itemAt(5, { ...says(""), error: "Busy" }),
    itemAt(6, { _tag: "Handover", engine: "Other", because: "engine", how: "Record", way: "record" }),
    itemAt(7, { _tag: "Choice", engine, model, effort: null, profile: "Careful" }),
  ];
  const rows = rowsOfTurns([
    turnOf([userAt(1), itemAt(2, says("Yes")), choiceAt(3, insteadOf)]),
    turnOf(failed, { ordinal: 2 }),
    turnOf([itemAt(8, { _tag: "Restart", calls: [], said: [], insteadOf }), itemAt(9, says("Done"))], { ordinal: 3 }),
  ]);
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toContain(
    "one (harbor · pi) → two (bay · Other) · profile “Careful”",
  );
});

it("uses the model that answered the turn, then follows choices but not across a gap", () => {
  const used = { input: 20, output: 4, cacheRead: 0, cacheWrite: 0, cost: null };
  const first = turnOf([userAt(1), itemAt(2, says("Yes")), choiceAt(3, "a/two")], { usage: { "a/one": used } });
  const next = turnOf([userAt(7), itemAt(8, says("Yes")), choiceAt(9, "b/three")], { ordinal: 3 });
  const labels = (options: Options) =>
    rowsOfTurns([first, next], options).flatMap((row) => (row.kind === "note" ? [row.label] : []));
  expect(labels({})).toEqual(["one → two", "two (a) → three (b)"]);
  expect(labels({ gaps: [{ after: 3, upTo: 6 }] })).toEqual(["one → two", "Continues with three"]);
});

it("keeps the handoff and its new model together, apart from the request to continue", () => {
  const rows = rowsFor([
    userAt(1, "go"),
    itemAt(2, says("Yes")),
    itemAt(3, { _tag: "Handover", engine: "Pi", because: "engine", how: "Record", way: "record", instead: "Summary" }),
    itemAt(4, { _tag: "Choice", engine: EngineId.make("pi"), model: ModelId.make("cpa/gone"), effort: "xhigh" }),
    itemAt(5, { _tag: "Restart", calls: [], said: [], after: "failed" }),
  ]);
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual([
    "Continues with gone (Pi) · Extra high reasoning · Summary didn't work",
    "You asked the agent to continue",
  ]);
});

const noteOf = (more: Partial<Thread.HandoverItem>) => {
  const items = [
    userAt(1, "hi"),
    itemAt(2, says("Yes")),
    itemAt(3, { _tag: "Handover", engine: "Claude", because: "engine", how: "Record", way: "record", ...more }),
    userAt(4, "go on"),
    itemAt(5, says("On it")),
  ];
  const rows = timelineRows({
    turns: [turnOf(items.slice(0, 3)), turnOf(items.slice(3), { ordinal: 2 })],
    live: NOTHING_LIVE,
    running: false,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded: new Set(),
  });
  return rows.flatMap((row) => (row.kind === "note" ? [row.label] : []));
};

it("says of a handover how it was done, what it took, and what did not work", () => {
  const used = { a: { input: 12_000, output: 400, cacheRead: 0, cacheWrite: 0, cost: 0.02 } };
  expect(noteOf({})).toEqual(["Claude continues · Record"]);
  expect(noteOf({ because: "lost" })).toEqual(["Claude lost its session and continues · Record"]);
  expect(noteOf({ how: "Summary", used })).toEqual(["Claude continues · Summary · 12.4K tokens · $0.02"]);
  expect(noteOf({ how: "Record", instead: "Summary" })).toEqual(["Claude continues · Record · Summary didn't work"]);
  expect(noteOf({ instead: "Summary", why: "it took too long" })).toEqual([
    "Claude continues · Record · Summary didn't work: it took too long",
  ]);
  const refused = { a: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } };
  expect(noteOf({ instead: "Summary", why: '400 {"error":{"message":"No such model"}}', used: refused })).toEqual([
    "Claude continues · Record · Summary didn't work: No such model",
  ]);
});

/** A command that the agent went on without, as a person wrote to it. */
const leftItems = [
  userAt(1, "test it"),
  itemAt(2, says("", [bash("one", "pnpm test"), bash("two", "ls")])),
  resultAt(3, "two"),
  itemAt(4, {
    _tag: "ToolResult",
    callId: CallId.make("one"),
    name: "bash",
    text: "goes on",
    isError: false,
    left: "goesOn",
  }),
  userAt(5, "be quick"),
  itemAt(6, says("Sure")),
];
const outcome = (state: Thread.OutcomeItem["state"]) =>
  itemAt(7, { _tag: "Outcome", callId: CallId.make("one"), call: "call-1", name: "bash", state, text: "12 passed" });
const leftRows = (
  turns: ReadonlyArray<Thread.Turn>,
  tools: Thread.Live["tools"] = [],
  expanded: ReadonlySet<string> = new Set(),
) =>
  timelineRows({
    turns,
    live: { partial: null, tools },
    running: false,
    children: [],
    requests: [],
    look: USUAL_LOOK,
    expanded,
  });
const GOES_ON = [{ callId: CallId.make("one"), name: "bash", output: "1 passed", calls: [], isLeft: true as const }];
const worksIn = (rows: ReadonlyArray<Row>) =>
  rows.flatMap((row) => (row.kind === "work" ? [row.work] : row.kind === "work-group" ? row.works : []));

it("keeps a call in sight that goes on without the agent, also once that rests", () => {
  const [work, ...others] = worksIn(leftRows([turnOf(leftItems)], GOES_ON));
  expect(others).toEqual([]);
  expect(work).toMatchObject({
    id: "one",
    status: "running",
    content: { goesOn: true, output: "1 passed", result: undefined },
  });
  // Nobody runs it any more, and nothing says how it ended.
  const open = new Set(["fold:1:end", "group:one"]);
  expect(worksIn(leftRows([turnOf(leftItems)], [], open)).map(({ status }) => status)).toEqual(["stopped", "done"]);
});

it("says of such a call what it came to as soon as it has ended, before the agent hears of it", () => {
  const states = (["done", "failed", "stopped"] as const).map((state) => {
    const rows = rowsOfTurns([turnOf(leftItems)], { ended: [{ callId: CallId.make("one"), state }] });
    return worksIn(rows).map(({ id, status }) => [id, status]);
  });
  expect(states).toEqual([[["one", "done"]], [["one", "failed"]], [["one", "stopped"]]]);
});

it("does not say that an earlier call has ended where that would be read of a later one that is called the same", () => {
  const again = [
    ...leftItems.slice(0, 5),
    itemAt(6, says("", [bash("three", "pnpm test")])),
    outcome("failed"),
    itemAt(8, says("Again")),
  ];
  const open = new Set(["fold:1:end", "group:one"]);
  const rows = rowsOfTurns([turnOf(again)], { expanded: open });
  expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual([]);
  // It says it itself.
  expect(worksIn(rows).find(({ id }) => id === "one")?.status).toBe("failed");
});

it("shows what such a call came to where it is, and that it has ended where the agent hears of it", () => {
  const open = new Set(["fold:1:end", "group:one"]);
  const later = turnOf([outcome("done"), itemAt(8, says("All green"))], { ordinal: 2 });
  for (const turns of [
    [turnOf([...leftItems, outcome("done"), itemAt(8, says("All green"))])],
    [turnOf(leftItems), later],
  ]) {
    const rows = leftRows(turns, [], open);
    expect(worksIn(rows)[0]).toMatchObject({
      status: "done",
      content: { result: { text: "12 passed" }, goesOn: false },
    });
    expect(rows.flatMap((row) => (row.kind === "note" ? [row.label] : []))).toEqual(["Done · pnpm test"]);
  }
  const failed = leftRows([turnOf([...leftItems, outcome("failed")])], [], open);
  expect(worksIn(failed)[0]?.status).toBe("failed");
});

it("calls what has ended by what was asked, once the turn with that is loaded", () => {
  const rowsOf = makeTimeline();
  const later = turnOf([outcome("done"), itemAt(8, says("All green"))], { ordinal: 2 });
  const notes = (turns: ReadonlyArray<Thread.Turn>) =>
    rowsOf({
      turns,
      live: NOTHING_LIVE,
      running: false,
      children: [],
      requests: [],
      look: USUAL_LOOK,
      expanded: new Set(["fold:1:end", "group:one"]),
    }).flatMap((row) => (row.kind === "note" ? [row.label] : []));
  expect(notes([later])).not.toEqual(["Done · pnpm test"]);
  expect(notes([turnOf(leftItems), later])).toEqual(["Done · pnpm test"]);
});

it("says of such a call that it is silent, which is not its end", () => {
  const silence = { since: 9000, isInteractive: false };
  const silent = GOES_ON.map((one) => ({ ...one, silence }));
  const rows = leftRows([turnOf([...leftItems, outcome("silent"), itemAt(8, says("I wait for it"))])], silent);
  expect(worksIn(rows)).toMatchObject([{ id: "one", status: "running", content: { silence, result: undefined } }]);
  expect(leftIn({ tools: silent })).toEqual(new Map([["one", silence]]));
  expect(leftIn({ tools: GOES_ON })).toEqual(new Map([[CallId.make("one"), undefined]]));
});

it("knows what runs now, also what the agent went on without", () => {
  const rest = turnOf(leftItems);
  expect(commandsIn([rest])).toEqual([]);
  const next = turnOf([userAt(7, "and?"), itemAt(8, says("", [bash("three")]))], { ordinal: 2, state: "running" });
  expect(
    commandsIn([rest, next], new Map([[CallId.make("one"), undefined]])).map(({ callId, isLeft }) => [callId, isLeft]),
  ).toEqual([
    ["one", true],
    ["three", false],
  ]);
});

it("knows of a message who wrote it in a service outside, which is nobody's access", () => {
  const writer = { service: "slack", place: "T0AC", id: "U0A1", handle: "anna" };
  const [row] = rowsOfTurns([turnOf([userAt(1, "Can it go out?", { from: "outside", writer })])]);
  expect(row).toMatchObject({ kind: "user", writer, access: undefined, fromAgent: false });
});

const thoughtful = [
  userAt(1, "go"),
  itemAt(2, says("", [bash("a"), bash("b")], "Look first")),
  resultAt(3, "a"),
  resultAt(4, "b"),
  itemAt(5, says("Done.")),
];
const EACH = lookWith(EACH_STEP);
const HIDDEN = lookWith({ "shows.thinking": false });
const WHOLE: ThreadLook = { ...USUAL_LOOK, answers: "whole" };
const worked = (rows: ReadonlyArray<Row>) => rows.flatMap((row) => (row.kind === "work" ? [row.id] : []));

it("has a line for each call where a person wants that, until they fold the turn", () => {
  const rows = rowsFor(thoughtful, { look: EACH });
  expect(worked(rows)).toEqual(["2:thought", "a", "b"]);
  const head = rows.find((row) => row.kind === "turn-fold");
  expect(head).toMatchObject({ expanded: true });
  const folded = rowsFor(thoughtful, { look: EACH, expanded: new Set(head?.toggles) });
  expect(folded.map(brief)).toEqual(["user: go", "fold: Worked for 4s", "answer: Done."]);
});

it("has a line for each call also while the agent works, and one for what goes on", () => {
  const working = [...thoughtful.slice(0, 4), itemAt(5, says("", [bash("c")]))];
  const rows = rowsFor(working, { look: EACH, running: true });
  expect(worked(rows)).toEqual(["2:thought", "a", "b"]);
  expect(rows.at(-1)).toMatchObject({ kind: "work-live", work: { id: "c" }, steps: 1 });
});

it("keeps the line of a call that goes on beside others as those end", () => {
  const both = [userAt(1, "go"), itemAt(2, says("", [bash("a"), bash("b")]))];
  const [begun, over] = [both, [...both, resultAt(3, "b")]].map((items) =>
    rowsFor(items, { look: EACH, running: true }),
  );
  expect(worked(begun ?? [])).toEqual(["a"]);
  expect(begun?.at(-1)).toMatchObject({ kind: "work-live", work: { id: "b" } });
  expect(worked(over ?? [])).toEqual(["a", "b"]);
  expect(over?.at(-1)).toMatchObject({ kind: "work-live", work: { id: "a" } });
});

const whole = (rows: ReadonlyArray<Row>) => rows.flatMap((row) => ("thought" in row ? (row.thought?.id ?? []) : []));

it("has a thought whole while it comes, and in a line of its own after that, but never in both", () => {
  const thinks = says("", [bash("c")], "Then there");
  const rowsWith = (items: typeof thoughtful, live?: Thread.Live) =>
    rowsFor(items, { look: EACH, running: true, ...(live === undefined ? {} : { live }) });
  const before = thoughtful.slice(0, 4);
  const comes = rowsWith(before, { partial: { ...thinks, toolCalls: [] }, tools: [] });
  expect([worked(comes), whole(comes)]).toEqual([["2:thought", "a", "b"], ["live:thought"]]);
  const calls = rowsWith(before, { partial: thinks, tools: [] });
  expect([worked(calls), whole(calls)]).toEqual([["2:thought", "a", "b", "live:thought"], []]);
  const runs = rowsWith([...before, itemAt(5, thinks)]);
  expect([worked(runs), whole(runs)]).toEqual([["2:thought", "a", "b", "5:thought"], []]);
  expect(runs.at(-1)).toMatchObject({ kind: "work-live", work: { id: "c" } });
});

it("leaves out thoughts where a person wants none, and only says that there is one", () => {
  expect(worked(rowsFor(thoughtful, { look: lookWith({ ...EACH_STEP, "shows.thinking": false }) }))).toEqual([
    "a",
    "b",
  ]);
  const thinking = { partial: says("", [], "Secret plan"), tools: [] };
  const [first] = thoughtful;
  const alone = rowsFor(first === undefined ? [] : [first], { look: HIDDEN, running: true, live: thinking });
  expect(alone.map(brief)).toEqual(["user: go", "working", "thinking: Thinking"]);
  const after = rowsFor(thoughtful.slice(0, 4), { look: HIDDEN, running: true, live: thinking });
  expect(after.at(-1)).toMatchObject({ kind: "work-live", steps: 2, holds: ["a", "b"] });
  expect(JSON.stringify(after)).not.toContain("Secret plan");
});

it("has no head over an answer that only a hidden thought came before", () => {
  const rows = rowsFor([userAt(1, "go"), itemAt(2, says("Yes.", [], "Easy"))], { look: HIDDEN });
  expect(rows.map(brief)).toEqual(["user: go", "answer: Yes."]);
});

it("says that the agent writes, and has the answer once it is whole", () => {
  const live = { partial: says("There was no in"), tools: [] };
  const rows = rowsFor([userAt(1, "go")], { look: WHOLE, running: true, live });
  expect(rows.map(brief)).toEqual(["user: go", "working", "thinking: Writing"]);
  const stored = rowsFor([userAt(1, "go"), itemAt(2, says("There was no index."))], { look: WHOLE });
  expect(stored.map(brief)).toContain("answer: There was no index.");
});

it("has each paragraph of an answer once it is whole, where a person wants that, and says that more is written", () => {
  const look: ThreadLook = { ...USUAL_LOOK, answers: "paragraphs" };
  const rowsWith = (text: string, calls: ReadonlyArray<Thread.ToolCall> = []) =>
    rowsFor([userAt(1, "go")], { look, running: true, live: { partial: says(text, calls), tools: [] } });
  const after = (...rows: Parameters<typeof rowsWith>) =>
    rowsWith(...rows)
      .map(brief)
      .slice(2);
  expect(after("There was no")).toEqual(["thinking: Writing"]);
  expect(after("There was no index.\n\nNow th")).toEqual(["text: There was no index.\n", "thinking: Writing"]);
  // With a call after it, all of it is here.
  expect(after("There was no index.\n\nI add one.", [bash("a")])[0]).toBe("text: There was no index.\n\nI add one.");
  const stored = rowsFor([userAt(1, "go"), itemAt(2, says("There was no index.\n\nNow there is."))], { look });
  expect(stored.map(brief)).toContain("answer: There was no index.\n\nNow there is.");
});

it("asks at once what waits for the person, also while answers wait until they are whole", () => {
  const items = [userAt(1, "go"), itemAt(2, says("One question.", [bash("c")]))];
  const rows = rowsFor(items, { look: WHOLE, running: true, requests: [request("r", "c")] });
  expect(rows.map(brief)).toContain("request: r");
});

it("makes the rows of a turn anew once another look is chosen", () => {
  const rowsOf = makeTimeline();
  const input = {
    turns: [turnOf(thoughtful)],
    live: NOTHING_LIVE,
    running: false,
    children: [],
    requests: [],
    expanded: new Set<string>(),
  };
  expect(worked(rowsOf({ ...input, look: USUAL_LOOK }))).toEqual([]);
  expect(worked(rowsOf({ ...input, look: EACH }))).toEqual(["2:thought", "a", "b"]);
});
