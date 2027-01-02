// @module-tag database
import { ask } from "@loft/database/Store";
import * as Layer from "effect/Layer";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type * as Thread from "@loft/domain/Thread";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { describe, expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { LeftCallStore } from "../src/agent/LeftCallStore.ts";
import { LeftCallStoreLive } from "../src/agent/LeftCallStoreLive.ts";
import { editMessage } from "../src/actions/turning.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, quiet, say, start, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, linesIn, make, programEnd, reportsIn, texts, untilMade } from "./support/plain.ts";
import { childrenOf, itemsOf, keptOf, linkTo } from "./support/threads.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { turnOnClaude, CLAUDE } from "./support/kits/claude.ts";

/** In place of Anthropic. */
const api = await forFile(makeStandIn());
const plugins = [claudePlugin, kettlePlugin];

const PI = { engine: EngineId.make("pi"), model: ModelId.make("demo/echo") };
type On = typeof PI;

const rested = (id: Thread.ThreadId) =>
  waitForSome("the thread at rest")(
    Effect.gen(function* () {
      const { state } = yield* (yield* Threads).get(id);
      return state === "running" ? undefined : yield* itemsOf(id);
    }),
  );
/** Once the agent rests, and has said something after an item like this. */
const answered = (id: Thread.ThreadId, isIt: (content: Thread.ItemContent) => boolean) =>
  waitForSome("an answer after such an item")(
    Effect.gen(function* () {
      const items = yield* rested(id);
      const at = items.findLastIndex(({ content }) => isIt(content));
      return at !== -1 && items.slice(at).some(({ content }) => content._tag === "Assistant") ? items : undefined;
    }),
  );
const isOutcome = ({ _tag }: Thread.ItemContent) => _tag === "Outcome";
const outcomesIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Outcome" ? [content] : []));
const tagsOf = (items: ReadonlyArray<Thread.Item>) => items.map(({ content }) => content._tag);
/** What is live in a thread for who opens it now. */
const toolsIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const lives = (yield* ThreadEvents).after(id, null).pipe(
    Stream.filter((event) => event._tag === "Live"),
    Stream.map(({ live }) => live.tools),
    Stream.runHead,
  );
  return yield* Effect.fromOption(yield* lives);
});
/** The same of what the agent went on without. */
const liveIn = (id: Thread.ThreadId) => Effect.map(toolsIn(id), (tools) => tools.filter(({ isLeft }) => isLeft));

/** An idle thread with an environment, and files in it. */
const threadWith = Effect.fnUntraced(function* (on: On, parts: { readonly text?: string } = {}) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [env.id], zoneId },
    ...on,
    effort: null,
    message: { text: parts.text ?? "hello", attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(id);
  yield* rested(id);
  return { id, env, began: `${env.cwd}/began`, go: `${env.cwd}/go` };
});
type Made = Effect.Success<ReturnType<typeof threadWith>>;
const waiting = ({ env, began, go }: Made) =>
  call("bash", { at: env.name, command: `echo $$ >> ${began}; echo so far; ${untilMade(go)}; echo tested` });
/** A command runs, the person writes meanwhile, and the agent has answered that. */
const leftOn = Effect.fnUntraced(function* (made: Made, text = "be quick") {
  yield* start(made.id, waiting(made));
  yield* linesIn(made.began, 1);
  yield* start(made.id, text);
  const items = yield* answered(made.id, (content) => content._tag === "User" && content.text === text);
  // It writes the file before it prints.
  yield* waitForSome("what the command has printed so far")(
    Effect.map(liveIn(made.id), (tools) => tools.find(({ output }) => output.includes("so far"))),
  );
  return items;
});

const heardOf = (id: Thread.ThreadId, text: string) =>
  answered(id, (content) => content._tag === "User" && content.text === text);
/** The tools of the calls that a thread says go on. */
const leftIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* (yield* Threads).get(id)).leftCalls?.map(({ tool }) => tool);
});

// What a bench does with calls is in `bench.test.ts`. Here are engines, commands, restarts, and what a thread shows of it.
layer(
  LoftThatStops({ plugins }).pipe(Layer.tap((loft) => Effect.provideContext(onServer(turnOnClaude(api.url)), loft))),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  const onEngine = (on: typeof PI) => {
    it.effect("hears a person while a command runs, and gets what that comes to later", () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadWith(on);
          const heard = yield* leftOn(made);
          const live = yield* liveIn(made.id);
          yield* make(made.go);
          const items = yield* answered(made.id, isOutcome);
          const seen = { heard, live, items, began: yield* linesIn(made.began, 1), later: yield* liveIn(made.id) };
          expect(tagsOf(seen.heard).slice(2)).toEqual(["User", "Assistant", "ToolResult", "User", "Assistant"]);
          expect(seen.heard[4]?.content).toMatchObject({ left: "goesOn", isError: false });
          expect(texts(seen.heard)[4]).toContain("call-1");
          expect(seen.live).toMatchObject([{ name: "bash", output: "so far\n" }]);
          expect(tagsOf(seen.items).slice(7)).toEqual(["Outcome", "Assistant"]);
          expect(outcomesIn(seen.items)).toMatchObject([
            { call: "call-1", state: "done", text: "so far\ntested", exitCode: 0, answer: { start: 0, end: 13 } },
          ]);
          expect(seen.began).toBe(1);
          expect(seen.later).toEqual([]);
        }),
      ),
    );

    it.effect("goes on with it after a restart, and hears of it once", () =>
      Effect.gen(function* () {
        const made = yield* onServer(
          Effect.gen(function* () {
            const one = yield* threadWith(on);
            yield* leftOn(one);
            return one;
          }),
        );
        yield* restart({ plugins });
        const seen = yield* onServer(
          Effect.gen(function* () {
            yield* waitForSome("the command that runs on")(Effect.map(liveIn(made.id), ([one]) => one));
            yield* make(made.go);
            yield* answered(made.id, isOutcome);
            const items = yield* say(made.id, "and now");
            return { all: yield* itemsOf(made.id), items, began: yield* linesIn(made.began, 1) };
          }),
        );
        expect(outcomesIn(seen.all)).toMatchObject([{ state: "done", text: "so far\ntested" }]);
        expect(tagsOf(seen.items)).toEqual(["User", "Assistant"]);
        expect(seen.began).toBe(1);
      }),
    );

    it.effect("goes on without a call that waits for the person, who may answer it later", () =>
      onServer(
        Effect.gen(function* () {
          const { id } = yield* threadWith(on);
          const requests = yield* Requests;
          const open = Effect.map(requests.open, (all) => all.find(({ threadId }) => threadId === id));
          const asked = yield* askedFor(id, BOIL);
          yield* start(id, "wait, at five");
          const heard = yield* answered(id, (content) => content._tag === "User" && content.text === "wait, at five");
          const still = yield* waitForSome("the question that is still open")(open);
          yield* requests.answer(still.id, { _tag: "Approved" });
          const seen = { isSame: still.id === asked.id, heard, items: yield* answered(id, isOutcome) };
          expect(seen.isSame).toBe(true);
          expect(texts(seen.heard)[4]).toContain("person's answer");
          expect(outcomesIn(seen.items)).toMatchObject([{ name: "boil", state: "done" }]);
        }),
      ),
    );

    it.effect("keeps what a command had printed until the person stopped its agent", () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadWith(on);
          yield* start(made.id, waiting(made));
          yield* waitForSome("what the command has printed so far")(
            Effect.map(toolsIn(made.id), (tools) => tools.find(({ output }) => output.includes("so far"))),
          );
          yield* (yield* AgentRunner).stop(made.id);
          const items = yield* rested(made.id);
          const results = items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []));
          expect(results).toMatchObject([{ stopped: true, text: expect.stringContaining("so far") }]);
        }),
      ),
    );

    it.effect("ends it when the person stops the agent, and says so with their next message", () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadWith(on);
          yield* leftOn(made);
          const before = (yield* itemsOf(made.id)).length;
          yield* (yield* AgentRunner).stop(made.id);
          const isOver = yield* programEnd(made.began);
          const after = (yield* rested(made.id)).length;
          yield* start(made.id, "again");
          const items = yield* answered(made.id, isOutcome);
          const seen = { isOver, isQuiet: after === before, items };
          expect([seen.isOver, seen.isQuiet]).toEqual([true, true]);
          expect(outcomesIn(seen.items)).toMatchObject([{ state: "stopped", text: "so far" }]);
        }),
      ),
    );
  };
  describe("on pi", () => {
    onEngine(PI);
  });
  describe.skipIf(!hasProgram)("on claude", { tags: ["slow"] }, () => {
    onEngine(CLAUDE);
  });

  it.effect("runs a script on beside the agent, with what it calls", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        const inner = { at: made.env.name, command: `echo $$ >> ${made.began}; ${untilMade(made.go)}; echo tested` };
        const code = `const one = await tools.bash(${JSON.stringify(inner)}); await tools.bash({ at: ${JSON.stringify(made.env.name)}, command: "echo more >> ${made.began}" }); return one.output.trim() + "!";`;
        yield* start(made.id, call("codemode", { code }));
        yield* linesIn(made.began, 1);
        yield* start(made.id, "be quick");
        yield* answered(made.id, (content) => content._tag === "User" && content.text === "be quick");
        const live = yield* liveIn(made.id);
        yield* make(made.go);
        const items = yield* answered(made.id, isOutcome);
        const seen = { live, items, lines: yield* linesIn(made.began, 2) };
        expect(seen.live).toMatchObject([{ name: "codemode", calls: [{ name: "bash", state: "running" }] }]);
        expect(seen.lines).toBe(2);
        expect(outcomesIn(seen.items)).toMatchObject([
          { state: "done", text: "tested!", calls: [{ state: "done" }, { state: "done" }] },
        ]);
      }),
    ),
  );

  it.effect("says of a thread which calls its agent went on without, for as long as each goes on", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        const other = { ...made, began: `${made.env.cwd}/other`, go: `${made.env.cwd}/other-go` };
        yield* start(made.id, waiting(made));
        yield* linesIn(made.began, 1);
        const awaited = yield* leftIn(made.id);
        yield* start(made.id, "be quick");
        yield* heardOf(made.id, "be quick");
        const one = yield* leftIn(made.id);
        yield* leftOn(other, "you too");
        const two = yield* leftIn(made.id);
        const listed = (yield* ask((yield* ThreadStore).list)).find(({ id }) => id === made.id);
        yield* make(made.go);
        yield* answered(made.id, isOutcome);
        const { leftCalls: [rest] = [] } = yield* (yield* Threads).get(made.id);
        yield* (yield* AgentRunner).endCall(made.id, rest?.callId ?? CallId.make(""));
        const seen = { awaited, one, two, listed, rest, after: yield* leftIn(made.id) };
        // The agent still waits for what it answers.
        expect(seen.awaited).toBeUndefined();
        expect(seen.one).toEqual(["bash"]);
        expect(seen.two).toEqual(["bash", "bash"]);
        expect(seen.listed?.leftCalls).toHaveLength(2);
        expect(seen.rest).toEqual(seen.listed?.leftCalls?.[1]);
        expect(seen.after).toBeUndefined();
      }),
    ),
  );

  it.effect("says so after a restart too, but not of what ended with the server", () =>
    Effect.gen(function* () {
      const made = yield* onServer(
        Effect.gen(function* () {
          const inEnvironment = yield* threadWith(PI);
          yield* leftOn(inEnvironment);
          const threads = yield* Threads;
          const { id } = yield* threads.start("user", {
            place: { parentId: null, environmentIds: [] },
            ...PI,
            effort: null,
            message: { text: call("bash", { command: "sleep 600", timeout: 600 }), attachmentIds: [] },
          });
          yield* (yield* AgentRunner).wake(id);
          const sql = yield* SqlClient.SqlClient;
          yield* waitForSome("the command in the workspace")(
            Effect.map(sql`SELECT 1 FROM workspace_commands WHERE thread_id::text = ${id}`, ([begun]) => begun),
          );
          yield* start(id, "be quick");
          yield* heardOf(id, "be quick");
          return { inEnvironment, inWorkspace: id, left: yield* leftIn(id) };
        }),
      );
      yield* restart({ plugins });
      const seen = yield* onServer(
        Effect.gen(function* () {
          const items = yield* answered(made.inWorkspace, isOutcome);
          const lost = yield* leftIn(made.inWorkspace);
          const goesOn = yield* leftIn(made.inEnvironment.id);
          yield* make(made.inEnvironment.go);
          yield* answered(made.inEnvironment.id, isOutcome);
          return { items, lost, goesOn, after: yield* leftIn(made.inEnvironment.id) };
        }),
      );
      expect(made.left).toEqual(["bash"]);
      expect(outcomesIn(seen.items)).toMatchObject([{ state: "failed" }]);
      expect(seen.lost).toBeUndefined();
      expect(seen.goesOn).toEqual(["bash"]);
      expect(seen.after).toBeUndefined();
    }),
  );

  it.effect("tells a fork that the call goes on in the first thread, which alone hears of it", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        yield* leftOn(made);
        const { id: forked } = yield* (yield* Threads).fork(made.id);
        yield* start(forked, "what now");
        const inFork = yield* answered(forked, isOutcome);
        yield* make(made.go);
        const first = yield* answered(made.id, isOutcome);
        const { id: late } = yield* (yield* Threads).fork(
          made.id,
          first.find(({ content }) => content._tag === "Outcome")?.position ?? 0,
        );
        yield* say(late, "and here");
        const seen = { inFork, first, fork: yield* itemsOf(forked), late: yield* itemsOf(late) };
        expect(outcomesIn(seen.inFork)).toMatchObject([{ state: "elsewhere" }]);
        expect(outcomesIn(seen.first)).toMatchObject([{ state: "done" }]);
        expect(outcomesIn(seen.fork)).toHaveLength(1);
        // This one shows what it came to already.
        expect(outcomesIn(seen.late)).toMatchObject([{ state: "done" }]);
      }),
    ),
  );

  it.effect("goes on with a call that an edited message is after, and ends one that it is before", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        const items = yield* leftOn(made);
        const [, , steers] = items.filter(({ content }) => content._tag === "User");
        yield* editMessage(made.id, {
          position: steers?.position ?? 0,
          message: { text: "take your time", attachmentIds: [] },
        });
        yield* rested(made.id);
        yield* make(made.go);
        const edited = yield* answered(made.id, isOutcome);

        const other = yield* threadWith(PI);
        const before = yield* leftOn(other);
        yield* editMessage(other.id, {
          position: before.filter(({ content }) => content._tag === "User")[1]?.position ?? 0,
          message: { text: "do not test", attachmentIds: [] },
        });
        const isOver = yield* programEnd(other.began);
        yield* say(other.id, "and now");
        const seen = { edited, isOver, without: yield* itemsOf(other.id) };
        expect(texts(seen.edited)).toContain("take your time");
        expect(outcomesIn(seen.edited)).toMatchObject([{ state: "done", text: "so far\ntested" }]);
        expect(seen.isOver).toBe(true);
        expect(outcomesIn(seen.without)).toEqual([]);
      }),
    ),
  );

  it.effect.skipIf(!hasProgram)("sends what it comes to to the engine that goes on by then", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        yield* leftOn(made);
        yield* (yield* Threads).update(made.id, CLAUDE);
        yield* say(made.id, "you now");
        const live = yield* liveIn(made.id);
        yield* make(made.go);
        yield* answered(made.id, isOutcome);
        const known = texts(yield* say(made.id, "?")).at(-1) ?? "";
        const seen = { live: live.length, known, began: yield* linesIn(made.began, 1) };
        expect(seen.live).toBe(1);
        expect(seen.known).toMatch(/you now.*<outcome-.*so far\ntested/s);
        expect(seen.began).toBe(1);
      }),
    ),
  );

  it.effect("lets a subagent finish with its server still running, but not its build or a script", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        yield* Effect.addFinalizer(() => Effect.orDie(make(made.go)));
        const command = { at: made.env.name, command: untilMade(made.go) };
        const background = { ...command, background: true, silent: true };
        const answer = { state: "done", answer: "Try the preview" };
        const task = [
          call("bash", {
            ...background,
            description: "Preview",
            command: `echo ready > ${made.began}; ${command.command}; echo served`,
          }),
          call("bash", { ...background, description: "Build" }),
          call("codemode", { background: true, code: `// Check\nreturn await tools.bash(${JSON.stringify(command)})` }),
          call("status", { ...answer, keep_running: ["call-1", "call-3"] }),
        ].join("\nthen ");
        yield* say(made.id, call("delegate", { title: "Preview", task }));
        const [child] = yield* childrenOf(made.id);
        const { id } = yield* Effect.fromNullishOr(child);
        yield* rested(id);
        const refused = (yield* keptOf(id)).find(
          ({ content }) => content._tag === "ToolResult" && content.isError,
        )?.content;
        expect(refused).toMatchObject({ name: "status", isError: true, text: expect.stringContaining("Build") });
        expect(refused).toMatchObject({ text: expect.stringContaining("Check") });
        expect(refused).toMatchObject({ text: expect.stringContaining("keep_running") });
        expect(refused).toMatchObject({ text: expect.stringContaining("call-2") });
        expect(refused).toMatchObject({ text: expect.not.stringContaining("call-3") });
        expect(refused).toMatchObject({ text: expect.not.stringContaining("Preview") });
        yield* linesIn(made.began, 1);

        yield* say(
          id,
          [
            call("left_call", { call: "call-2", do: "stop" }),
            call("left_call", { call: "call-3", do: "stop" }),
            call("status", { ...answer, keep_running: ["call-1"] }),
          ].join("\nthen "),
        );
        expect(reportsIn(yield* quiet(made.id, 1))).toMatchObject([{ state: "done", text: answer.answer }]);
        yield* make(made.go);
        expect(outcomesIn(yield* answered(id, isOutcome))).toMatchObject([{ state: "done", text: "served" }]);
      }),
    ),
  );

  it.effect("lets a subagent finish after writing to its parent and keeps its server until the parent is settled", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        yield* Effect.addFinalizer(() => Effect.orDie(make(made.go)));
        // Keep the parent busy so it cannot answer the message before finish.
        yield* say(made.id, call("bash", { at: made.env.name, command: untilMade(made.go), background: true }));

        const task = [
          call("bash", {
            at: made.env.name,
            command: `echo ready > ${made.began}; ${untilMade(made.go)}`,
            background: true,
          }),
          call("tell_thread", { thread: linkTo(made.id), message: "Here is the preview" }),
          call("status", { state: "done", answer: "Preview ready", keep_running: ["call-1"] }),
        ].join("\nthen ");
        yield* say(made.id, call("delegate", { title: "Preview", task }));
        const threads = yield* Threads;
        const { id } = yield* Effect.fromNullishOr((yield* childrenOf(made.id))[0]);

        yield* linesIn(made.began, 1);
        yield* rested(id);
        const results = (yield* keptOf(id)).flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []));
        expect(results.find(({ name }) => name === "tell_thread")).toMatchObject({ isError: false });
        expect(results.find(({ name }) => name === "status")).toMatchObject({ isError: false });
        expect(reportsIn(yield* quiet(made.id, 1))).toMatchObject([{ state: "done", text: "Preview ready" }]);
        expect(yield* liveIn(id)).toHaveLength(1);

        yield* threads.update(made.id, { settled: true });
        yield* liveIn(id).pipe(waitUntil("the kept command to end", (all) => all.length === 0));
        expect((yield* threads.get(made.id)).closedAt).not.toBeNull();
      }),
    ),
  );

  it.effect("has a subagent hear what its parent tells it while a command runs", () =>
    onServer(
      Effect.gen(function* () {
        const made = yield* threadWith(PI);
        yield* start(made.id, call("delegate", { title: "Part", task: waiting(made) }));
        const child = yield* waitForSome("the subagent")(Effect.map(childrenOf(made.id), ([one]) => one));
        yield* linesIn(made.began, 1);
        yield* rested(made.id);
        yield* say(made.id, call("tell_thread", { thread: child.id, message: "be quick" }));
        const heard = yield* answered(child.id, (content) => content._tag === "User" && content.text === "be quick");
        yield* make(made.go);
        const refused = (yield* keptOf(child.id)).flatMap(({ content }) =>
          content._tag === "ToolResult" && content.isError ? [content.name] : [],
        );
        const seen = { heard, items: yield* answered(child.id, isOutcome) };
        // It cannot finish before that has ended.
        expect(
          seen.heard.flatMap(({ content }) =>
            content._tag === "ToolResult" ? [[content.name, content.left ?? content.isError]] : [],
          ),
        ).toEqual([["bash", "goesOn"]]);
        expect(refused).toEqual(["status"]);
        expect(outcomesIn(seen.items)).toMatchObject([{ state: "done", text: "so far\ntested" }]);
      }),
    ),
  );

  it.effect(
    "sends what a call came to once if somebody writes before the agent has taken it, and again if it was lost",
    () =>
      onServer(
        Effect.gen(function* () {
          const made = yield* threadWith(PI);
          const { id } = made;
          const store = yield* LeftCallStore;
          const threads = yield* Threads;
          const items = yield* say(id, call("bash", { at: made.env.name, command: "echo tested" }));
          const callId = items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content.callId] : []))[0];
          const left = { threadId: id, callId: callId ?? CallId.make("none") };
          const outcome = { callId: left.callId, call: "call-1", name: "bash", state: "done", text: "tested" } as const;
          yield* store.add({ ...left, tool: "bash", input: {} });
          yield* store.end({ ...left, outcome: { _tag: "Outcome", ...outcome }, endedBy: null });
          yield* threads.enqueue(id, { source: "call", outcome, key: `outcome:${left.callId}` });
          const inbox = yield* ThreadInbox;
          const handOver = Effect.flatMap(pending(inbox, id), (all) =>
            Effect.forEach(all, (one) => ask(inbox.setDelivered(one.id))),
          );
          const waitingNow = Effect.map(pending(inbox, id), (all) => all.map(({ message }) => message._tag));
          yield* handOver;
          yield* threads.enqueue(id, { source: "user", text: "be quick" });
          const onItsWay = yield* waitingNow;
          yield* handOver;
          yield* threads.rest(id, "idle");
          yield* threads.enqueue(id, { source: "user", text: "and now" });
          expect(onItsWay).toEqual(["User"]);
          expect(yield* waitingNow).toEqual(["User", "Outcome"]);
        }).pipe(Effect.provide(LeftCallStoreLive)),
      ),
  );

  it.effect("says what a call came to for as long as its agent has not heard of it", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* threadWith(PI);
        const store = yield* LeftCallStore;
        const threads = yield* Threads;
        const callId = CallId.make("old");
        const outcome = { callId, call: "call-1", name: "slow", state: "done", text: "done" } as const;
        yield* store.add({ threadId: id, callId, tool: "slow", input: {} });
        yield* threads.enqueue(id, { source: "call", outcome, key: `outcome:${callId}` });
        const { endedCalls: before } = yield* threads.get(id);
        yield* store.end({ threadId: id, callId, outcome: { _tag: "Outcome", ...outcome }, endedBy: null });
        const { leftCalls, endedCalls } = yield* threads.get(id);
        expect([before, leftCalls, endedCalls]).toEqual([undefined, undefined, [{ callId, state: "done" }]]);
      }).pipe(Effect.provide(LeftCallStoreLive)),
    ),
  );
});
