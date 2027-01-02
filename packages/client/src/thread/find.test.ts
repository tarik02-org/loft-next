import { CallId } from "@loft/domain/CallId";
import { withoutNothing } from "@loft/domain/quietEnd";
import type { ItemPlace } from "@loft/domain/Search";
import { RequestId } from "@loft/domain/Request";
import * as Thread from "@loft/domain/Thread";
import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import {
  anchorOf,
  firstFrom,
  leaveBeside,
  numberOf,
  occurrenceAt,
  openingsFor,
  positionOf,
  startOf,
  totalOf,
} from "#/thread/find.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";
import { bash as bashWith, turnOf, itemAt, userAt, resultAt, says } from "#/testing/turns.ts";
import { threadOf } from "@loft/domain/testing/threads";
import { EACH, lookWith } from "#/testing/looks.ts";

const bash = (callId: string) => bashWith(callId, callId);
/** A turn with a message that steered it: its work is in two folds, and in groups within these. */
const items = [
  userAt(1, "go"),
  itemAt(2, says("Looking.", [bash("a"), bash("b")], "Hm")),
  resultAt(3, "a"),
  resultAt(4, "b"),
  userAt(5, "faster"),
  itemAt(6, says("", [bash("c"), bash("d")])),
  resultAt(7, "c"),
  resultAt(8, "d"),
  itemAt(9, says("Done.")),
];
const turns = [turnOf(items)];
const inputOf = (expanded: ReadonlySet<string> = new Set()): TimelineInput => ({
  turns,
  live: { partial: null, tools: [] },
  running: false,
  children: [],
  requests: [],
  look: USUAL_LOOK,
  expanded,
});
const idsOn = (rows: ReadonlyArray<Row>) =>
  rows.flatMap((row) => [row.id, ...(row.kind === "work-group" ? row.works.map(({ id }) => id) : [])]);
const call = (position: number, callId: string): ItemPlace => ({ _tag: "Call", position, callId: CallId.make(callId) });

it("leads to the questions that are there in the place of their call", () => {
  const ask = { _tag: "Questions" as const, questions: [], isAwaited: true };
  const of = { threadId: Thread.ThreadId.make("parent"), answer: null, createdAt: 0 };
  const requests = [{ ...of, id: RequestId.make("r"), callId: CallId.make("d"), ask }];
  expect(anchorOf({ ...inputOf(), requests }, call(6, "d"))).toBe("r");
  expect(anchorOf({ ...inputOf(), requests }, call(6, "c"))).toBe("c");
});

it("leads to the files that an agent ended with, as its call has no row", () => {
  const end = { _tag: "ToolResult" as const, callId: CallId.make("end"), name: "status", text: "", isError: false };
  const all = [userAt(1, "go"), itemAt(2, says("", [])), itemAt(3, { ...end, along: { attachments: [] } })];
  expect(anchorOf({ ...inputOf(), turns: [turnOf(all)] }, call(3, "end"))).toBe("3:files");
});

it("unfolds long questions in which something was found", () => {
  const question = { name: "Quay", question: "Open?\n\nIt is late.", choices: [], several: false };
  const ask = { _tag: "Questions" as const, questions: [question, { ...question, name: "Gate" }], isAwaited: true };
  const of = { threadId: Thread.ThreadId.make("parent"), answer: null, createdAt: 0 };
  const requests = [{ ...of, id: RequestId.make("r"), callId: CallId.make("d"), ask }];
  const openings = openingsFor({ ...inputOf(), requests }, "r", 6);
  expect([...openings]).toEqual(expect.arrayContaining([RowId.question("r", 0), RowId.question("r", 1)]));
});

it("marks the row of leave too, for a call that something was found in", () => {
  const of = { threadId: Thread.ThreadId.make("parent"), createdAt: 0, answer: { _tag: "Declined" as const } };
  const leave = { _tag: "Approval" as const, action: { kind: "command.run" as const, target: "nimbus", detail: "" } };
  const questions = { _tag: "Questions" as const, questions: [], isAwaited: true };
  const requests = [
    { ...of, id: RequestId.make("for d"), callId: CallId.make("d"), ask: leave },
    { ...of, id: RequestId.make("for c"), callId: CallId.make("c"), ask: leave },
    { ...of, id: RequestId.make("asks"), callId: CallId.make("d"), ask: questions },
  ];
  expect(leaveBeside(requests, [{ place: call(6, "d"), count: 1 }])).toEqual(["for d"]);
});

it("opens what hides a place, and nothing else", () => {
  const input = inputOf();
  expect(idsOn(timelineRows(input))).not.toContain("d");
  const openings = openingsFor(input, anchorOf(input, call(6, "d")) ?? "", 6);
  const shown = idsOn(timelineRows(inputOf(openings)));
  expect(shown).toContain("d");
  // The other fold of the turn stays as it is.
  expect(shown).not.toContain("a");
  expect(shown).not.toContain("2:text");
});

it("keeps a fold open when the one before it is opened", () => {
  const second = openingsFor(inputOf(), "d", 6);
  const both = new Set([...second, ...openingsFor(inputOf(second), "a", 2)]);
  expect(idsOn(timelineRows(inputOf(both)))).toEqual(expect.arrayContaining(["a", "d"]));
});

it("knows the element of each kind of place, and none for what is not loaded", () => {
  const input = inputOf();
  expect(anchorOf(input, { _tag: "Text", position: 1 })).toBe("1");
  expect(anchorOf(input, { _tag: "Text", position: 9 })).toBe("9:text");
  expect(anchorOf(input, { _tag: "Thought", position: 2 })).toBe("2:thought");
  expect(anchorOf(input, call(2, "b"))).toBe("b");
  expect(anchorOf(input, { _tag: "Text", position: 40 })).toBeUndefined();
});

it("finds the answer of a subagent at the call that started it", () => {
  const child = Thread.ThreadId.make("child");
  const thread = threadOf("child", {
    title: "Helper",
    parent: { threadId: Thread.ThreadId.make("parent"), callId: CallId.make("s") },
  });
  const report = itemAt(4, { _tag: "Report", threadId: child, title: "Helper", state: "done", text: "found it" });
  const input = {
    ...inputOf(),
    turns: [
      turnOf([userAt(1, "go"), itemAt(2, says("", [bash("s")])), resultAt(3, "s"), report, itemAt(5, says("Fine."))]),
    ],
    children: [thread],
  };
  expect(anchorOf(input, { _tag: "Text", position: 4 })).toBe("s");
  const rows = timelineRows({ ...input, expanded: openingsFor(input, "s", 4) });
  expect(rows.some((row) => row.kind === "subagents")).toBe(true);
});

it("goes from match to match and round at the ends, from where the reader is", () => {
  const matches = [
    { place: { _tag: "Text", position: 1 }, count: 2 },
    { place: call(6, "c"), count: 1 },
    { place: call(6, "d"), count: 3 },
  ] as const;
  expect(totalOf(matches)).toBe(6);
  expect(occurrenceAt(matches, 2)).toEqual({ place: call(6, "c"), nth: 0 });
  expect(occurrenceAt(matches, 6)).toEqual({ place: { _tag: "Text", position: 1 }, nth: 0 });
  expect(occurrenceAt(matches, -1)).toEqual({ place: call(6, "d"), nth: 2 });
  expect(numberOf(matches, { place: call(6, "d"), nth: 1 })).toBe(4);
  expect(numberOf(matches, { place: call(6, "x"), nth: 0 })).toBeUndefined();
  expect(firstFrom(matches, 4)).toEqual({ place: call(6, "c"), nth: 0 });
  expect(firstFrom(matches, 9)).toEqual({ place: { _tag: "Text", position: 1 }, nth: 0 });
  expect(firstFrom([], 1)).toBeUndefined();
});

it("tells where on the page is where in the thread", () => {
  expect(
    ["5", "2:text", "fold:1:end", "group:c:toggle", "d", "live-activity"].map((id) => positionOf(turns, id)),
  ).toEqual([5, 2, 1, 6, 6, Infinity]);
});

it("says how far back to read to show where somebody was, which a fold does not tell of a long turn", () => {
  const at = (id: string, ...after: ReadonlyArray<string>) => startOf(turns, { _tag: "Row", id, after });
  expect(at("2:text")).toBe(2);
  expect(at("c")).toBe(6);
  expect(at("fold:1:end", "group:c:toggle", "9:text")).toBe(6);
  expect(startOf(turns, { _tag: "End" })).toBeUndefined();
});

it("opens a thought that nobody wants to see, also where no row says that there is one", () => {
  const look = lookWith({ "shows.thinking": false });
  const alone = [turnOf([userAt(1, "go"), itemAt(2, says("Yes.", [], "Easy"))])];
  const input = { ...inputOf(), turns: alone, look };
  const id = anchorOf(input, { _tag: "Thought", position: 2 }) ?? "";
  expect(id).toBe("2:thought");
  expect(idsOn(timelineRows(input))).toEqual(["1", "2:text"]);
  expect(idsOn(timelineRows({ ...input, expanded: openingsFor(input, id, 2) }))).toContain("2:thought");
});

it("opens a turn that somebody folded where each call has a line", () => {
  const look = lookWith(EACH);
  const head = timelineRows({ ...inputOf(), look }).find((row) => row.kind === "turn-fold");
  const folded = { ...inputOf(new Set(head?.toggles)), look };
  expect(idsOn(timelineRows(folded))).not.toContain("a");
  const expanded = new Set([...(head?.toggles ?? []), ...openingsFor(folded, "a", 2)]);
  const opened = timelineRows({ ...folded, expanded });
  expect(idsOn(opened)).toContain("a");
  // Pressed again, it is folded.
  const again = opened.find((row) => row.kind === "turn-fold")?.toggles ?? [];
  const without = new Set([
    ...[...expanded].filter((name) => !again.includes(name)),
    ...again.filter((name) => !expanded.has(name)),
  ]);
  expect(idsOn(timelineRows({ ...folded, expanded: without }))).not.toContain("a");
});

it("opens a quiet turn hidden by Calm when a match is in its work", () => {
  const look = lookWith({ hasEvents: false });
  const quiet = [
    turnOf([
      itemAt(1, {
        _tag: "Wake",
        happenings: [
          {
            _tag: "Event",
            server: "gh",
            event: "checks",
            notes: [],
            at: "2026-12-31T12:00:00Z",
            data: "{}",
            cut: false,
            file: null,
          },
        ],
      }),
      itemAt(2, says("", [bash("q")])),
      resultAt(3, "q"),
      itemAt(4, withoutNothing(says("<nothing />"))),
    ]),
  ];
  const input = { ...inputOf(), turns: quiet, look };
  expect(idsOn(timelineRows(input))).toEqual([]);
  const expanded = openingsFor(input, "q", 2);
  expect(idsOn(timelineRows({ ...input, expanded }))).toContain("q");
});
