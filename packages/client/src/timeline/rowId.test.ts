import { expect, it } from "vite-plus/test";

import * as RowId from "#/timeline/rowId.ts";

// The server keeps these names for what people have unfolded, so they are written out here.
it.each([
  ["12", RowId.item(12), { _tag: "Item", position: 12, part: undefined }],
  ["12:text", RowId.part(RowId.item(12), "text"), { _tag: "Item", position: 12, part: "text" }],
  ["12:thought", RowId.part(RowId.item(12), "thought"), { _tag: "Item", position: 12, part: "thought" }],
  ["12:error", RowId.part(RowId.item(12), "error"), { _tag: "Item", position: 12, part: "error" }],
  ["12:files", RowId.part(RowId.item(12), "files"), { _tag: "Item", position: 12, part: "files" }],
  ["12:0", RowId.happening(12, 0), { _tag: "Happening", position: 12, index: 0 }],
  ["fold:12:end", RowId.fold(12), { _tag: "Turn", position: 12 }],
  ["12:working", RowId.working(12), { _tag: "Turn", position: 12 }],
  ["12:stopped", RowId.stopped(12), { _tag: "Turn", position: 12 }],
  ["live:text", RowId.LIVE_TEXT, { _tag: "Live" }],
  ["live:thought", RowId.LIVE_THOUGHT, { _tag: "Live" }],
  ["call_7", "call_7", { _tag: "Own", id: "call_7" }],
  // As some providers name calls.
  ["functions.bash:0", "functions.bash:0", { _tag: "Own", id: "functions.bash:0" }],
  ["live-activity", RowId.ACTIVITY, { _tag: "Own", id: "live-activity" }],
  ["handing-over", RowId.HANDING_OVER, { _tag: "Own", id: "handing-over" }],
  ["summing-up", RowId.SUMMING_UP, { _tag: "Own", id: "summing-up" }],
  ["pending-instructions", RowId.PENDING_INSTRUCTIONS, { _tag: "Own", id: "pending-instructions" }],
  ["sent:one", RowId.sent("one"), { _tag: "Own", id: "sent:one" }],
])("calls a row %s, and reads that again", (name, made, read) => {
  expect(made).toBe(name);
  expect(RowId.parse(name)).toEqual(read);
});

it.each([
  ["group:12:thought", RowId.group("12:thought")],
  ["group:12:thought:toggle", RowId.groupToggle(RowId.group("12:thought"))],
  ["group:12:thought:content", RowId.groupContent(RowId.group("12:thought"))],
  ["subagents:12:thought", RowId.subagents("12:thought")],
  ["12:thought:full", RowId.full("12:thought")],
  ["12:thought:request", RowId.request("12:thought")],
  ["12:thought:command", RowId.command("12:thought")],
])("reads %s as what is where the first of it is", (name, made) => {
  expect(made).toBe(name);
  expect(RowId.parse(name)).toEqual({ _tag: "Around", first: { _tag: "Item", position: 12, part: "thought" } });
});

it("says what a name is within", () => {
  expect(RowId.startsOf("call/1:command")).toEqual(["call", "call/1", "call/1:command"]);
  expect(RowId.startsOf("12")).toEqual(["12"]);
});

it("gives what was within something the name of what that has become", () => {
  expect(RowId.moved("live:thought", "live:thought", "2:thought")).toBe("2:thought");
  expect(RowId.moved("group:live:thought", "live:thought", "2:thought")).toBe("group:2:thought");
  expect(RowId.moved("live:text:full", "live:text", "2:text")).toBe("2:text:full");
  expect(RowId.moved("live:texts", "live:text", "2:text")).toBeUndefined();
});
