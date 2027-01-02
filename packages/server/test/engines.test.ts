// @module-tag database
import * as Layer from "effect/Layer";
import { ModelId } from "@loft/domain/Model";
import { EngineFailed } from "@loft/engine/Engine";
import type { OpenOptions } from "@loft/engine/Engine";
import { stays, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { EngineId } from "@loft/domain/Engine";
import type * as Thread from "@loft/domain/Thread";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { SimpleOptions } from "@loft/engine/testing/SimpleEngine";
import type { SimpleStore } from "@loft/engine/testing/simpleTranscript";
import { PluginId } from "@loft/domain/Plugin";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { oversizedRowError } from "@loft/database/testing/DatabaseTest";
import { afterEach, describe, expect, layer } from "@effect/vitest";
import { databaseNow, now } from "@loft/database/time";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { makeLeftStops } from "../src/agent/leftStops.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Projects } from "../src/projects/Projects.ts";
import { History } from "../src/history/History.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Search } from "../src/search/Search.ts";
import { Threads } from "../src/threads/Threads.ts";
import { equipByHand } from "../src/actions/equipByHand.ts";
import { askedFor, environment, quiet, say, start } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { databaseMissed, loseDatabase } from "./support/loft/losable.ts";
import { call, reportsIn } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { itemsOf, keptOf } from "./support/threads.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { turnOnClaude, CLAUDE } from "./support/kits/claude.ts";

/** One whose records come late, and one that can take results of calls of a process that is gone. */
const stores = { simple: new Map(), keeping: new Map() } satisfies Record<string, SimpleStore>;
const pluginOf = (id: keyof typeof stores, options: Pick<SimpleOptions, "keeps" | "wordTime">) =>
  ServerPlugin.make({
    id,
    name: id,
    description: "An engine for tests.",
    layer: Engines.addMade(Effect.succeed(makeSimpleEngine({ id, store: stores[id], ...options }))),
  });
let stopping: Deferred.Deferred<void> | undefined;
/** So many times its sessions are not opened. */
let failures = 0;
let failureCause: Error = new Error("not now");
const steady = makeSimpleEngine({ id: "shaky", store: new Map() });
const shaky = ServerPlugin.make({
  id: "shaky",
  name: "shaky",
  description: "An engine for tests.",
  layer: Engines.addMade(
    Effect.succeed({
      ...steady,
      open: (options: OpenOptions) =>
        Effect.suspend(() => {
          if (failures === 0) {
            return Effect.map(steady.open(options), (session) => {
              if (stopping === undefined) {
                return session;
              }
              return { ...session, stop: Effect.andThen(Deferred.succeed(stopping, undefined), Effect.never) };
            });
          }
          failures -= 1;
          return Effect.fail(new EngineFailed({ operation: "open", cause: failureCause }));
        }),
    }),
  ),
});
/** In place of Anthropic. */
const api = await forFile(makeStandIn());
const plugins = [
  pluginOf("simple", { keeps: "late" }),
  pluginOf("keeping", { keeps: "at once" }),
  shaky,
  claudePlugin,
  kettlePlugin,
];

afterEach(() => {
  loseDatabase(false);
  stopping = undefined;
  failures = 0;
  failureCause = new Error("not now");
});

const PI = { engine: EngineId.make("pi"), model: ModelId.make("demo/echo") };
const SIMPLE = { engine: EngineId.make("simple"), model: ModelId.make("simple/echo") };
const SHAKY = { engine: EngineId.make("shaky"), model: ModelId.make("simple/echo") };
const KEEPING = { engine: EngineId.make("keeping"), model: ModelId.make("simple/echo") };

/** An idle thread on an engine that has answered `hello`. */
const threadOn = Effect.fnUntraced(function* (on: typeof PI) {
  const created = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    ...on,
    effort: null,
    message: { text: "hello", attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* rested(created.id);
  return created.id;
});
const rested = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* Threads;
    return yield* threads.get(id).pipe(waitUntil(`thread ${id} at rest`, ({ state }) => state !== "running"));
  });
const turnsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const history = yield* History;
  return (yield* history.turns(yield* history.branch(id), { size: { turns: 9, items: 99 } })).turns;
});
const tagsOf = (items: ReadonlyArray<Thread.Item>) => items.map(({ content }) => content._tag);
/** What the agent says it knows. */
const knownIn = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    yield* say(id, "?");
    yield* rested(id);
    const last = (yield* itemsOf(id)).at(-1)?.content;
    return last?._tag === "Assistant" ? last.text : "";
  });
const asked = (id: Thread.ThreadId) =>
  Effect.flatMap(Requests, ({ open }) => Effect.map(open, (all) => all.find(({ threadId }) => threadId === id)));

// Whole runs of agents: a message, an engine, what is written down, and a server or a database that goes meanwhile. What becomes
// of a turn that was cut off is in `recovery.test.ts`, and with which session a thread goes on in `sessionPlanning.test.ts`.
layer(
  LoftThatStops({ plugins }).pipe(Layer.tap((loft) => Effect.provideContext(onServer(turnOnClaude(api.url)), loft))),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  /** What Loft does about a call that was cut off is up to what the engine can do with it. */
  const onRestart = (on: typeof PI) => {
    it.effect("goes on after a restart in the middle of a call, which asks only once", () =>
      Effect.gen(function* () {
        const { id, request } = yield* onServer(
          Effect.gen(function* () {
            const threadId = yield* threadOn(on);
            return { id: threadId, request: yield* askedFor(threadId, BOIL) };
          }),
        );
        yield* restart({ plugins });
        const { again, items, turns, state } = yield* onServer(
          Effect.gen(function* () {
            const same = yield* waitForSome("the same question after the restart")(asked(id));
            yield* (yield* Requests).answer(same.id, { _tag: "Approved" });
            const { state: after } = yield* rested(id);
            return {
              again: same,
              items: yield* itemsOf(id),
              turns: yield* turnsOf(id),
              state: after,
            };
          }),
        );
        expect(again.id).toBe(request.id);
        expect(state).toBe("idle");
        const isAsked = on === SIMPLE;
        expect(tagsOf(items).slice(2)).toEqual([
          "User",
          "Assistant",
          "ToolResult",
          ...(isAsked ? ["Restart"] : []),
          "Assistant",
        ]);
        expect(items[4]?.content).toMatchObject({ name: "boil", isError: false });
        expect(turns.map((turn) => turn.state)).toEqual(["done", "done"]);
        // One that had lost the call with its record of it is told what that came to.
        const restarts = items.flatMap(({ content }) => (content._tag === "Restart" ? [content] : []));
        expect(restarts).toMatchObject(isAsked ? [{ calls: [{ name: "boil", isError: false }], said: [] }] : []);
      }),
    );
  };
  const onEngine = (on: typeof PI) => {
    onRestart(on);

    it.effect("takes messages that come while it works, each once and in their order", () =>
      onServer(
        Effect.gen(function* () {
          const id = yield* threadOn(on);
          for (const text of ["one", "two", "three"]) {
            yield* start(id, text);
          }
          yield* waitForSome("all four messages in the thread")(
            Effect.map(itemsOf(id), (all) =>
              all.filter(({ content }) => content._tag === "User").length === 4 ? 1 : undefined,
            ),
          );
          yield* rested(id);
          yield* (yield* AgentRunner).wake(id);
          yield* rested(id);
          const items = yield* itemsOf(id);
          const said = items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : []));
          expect(said).toEqual(["hello", "one", "two", "three"]);
          const last = items.at(-1)?.content;
          expect(last?._tag === "Assistant" ? last.text : "").toContain("three");
        }),
      ),
    );

    it.effect("outlasts a database that is away as it works", () =>
      onServer(
        Effect.gen(function* () {
          const id = yield* threadOn(on);
          yield* start(id, call("bash", { command: "sleep 1; echo printed" }));
          yield* waitForSome("the message that came while it worked")(
            // More than its call, if the command was quicker than this look.
            Effect.map(itemsOf(id), (all) => (all.length >= 4 ? 1 : undefined)),
          );
          const missed = yield* Effect.forkChild(databaseMissed, { startImmediately: true });
          loseDatabase(true);
          yield* Fiber.join(missed);
          // Longer than the command, so that its end finds none either. Nothing can say so: its files are in the database.
          // oxlint-disable-next-line loft/tests-wait -- longer than the command
          yield* Effect.sleep("2 seconds");
          loseDatabase(false);
          yield* waitForSome("what it said once the database was back")(
            Effect.map(itemsOf(id), (all) => (all.length > 5 ? 1 : undefined)),
          );
          const after = yield* rested(id);
          const state = after.state;
          const items = yield* itemsOf(id);
          expect(state).toBe("idle");
          expect(tagsOf(items).slice(2)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
        }),
      ),
    );

    it.effect("keeps at its call as another message finds no database", () =>
      onServer(
        Effect.gen(function* () {
          const id = yield* threadOn(on);
          yield* askedFor(id, BOIL);
          const missed = yield* Effect.forkChild(databaseMissed, { startImmediately: true });
          loseDatabase(true);
          yield* (yield* AgentRunner).wake(id);
          yield* Fiber.join(missed);
          // For as long as a session takes to close, if it did.
          // oxlint-disable-next-line loft/tests-wait -- nothing says that a session goes on
          yield* Effect.sleep("2 seconds");
          loseDatabase(false);
          const request = yield* waitForSome("the agent to ask still")(asked(id));
          yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
          const { state } = yield* rested(id);
          const items = yield* itemsOf(id);
          expect(state).toBe("idle");
          expect(tagsOf(items).slice(2)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
        }),
      ),
    );

    it.effect("comes to rest after the database was away as another message came", () =>
      onServer(
        Effect.gen(function* () {
          const id = yield* threadOn(on);
          yield* askedFor(id, BOIL);
          yield* (yield* Threads).enqueue(id, { source: "user", text: "and more" });
          // Who brings the second message finds no database, while the first run only waits for its answer.
          const missed = yield* Effect.forkChild(databaseMissed, { startImmediately: true });
          loseDatabase(true);
          yield* (yield* AgentRunner).wake(id);
          yield* Fiber.join(missed);
          loseDatabase(false);
          const request = yield* waitForSome("the agent to ask still")(asked(id));
          yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
          const after = yield* rested(id);
          const state = after.state;
          const items = yield* itemsOf(id);
          expect(state).toBe("idle");
          expect(items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : []))).toEqual([
            "hello",
            BOIL,
            "and more",
          ]);
          expect(tagsOf(items).filter((tag) => tag === "ToolResult")).toHaveLength(1);
          expect(items.at(-1)?.content).toMatchObject({ _tag: "Assistant", toolCalls: [] });
        }),
      ),
    );

    it.effect("answers again after another server had the thread in the middle of a turn", () =>
      onServer(
        Effect.gen(function* () {
          const id = yield* threadOn(on);
          const request = yield* askedFor(id, BOIL);
          yield* runOutside(
            Effect.flatMap(
              SqlClient.SqlClient,
              (sql) => sql`
                UPDATE thread_leases SET holder = gen_random_uuid(), epoch = epoch + 1, expires_at = ${databaseNow} - interval '1 second'
                WHERE thread_id = ${id}
              `,
            ),
          );
          yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
          // Whoever has it now would go on with it. Here that ends, once it hears of it, and it tells nobody.
          // oxlint-disable-next-line loft/tests-wait -- a run that lost its thread tells nobody
          yield* Effect.sleep("500 millis");
          yield* start(id, "still there?");
          yield* rested(id);
          const items = yield* itemsOf(id);
          const known = yield* knownIn(id);
          // An engine may answer it together with what became of the turn that was cut off, and then in words about that.
          const said = items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : []));
          expect(said).toEqual(["hello", BOIL, "still there?"]);
          expect(items.at(-1)?.content).toMatchObject({ _tag: "Assistant", toolCalls: [], error: null });
          expect(known.split("still there?")).toHaveLength(2);
        }),
      ),
    );

    it.effect("forks a thread in a session of its own that knows what is shown, and nothing that came later", () =>
      onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const id = yield* threadOn(on);
          yield* say(id, "apples");
          yield* rested(id);
          const at = (yield* itemsOf(id)).at(-1)?.position ?? 0;
          yield* say(id, "cherries");
          yield* rested(id);
          const forked = yield* threads.fork(id, at);
          const shown = yield* itemsOf(forked.id);
          const inFork = yield* knownIn(forked.id);
          yield* say(forked.id, "plums");
          yield* rested(forked.id);
          const missing = yield* Effect.flip(threads.fork(id, 1_000_000));
          const seen = {
            shown: tagsOf(shown),
            inFork,
            inFirst: yield* knownIn(id),
            tags: tagsOf(yield* itemsOf(forked.id)),
            beside: forked.projectId === (yield* threads.get(id)).projectId,
            missing: missing._tag,
          };
          expect(seen).toMatchObject({ beside: true, missing: "NotFound" });
          expect(seen.shown).toEqual(["User", "Assistant", "User", "Assistant"]);
          expect(seen.inFork).toMatch(/hello.*apples/s);
          expect(seen.inFork).not.toContain("cherries");
          expect(seen.inFirst).toContain("cherries");
          expect(seen.inFirst).not.toContain("plums");
          // Its engine could take it up, so nobody has to be told.
          expect(seen.tags).not.toContain("Handover");
        }),
      ),
    );

    it.effect("goes on from an edited message in a new branch, and keeps the old one", () =>
      onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const search = yield* Search;
          const id = yield* threadOn(on);
          const word = `${on.engine}lemons`;
          yield* say(id, word);
          yield* rested(id);
          yield* say(id, "cherries");
          yield* rested(id);
          const before = yield* itemsOf(id);
          const position =
            before.find(({ content }) => content._tag === "User" && content.text === word)?.position ?? 0;
          const message = { text: "limes", attachmentIds: [] };
          yield* threads.edit(id, { position, message });
          yield* (yield* AgentRunner).wake(id);
          yield* waitForSome("the answer to the second message")(
            Effect.map(itemsOf(id), (all) => (all.length === 4 ? 1 : undefined)),
          );
          yield* rested(id);
          const answer = before.find(({ content }) => content._tag === "Assistant")?.position ?? 0;
          const found = (words: string) =>
            Effect.map(
              search.find({ words, who: "person" }),
              ({ threads: all }) => all.filter((one) => one.threadId === id).length,
            );
          const seen = {
            texts: (yield* itemsOf(id)).flatMap(({ content }) => (content._tag === "User" ? [content.text] : [])),
            known: yield* knownIn(id),
            notMine: (yield* Effect.flip(threads.edit(id, { position: answer, message })))._tag,
            // What is not shown is not found either.
            found: [yield* found(word), yield* found("limes")],
          };
          expect(seen.texts).toEqual(["hello", "limes"]);
          expect(seen.known).toMatch(/hello.*limes/s);
          expect(seen.known).not.toMatch(/lemons|cherries/);
          expect(seen.notMine).toBe("NotFound");
          expect(seen.found).toEqual([0, 1]);
        }),
      ),
    );
  };
  describe("on pi", () => {
    onEngine(PI);
  });
  // Pi goes on by itself. One of these is asked to, and one takes the results of a process that is gone. All else is the same.
  describe.each([SIMPLE, KEEPING])("on $engine", (on) => {
    onRestart(on);
  });
  describe.skipIf(!hasProgram)("on claude", { tags: ["slow"] }, () => {
    onEngine(CLAUDE);
  });

  it.effect(
    "keeps a message that the agent has not read as it was stopped, and has it read that with the next run",
    () =>
      onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const runner = yield* AgentRunner;
          // It says half of its answer, and no more until it is stopped.
          const goesOn = yield* api.halt;
          const first = "The tide comes in";
          const { id } = yield* threads.start("user", {
            place: { parentId: null, environmentIds: [] },
            engine: PI.engine,
            model: CLAUDE.model,
            effort: null,
            // Else a model would be asked for one, and maybe say that half.
            title: "The pier",
            message: { text: first, attachmentIds: [] },
          });
          yield* runner.wake(id);
          const heard = (text: string) =>
            Effect.map(itemsOf(id), (all) =>
              all.some(({ content }) => content._tag === "User" && content.text === text),
            );
          yield* heard(first).pipe(waitUntil("the agent to answer", (is) => is));
          yield* start(id, "mind the crane");
          yield* pending(yield* ThreadInbox, id).pipe(
            waitUntil("the engine to have the message", (all) => all.length === 0),
          );
          yield* runner.stop(id);
          yield* goesOn;
          yield* rested(id);
          const seen = {
            isRead: yield* heard("mind the crane"),
            waits: (yield* pending(yield* ThreadInbox, id)).map(({ message }) =>
              message._tag === "User" ? message.text : "",
            ),
            held: (yield* threads.get(id)).held,
          };
          yield* runner.goOn(id);
          yield* heard("mind the crane").pipe(waitUntil("the agent to read it", (is) => is));
          yield* rested(id);
          const last = (yield* itemsOf(id)).at(-1)?.content;
          expect(seen).toEqual({ isRead: false, waits: ["mind the crane"], held: 1 });
          expect(last?._tag === "Assistant" ? last.text : "").toContain("mind the crane");
        }),
      ),
  );

  it.effect("finds what is said once, in the thread where it was said, and in a fork once that is all there is", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const search = yield* Search;
        const id = yield* threadOn(PI);
        yield* say(id, "the kumquat is ripe");
        yield* rested(id);
        const at = (yield* itemsOf(id)).at(-1)?.position ?? 0;
        const forked = yield* threads.fork(id, at);
        yield* say(forked.id, "eat the kumquat");
        yield* rested(forked.id);
        const find = Effect.map(search.find({ words: "kumquat", who: "person" }), ({ threads: all }) =>
          all
            .map(({ threadId, hits }) => `${threadId === id ? "first" : "fork"} ${hits.length}`)
            .toSorted((one, other) => one.localeCompare(other)),
        );
        const own = yield* search.find(
          { words: "kumquat ripe", who: "person" },
          {
            threadId: forked.id,
            projectId: forked.projectId,
            zoneId: (yield* (yield* Projects).get(forked.projectId)).zoneId,
          },
        );
        const both = yield* find;
        const inFork = yield* search.inThread(forked.id, "kumquat");
        const first = (yield* itemsOf(id)).find(({ content }) => content._tag === "User" && content.text === "hello");
        yield* threads.edit(id, { position: first?.position ?? 0, message: { text: "hi", attachmentIds: [] } });
        const seen = {
          both,
          own: own.threads.map(({ threadId }) => threadId === forked.id),
          inFork: inFork.length,
          after: yield* find,
        };
        expect(seen).toEqual({
          both: ["first 1", "fork 1"],
          // An agent finds it in its own conversation, if that shows it.
          own: [true],
          // Two that were said, and the answers to them.
          inFork: 4,
          after: ["fork 2"],
        });
      }),
    ),
  );

  it.effect("says that the engine is turned off, keeps the message, and goes on once it is back", () =>
    onServer(
      Effect.gen(function* () {
        const { turn } = yield* Plugins;
        const id = yield* threadOn(SIMPLE);
        yield* turn(PluginId.make("simple"), false);
        yield* start(id, "are you there?");
        const { state } = yield* waitForSome("the thread to fail without its engine")(
          Effect.map((yield* Threads).get(id), (thread) => (thread.state === "failed" ? thread : undefined)),
        ).pipe(Effect.map((thread) => ({ state: thread.state })));
        yield* (yield* AgentRunner).wake(id);
        const off = yield* Effect.map(itemsOf(id), tagsOf).pipe(stays(({ length }) => length === 3));
        yield* turn(PluginId.make("simple"), true);
        yield* waitForSome("the answer once the engine is back")(
          Effect.map(itemsOf(id), (all) => (all.length === 5 ? 1 : undefined)),
        );
        const after = yield* rested(id);
        const seen = { state, off, back: after.state, items: tagsOf(yield* itemsOf(id)) };
        expect(seen).toEqual({
          state: "failed",
          // Once, though it was tried again.
          off: ["User", "Assistant", "Failure"],
          back: "idle",
          items: ["User", "Assistant", "Failure", "User", "Assistant"],
        });
      }),
    ),
  );

  it.effect("opens a session again for instructions that it can only take that way", () =>
    onServer(
      Effect.gen(function* () {
        const catalog = yield* Catalog;
        const before = yield* catalog.settings;
        const id = yield* threadOn(SIMPLE);
        yield* saveSettings({ ...before, repositories: ["https://github.com/acme/fruit.git"] });
        yield* say(id, "apples");
        yield* rested(id);
        const known = yield* knownIn(id);
        yield* saveSettings(before);
        const items = { known, tags: tagsOf(yield* itemsOf(id)) };
        expect(items.known).toMatch(/hello.*apples/s);
        expect(items.tags).toEqual(["User", "Assistant", "User", "Assistant", "User", "Assistant"]);
      }),
    ),
  );

  it.effect("notes in the conversation which machines a person attached and took away", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* (yield* Catalog).usualZone).id);
        const id = yield* threadOn(PI);
        const { projectId } = yield* (yield* Threads).get(id);
        yield* equipByHand(projectId, { attach: [env.id] });
        yield* equipByHand(projectId, { attach: [env.id] });
        yield* equipByHand(projectId, { detach: [env.id] });
        const notes = (yield* itemsOf(id))
          .slice(2)
          .map(({ content }) =>
            content._tag === "Environment" ? `${content.attached} ${content.name === env.name}` : content._tag,
          );
        expect(notes).toEqual(["true true", "false true"]);
      }),
    ),
  );

  it.effect("does not edit while the agent works", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const id = yield* threadOn(PI);
        yield* start(id, "$ sleep 5");
        yield* waitForSome("the answer to the second message")(
          Effect.map(itemsOf(id), (all) => (all.length === 4 ? 1 : undefined)),
        );
        const message = { text: "x", attachmentIds: [] };
        const error = yield* Effect.flip(
          threads.edit(id, { position: (yield* itemsOf(id))[0]?.position ?? 0, message }),
        );
        yield* (yield* AgentRunner).stop(id);
        yield* quiet(id, 0);
        expect(error).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
      }),
    ),
  );

  it.effect.each(["before", "after"])("returns the answer of a subagent that failed %s taking its task", (when) =>
    onServer(
      Effect.gen(function* () {
        const parentId = yield* threadOn(PI);
        if (when === "before") {
          failures = 4;
          failureCause = yield* oversizedRowError;
          const task = { title: "Review", task: "Inspect the pier", model: SHAKY.model, agent: SHAKY.engine };
          yield* start(parentId, call("delegate", task));
        } else {
          yield* start(parentId, "& refuse?");
        }

        const failure = yield* Effect.fromNullishOr(reportsIn(yield* quiet(parentId, 1))[0]);
        expect(failure.state).toBe("failed");
        const { threadId } = failure;
        yield* say(parentId, call("tell_thread", { thread: threadId, continue: true }));
        const reports = reportsIn(yield* quiet(parentId, 2));
        const words = (yield* keptOf(threadId)).map(({ content }) => content);
        const finish = words.findLast((one) => one._tag === "Assistant");
        expect(finish).toMatchObject({ toolCalls: [{ name: "status" }] });
        expect(reports).toMatchObject([failure, { threadId, state: "done", text: finish?.text }]);
        expect(reports[1]).not.toHaveProperty("isThread");
        if (when === "before") {
          const echo = words.find((one) => one._tag === "Assistant");
          expect(echo?.text).toContain("Inspect the pier");
          expect(echo?.text).toContain("the agent that gave you the task asks you to go on");
        }
      }),
    ),
  );

  it.effect("keeps a stop when the next server also dies, after it reads the stop", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const threadId = yield* threadOn(SHAKY);
          yield* askedFor(threadId, BOIL);
          return threadId;
        }),
      );
      yield* stopServer;
      yield* runOutside(Effect.flatMap(makeLeftStops(), (stops) => stops.leave(id)));

      stopping = yield* Deferred.make<void>();
      yield* restart({ plugins });
      yield* Deferred.await(stopping);
      yield* stopServer;
      stopping = undefined;
      const orders = Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`SELECT 1 FROM thread_orders WHERE thread_id = ${id}`,
      );
      const left = yield* runOutside(orders);

      yield* restart({ plugins });
      expect(left).toHaveLength(1);
      yield* onServer(
        Effect.gen(function* () {
          yield* rested(id);
          expect((yield* turnsOf(id)).map(({ state }) => state)).toEqual(["done", "stopped"]);
          expect(yield* orders).toHaveLength(0);
          expect((yield* say(id, "and now")).at(-1)?.content._tag).toBe("Assistant");
        }),
      );
    }),
  );

  it.effect("stops an agent whose session is just to be opened again", () =>
    onServer(
      Effect.gen(function* () {
        failures = 2;
        const { id } = yield* (yield* Threads).start("user", {
          place: { parentId: null, environmentIds: [] },
          ...SHAKY,
          effort: null,
          message: { text: "do something dear", attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(id);
        yield* Effect.sync(() => failures).pipe(waitUntil("the first try to fail", (left) => left < 2));
        yield* (yield* AgentRunner).stop(id);
        yield* rested(id);
        const stopped = tagsOf(yield* itemsOf(id));
        const items = yield* say(id, "and now");
        expect(stopped).toEqual([]);
        expect(items.at(-1)?.content._tag).toBe("Assistant");
      }),
    ),
  );

  it.effect("gives up instead of staying running when opening a session hits a database protocol error", () =>
    onServer(
      Effect.gen(function* () {
        failures = 4;
        failureCause = yield* oversizedRowError;
        const id = yield* threadOn(SHAKY);
        expect((yield* (yield* Threads).get(id)).state).toBe("failed");
        expect(tagsOf(yield* itemsOf(id))).toEqual(["Failure"]);
        const items = yield* say(id, "again");
        expect(items.at(-1)?.content._tag).toBe("Assistant");
      }),
    ),
  );

  it.effect("does what another server asked of a thread though nobody has said so", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* threadOn(PI);
        yield* askedFor(id, BOIL);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO thread_orders (thread_id, what, created_at) VALUES (${id}, '{"_tag":"Stop"}', ${yield* now})`;
        yield* rested(id);
        const left = yield* sql`SELECT 1 FROM thread_orders WHERE thread_id = ${id}`.pipe(
          waitUntil("the order to be taken away", (rows) => rows.length === 0),
        );
        expect(left).toEqual([]);
      }),
    ),
  );
});
