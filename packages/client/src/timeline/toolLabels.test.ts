import type * as Schema from "effect/Schema";
import { CallId } from "@loft/domain/CallId";
import { KEPT_TEXT } from "@loft/domain/itemParts";
import type { ScriptCall } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { outcomeLabel } from "#/timeline/outcomes.ts";
import type { Work } from "#/timeline/row.ts";
import { serverCall } from "#/timeline/toolCalls.ts";
import {
  groupSummary,
  kindOf,
  liveLabel,
  sameKind,
  scriptCallLabel,
  scriptRowLabel,
  workLabel,
} from "#/timeline/toolLabels.ts";

const call = (
  name: string,
  args: Schema.JsonObject,
  status: Work["status"] = "done",
  calls: ReadonlyArray<ScriptCall> = [],
): Work => ({
  id: JSON.stringify([name, args]),
  at: 0,
  status,
  content: {
    _tag: "Call",
    call: { callId: CallId.make("c"), name, arguments: args },
    result: undefined,
    output: "",
    calls,
  },
});

it("names a command by its purpose if the agent said it, and by itself otherwise", () => {
  const command = "cd app && pnpm test";
  expect(workLabel(call("bash", { command }))).toBe("pnpm test");
  expect(workLabel(call("bash", { command, description: "Run the tests" }))).toBe("Run the tests");
  expect(workLabel(call("bash", { command, description: "Run the tests" }, "failed"))).toBe("Failed · Run the tests");
});

it("says of a command that was refused that it was, and of one that failed only that", () => {
  const refused = (args: Schema.JsonObject): Work => {
    const { content, ...work } = call("bash", args, "failed");
    const result = { _tag: "ToolResult", callId: CallId.make("c"), name: "bash", text: "No", isError: true } as const;
    return {
      ...work,
      content: content._tag === "Call" ? { ...content, result: { ...result, isRefused: true } } : content,
    };
  };
  expect(workLabel(refused({ command: "ls" }))).toBe("Refused · ls");
  expect(workLabel(refused({ command: "ls", description: "Look around" }))).toBe("Refused · Look around");
  expect(workLabel(call("bash", { command: "ls" }, "failed"))).toBe("ls");
});

it("says with what something was started, as far as the agent said it", () => {
  const started = { title: "Tides", task: "Look" };
  expect(workLabel(call("start_thread", started))).toBe("Started the thread Tides");
  expect(workLabel(call("start_thread", { ...started, model: "opus", agent: "Pi", effort: "high" }))).toBe(
    "Started the thread Tides with opus, Pi, high",
  );
  expect(workLabel(call("start_project", { name: "Tides", task: "Look", profile: "Careful" }))).toBe(
    "Started the thread Tides with Careful",
  );
});

it("says of a call that a message came before that it was not run, and of none that somebody stopped it", () => {
  const notRun = (name: string, args: Schema.JsonObject): string => {
    const { content, ...work } = call(name, args, "stopped");
    const result = { _tag: "ToolResult", callId: CallId.make("c"), name, text: "No", isError: true } as const;
    return workLabel({
      ...work,
      content: content._tag === "Call" ? { ...content, result: { ...result, left: "notRun" } } : content,
    });
  };
  expect(notRun("bash", { command: "pnpm test" })).toBe("Not run · pnpm test");
  expect(notRun("bash", { command: "pnpm test", description: "Run the tests" })).toBe("Not run · Run the tests");
  // As one that was stopped, whose words have only the file.
  expect(notRun("edit", { path: "a.ts" })).toBe("Not run · a.ts");
  expect(workLabel(call("bash", { command: "ls", description: "Look around" }, "stopped"))).toBe(
    "Stopped · Look around",
  );
});

it("says of a command that goes on what it is about, and how it went", () => {
  expect(liveLabel(call("bash", { command: "cd app && CI=1 pnpm test" }, "running"))).toBe("Running · pnpm test");
  expect(liveLabel(call("bash", { command: "cat src/a.ts" }))).toBe("Read a.ts");
  expect(liveLabel(call("bash", { command: "cat src/a.ts" }, "failed"))).toBe("Failed · Read a.ts");
});

it("names file calls by what they do", () => {
  expect(workLabel(call("write", { path: "a.ts" }))).toBe("Created a.ts");
  expect(workLabel(call("edit", { path: "a.ts" }, "running"))).toBe("Editing a.ts");
  expect(workLabel(call("edit", { path: "a.ts" }, "failed"))).toBe("Failed to edit a.ts");
});

it("says what was typed into a terminal, key by key", () => {
  const steps = [{ text: "y", key: "Enter" }, { key: "ArrowDown" }, { key: "Ctrl+C" }];
  expect(workLabel(call("type_in_terminal", { steps }))).toBe("Typed “y” ⏎ ↓ Ctrl+C");
  expect(workLabel(call("type_in_terminal", { steps }, "running"))).toBe("Typing “y” ⏎ ↓ Ctrl+C");
  expect(workLabel(call("see_terminal", {}))).toBe("Looked at a terminal");
});

it("sums up a group by its two most telling actions", () => {
  const works = [
    call("read", { path: "a.ts" }),
    call("read", { path: "a.ts", offset: 100 }),
    call("bash", { command: "ls" }),
    call("edit", { path: "a.ts" }),
    call("edit", { path: "b.ts" }),
  ];
  expect(groupSummary(works)).toBe("Ran 1 command, changed 2 files, and performed 2 other actions");
  expect(groupSummary(works.slice(0, 2))).toBe("Read 1 file");
  expect([sameKind(works), sameKind(works.slice(0, 2))]).toEqual(["hammer", "eye"]);
});

const thought = (text: string) => workLabel({ ...call("bash", {}), content: { _tag: "Thought", text } });

it("names a thought by its headlines, or else by what it says, without signs of Markdown", () => {
  expect(thought("**Defining a typed endpoint**\n\nI need `events`.")).toBe("Defining a typed endpoint");
  expect(thought("**Reading**\n\nThis.\n\n## Choosing **one**\n\nThat.")).toBe("Reading · Choosing one");
  expect(thought("It is **not** the\nsame `file`.")).toBe("It is not the same file.");
  expect(thought("  ")).toBe("Thought");
});

it("names a script by its first comment, and its calls by what they are about", () => {
  const made: ScriptCall = {
    callId: CallId.make("c/c1"),
    name: "bash",
    input: '{"command":"ls"}',
    state: "done",
    error: null,
  };
  const code = '// @options: {"timeout_ms": 1}\n// Count the tests\nreturn 1';
  expect(workLabel(call("codemode", { code }, "running", [made, made]))).toBe("Running · Count the tests · 2 calls");
  expect(workLabel(call("codemode", { code: "/* Sum up */ return 1" }))).toBe("Sum up");
  expect(workLabel(call("codemode", { code: "return 1 // not this" }))).toBe("Script");
  expect(scriptCallLabel(made)).toBe("ls");
  expect(scriptCallLabel({ name: "bash", input: '{"command":"ls -la","description":"List \\"all\\"' })).toBe(
    'List "all"',
  );
  expect(scriptCallLabel({ name: "read", input: '{"at":"mac","path":"/a b.ts"}' })).toBe("read /a b.ts");
  expect(scriptCallLabel({ name: "stop_subagent", input: "{}" })).toBe("stop_subagent");
});

it("tells a server's tool from Loft's own, with the server's name", () => {
  expect(serverCall("tracker__get_issue")).toEqual({ server: "tracker", tool: "get_issue" });
  // A tool may have such a name itself; the first two underscores are the ones between them.
  expect(serverCall("my_hub__a__b")).toEqual({ server: "my-hub", tool: "a__b" });
  expect(serverCall("hub__read_file_0123456789abcdef")).toEqual({ server: "hub", tool: "read_file" });
  expect(serverCall("read_mention")).toBeUndefined();

  const works = [call("tracker__get_issue", { id: 7 }), call("tracker__close", { id: 7 }, "failed")];
  expect(works.map((work) => workLabel(work))).toEqual(["tracker · get_issue", "Failed · tracker · close"]);
  expect(works.map((work) => kindOf(work).icon)).toEqual(["plug", "plug"]);
  expect(groupSummary(works)).toBe("Called tracker 2 times");
  expect(scriptCallLabel({ name: "tracker__find", input: '{"query":"open bugs"}' })).toBe("tracker · find open bugs");
});

it("tells reading a skill from reading a file", () => {
  const skill = call("read", { at: "workspace", path: "/skills/forms/SKILL.md" });
  expect(workLabel(skill)).toBe("Read the skill forms");
  expect(workLabel(call("read", { path: "/skills/forms/references/a.md" }, "running"))).toBe(
    "Reading references/a.md of the skill forms",
  );
  expect(workLabel(call("read_mention", { link: "[$forms](loft:skill/forms)" }))).toBe("Read the skill forms");
  expect(workLabel(call("read", { at: "nimbus", path: "/skills/forms/SKILL.md" }))).toBe("Read /skills/forms/SKILL.md");
  expect(sameKind([skill])).toBe("book");
  expect(groupSummary([skill, call("read", { path: "/skills/forms/a.md" }), call("bash", { command: "ls" })])).toBe(
    "Read 1 skill and ran 1 command",
  );
});

it("names the thread that a call is about, where it is known", () => {
  const tell = call("tell_thread", { thread: "loft:thread/x", message: "Which format?" });
  expect(workLabel(tell, "Export API")).toBe("Wrote to Export API: Which format?");
  expect(workLabel(tell)).toBe("Wrote to another thread: Which format?");
  expect(workLabel(call("tell_thread", { thread: "loft:thread/x", model: "next", continue: true }), "Export API")).toBe(
    "Continued Export API with next",
  );
  const naming = call("tell_thread", { message: "See [@Fix \\`useView\\`](loft:thread/9f) first" });
  expect(workLabel(naming)).toBe("Wrote to another thread: See @Fix `useView` first");
  expect(liveLabel({ ...tell, status: "running" }, "Export API")).toBe("Writing to Export API: Which format?");
  expect(workLabel(call("stop_thread", { thread: "loft:thread/x" }), "Export API")).toBe("Stopped Export API");
});

it("says in words what each of loft's own tools does, also those that only look", () => {
  const works = [
    call("save_attachment", { path: "/work/out/chart.png" }),
    call("save_attachment", { path: "/work/out/c.png", name: "Chart.png" }, "running"),
    call("search_threads", { words: "test  database" }),
    call("read_thread", { position: 4 }),
    call("left_call", { call: "call-1", do: "look" }),
    call("left_call", { call: "call-1", do: "stop" }, "failed"),
    call("left_call", { call: "call-1", do: "mute" }),
    call("delegate", { title: "Count the tests", task: "…" }),
    call("transcribe", { path: "/attachments/call.weba", hint: "tides", model: "Whisper" }),
  ];
  expect(works.map((work) => workLabel(work))).toEqual([
    "Showed chart.png",
    "Showing Chart.png",
    "Looked in threads for test database",
    "Read back in this thread",
    "Looked at call-1",
    "Didn't stop call-1",
    "Muted call-1",
    "Gave a subagent Count the tests",
    "Listened to call.weba with Whisper",
  ]);
  expect(workLabel(call("read_thread", { thread: "loft:thread/x", position: 4 }), "Export API")).toBe(
    "Read Export API",
  );
});

it("names what a tool does that it does not know, or that is only in threads from before", () => {
  expect(workLabel(call("later_tool", { a: 1 }))).toBe("later_tool");
  expect(workLabel(call("tell_subagent", { message: "Go on" }))).toBe("Told a subagent: Go on");
});

it("marks a command of which its item has only the beginning, wherever it is named", () => {
  const command = `cat ${"src/a.ts ".repeat(200)}`.slice(0, KEPT_TEXT);
  const work = call("bash", { command });
  const ended = {
    _tag: "Outcome",
    callId: CallId.make("c"),
    call: "call-1",
    name: "bash",
    state: "done",
    text: "",
  } as const;
  const own = work.content._tag === "Call" ? work.content.call : undefined;
  expect(outcomeLabel(ended, own)).toMatch(/^Done · Read .+ …$/);
  expect(workLabel(work)).toMatch(/^Read .+ …$/);
});

const made = (input: string) => ({ name: "bash", input });

it("names a script's command as in a row of its own, and keeps it whole for who decides about it", () => {
  const whole = made('{"command":"cd app\\ncat \\"src/a.ts\\"","at":"box"}');
  expect(scriptRowLabel(whole)).toBe("Read a.ts");
  expect(scriptCallLabel(whole)).toBe('cd app cat "src/a.ts"');
  expect(scriptRowLabel(made('{"command":"cat a.ts; cat b.ts; git pu…'))).toBe("git pu · read a.ts, b.ts …");
  expect(scriptRowLabel(made('{"command":"cat a.ts","description":"Look"}'))).toBe("Look");
  expect(scriptRowLabel({ name: "read", input: '{"path":"/a.ts"}' })).toBe("read /a.ts");
});

const saved = (args: Schema.JsonObject, status?: Work["status"]) => workLabel(call("save_credential", args, status));
it("says what was copied, and whose password was replaced", () => {
  expect(saved({ from: "loft/garage", kept_in: "bitwarden", name: "garage-admin" })).toBe("Copied loft/garage");
  expect(saved({ from: "loft/garage", replaces: "bitwarden/shop" })).toBe("Replaced the password of bitwarden/shop");
  expect(saved({ replaces: "bitwarden/shop", secret: "***" }, "failed")).toBe(
    "Didn't replace the password of bitwarden/shop",
  );
  expect(saved({ name: "hook", secret: "***" })).toBe("Added a credential: hook");
});
