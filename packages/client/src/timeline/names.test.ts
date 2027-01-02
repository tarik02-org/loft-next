import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { lookWith } from "#/testing/looks.ts";
import { expect, it } from "vite-plus/test";

import { makeNames, makeStored, renamed } from "#/timeline/names.ts";
import type { Names } from "#/timeline/names.ts";
import { rowOf, takenOf } from "#/message/sent.ts";
import type { Sent } from "#/message/sent.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import type { Row } from "#/timeline/row.ts";
import { waitingRows } from "#/timeline/rows.ts";
import { turnOf, itemAt, says, bash } from "#/testing/turns.ts";

/** Thinks, and makes calls of these names. */
const saysWith = (text: string, thinking = "", calls: ReadonlyArray<string> = []) =>
  says(
    text,
    calls.map((callId) => bash(callId)),
    thinking,
  );
const asked = itemAt(1, { _tag: "User", text: "Why?" });
type Items = Parameters<typeof turnOf>[0];

const rowsOf = (items: Items, partial: Thread.AssistantItem | null, state: Thread.Turn["state"] = "running") =>
  timelineRows({
    turns: [turnOf(items, { state })],
    live: { partial, tools: [] },
    running: state === "running",
    children: [],
    requests: [],
    look: lookWith({}),
    expanded: new Set(),
  });

/** What a conversation looks like as it goes on: each row by its kind, with the thing on the page that it is. */
function played(states: ReadonlyArray<ReadonlyArray<Row>>) {
  const namesOf = makeNames();
  return states.map((rows) => {
    const names = namesOf(rows, () => true);
    const nameOf = (kind: Row["kind"]) => names.of.get(rows.findLast((row) => row.kind === kind)?.id ?? "");
    return { ...names, nameOf };
  });
}
const kindsOf = ({ gone }: Pick<Names, "gone">) => gone.map(({ row }) => row.kind);

it("has an answer stay the same thing when it is stored, and the next one be another", () => {
  const call = itemAt(2, saysWith("I look.", "", ["one"]));
  const [first, stored, next, last] = played([
    rowsOf([asked], saysWith("I lo")),
    rowsOf([asked, call], null),
    rowsOf([asked, call], saysWith("It is")),
    rowsOf([asked, call, itemAt(4, saysWith("It is so."))], null, "done"),
  ]);
  expect(stored?.nameOf("assistant")).toBe(first?.nameOf("assistant"));
  expect(next?.nameOf("assistant")).not.toBe(first?.nameOf("assistant"));
  expect(last?.nameOf("assistant")).toBe(next?.nameOf("assistant"));
});

it("folds what the agent thought into its line, and has `Working` become what the turn took", () => {
  const [thinking, answering, over] = played([
    rowsOf([asked], saysWith("", "Let me see")),
    rowsOf([asked], saysWith("It is", "Let me see")),
    rowsOf([asked, itemAt(2, saysWith("It is so.", "Let me see"))], null, "done"),
  ]);
  expect(answering?.nameOf("work")).toBe(thinking?.nameOf("work-live"));
  expect(over?.nameOf("turn-fold")).toBe(answering?.nameOf("working"));
});

it("keeps the line over a turn the same thing as its agent rests and goes on", () => {
  const worked = [asked, itemAt(2, saysWith("", "", ["one"])), itemAt(3, saysWith("It runs."))];
  const outcome = itemAt(4, {
    _tag: "Outcome",
    callId: CallId.make("zero"),
    call: "call-1",
    name: "bash",
    state: "done",
    text: "",
  });
  const [working, rests, goesOn, over] = played([
    rowsOf(worked, null),
    rowsOf(worked, null, "done"),
    rowsOf([...worked, outcome], null),
    rowsOf([...worked, outcome, itemAt(5, saysWith("It is over."))], null, "done"),
  ]);
  const line = working?.nameOf("working");
  expect(line).toBeDefined();
  expect([rests?.nameOf("turn-fold"), goesOn?.nameOf("working"), over?.nameOf("turn-fold")]).toEqual([
    line,
    line,
    line,
  ]);
});

it("gives the place of `Thinking` to an answer without a thought, and folds `Working` away with nothing to show", () => {
  const [waiting, answering, over] = played([
    rowsOf([asked], null),
    rowsOf([asked], saysWith("It is")),
    rowsOf([asked, itemAt(2, saysWith("It is so."))], null, "done"),
  ]);
  expect(answering?.nameOf("assistant")).toBe(waiting?.nameOf("thinking"));
  expect(kindsOf(answering ?? { gone: [] })).toEqual([]);
  expect(kindsOf(over ?? { gone: [] })).toEqual(["working"]);
});

it("shows only what is new after what was there as coming", () => {
  const begun = rowsOf([asked], null);
  const older = [
    ...rowsOf([itemAt(-1, { _tag: "User", text: "Before" }), itemAt(0, saysWith("So"))], null, "done"),
    ...begun,
  ];
  const [opened, read, answered] = played([
    begun,
    older,
    [...older.slice(0, -1), ...rowsOf([asked], saysWith("It")).slice(-1)],
  ]);
  expect(opened?.arriving.size).toBe(0);
  expect(read?.arriving.size).toBe(0);
  expect(answered?.arriving.size).toBe(0);
  const [, came] = played([begun.slice(0, 1), begun]);
  expect(came?.arriving.size).toBe(2);
});

it("has a card go from where it was once its answer stands further up", () => {
  const before = rowsOf([asked, itemAt(2, saysWith("", "", ["one"]))], null);
  // Only what names go by.
  const card = { kind: "request", id: "request" } as unknown as Row;
  const answer = { kind: "answered", id: "request" } as unknown as Row;
  const [first, ...rest] = before;
  if (first === undefined) {
    throw new Error("There is a message");
  }
  const [, moved] = played([
    [...before, card],
    [first, answer, ...rest],
  ]);
  expect(moved?.gone.map(({ name, row }) => [name, row.kind])).toEqual([["request", "request"]]);
  expect(moved?.of.get("request")).not.toBe("request");
  expect(moved?.arriving).toEqual(new Set([moved?.of.get("request")]));
  const [, stays] = played([
    [...before, card],
    [...before, answer],
  ]);
  expect(stays?.of.get("request")).toBe("request");
  expect(stays?.gone).toEqual([]);
});

const sent: Sent = {
  id: "sent:a",
  at: 0,
  after: 1,
  text: "And **now**?",
  recording: undefined,
  files: [],
  captures: [],
  lineComments: [],
  folders: [],
  credentials: [],
  isSteer: true,
};

it("keeps a sent message the same thing once the agent has it", () => {
  const steer = itemAt(3, { _tag: "User", text: "And **now**?", sentAs: "sent:a" });
  const items = [asked, itemAt(2, saysWith("I look.", "", ["one"])), steer];
  const before = [...rowsOf(items.slice(0, 2), null), rowOf(sent)];
  const [waiting, there] = played([before, rowsOf(items, null)]);
  expect(waiting?.of.get("sent:a")).toBe("sent:a");
  expect(there?.of.get("3")).toBe("sent:a");
});

it("keeps one of another page the same thing, in the same shape, once the agent has it", () => {
  const content = { _tag: "User", text: "And **now**?", sentAs: "sent:a" } as const;
  const [row] = waitingRows([{ id: "a", at: 0, content }], true);
  const items = [asked, itemAt(2, saysWith("I look.", "", ["one"]))];
  const after = rowsOf([...items, itemAt(3, content)], null);
  const [waiting, there] = played([[...rowsOf(items, null), ...(row === undefined ? [] : [row])], after]);
  expect(waiting?.of.get("sent:a")).toBe("sent:a");
  expect(there?.of.get("3")).toBe("sent:a");
  expect(after.find(({ id }) => id === "3")).toMatchObject({ kind: "user", steer: row?.steer });
});

const waiting = (id: string, isHeld?: true) => ({
  id,
  at: 0,
  content: { _tag: "User", text: id } as const,
  ...(isHeld === undefined ? {} : { isHeld }),
});
it("has one that comes before the agent has begun be sent while it works, but for the first", () => {
  const all = [waiting("held", true), waiting("one"), waiting("two")];
  const [before, during] = [false, true].map((isAtWork) => waitingRows(all, isAtWork).map(({ steer }) => steer));
  expect(before).toEqual([false, false, true]);
  expect(during).toEqual([false, true, true]);
});

it("shows a message as coming only where something stands below it", () => {
  const working = rowsOf([asked, itemAt(2, saysWith("I look.", "", ["one"]))], null);
  const [, last] = played([working, [...working, rowOf(sent)]]);
  expect(last?.arriving.size).toBe(0);
  const [, above] = played([working, [...working.slice(0, -1), rowOf(sent), ...working.slice(-1)]]);
  expect(above?.arriving).toEqual(new Set(["sent:a"]));
});

const turn = (...items: Items) => [turnOf([asked, ...items])];
const user = (position: number, sentAs?: string) =>
  itemAt(position, { _tag: "User", text: "And **now**?", ...(sentAs === undefined ? {} : { sentAs }) });

it("knows its own messages by their identity, whatever they say", () => {
  const names = ["sent:a", "sent:b"];
  expect(takenOf(names, turn(user(2), user(3, "sent:b"), user(4, "sent:of another page")))).toEqual(
    new Set(["sent:b"]),
  );
  expect(takenOf(names, turn(user(2, "sent:a"), user(3, "sent:b")))).toEqual(new Set(names));
  expect(takenOf([], turn(user(2, "sent:a")))).toEqual(new Set());
});

it("leaves open what somebody opened while it was live", () => {
  const [, over] = played([
    rowsOf([asked], saysWith("It is", "Let me see")),
    rowsOf([asked, itemAt(2, saysWith("It is so.", "Let me see", ["one"]))], null),
  ]);
  expect(renamed(new Set(["group:live:thought", "live:thought", "1:full"]), over?.stored ?? [])).toEqual([
    ["group:live:thought", "group:2:thought"],
    ["live:thought", "2:thought"],
  ]);
});

it("tells of what was stored until the page has shown it, each once", () => {
  const { withThose, onShown } = makeStored();
  const stored = [["pending", "4"]] as const;
  expect(withThose(stored)).toEqual([["pending", "4"]]);
  expect(withThose(stored)).toEqual([["pending", "4"]]);
  expect(withThose([])).toEqual([["pending", "4"]]);
  onShown();
  expect(withThose([])).toEqual([]);
});
