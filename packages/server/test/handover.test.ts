// @module-tag database
import { ask as askStore } from "@loft/database/Store";
import * as Layer from "effect/Layer";
import type { AttachmentId } from "@loft/domain/Attachment";
import { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { EngineId } from "@loft/domain/Engine";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { EngineFailed } from "@loft/engine/Engine";
import type { Engine } from "@loft/engine/Engine";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { SimpleStore } from "@loft/engine/testing/simpleTranscript";
import { handoverPlugin } from "@loft/plugin-handover/server/plugin";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { EngineSessions } from "../src/engines/EngineSessions.ts";
import { Handovers } from "../src/engines/Handovers.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { attach } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, utf8 } from "./support/plain.ts";
import { profile, provide, startWith } from "./support/kits/modelKit.ts";
import { configure } from "./support/saidSettings.ts";
import { childrenOf, itemsOf, lastPosition } from "./support/threads.ts";

const enginePlugin = (engine: Engine) =>
  ServerPlugin.make({
    id: engine.id,
    name: engine.name,
    description: "",
    layer: Engines.addMade(Effect.succeed(engine)),
  });

/** Two engines without any comforts, whose records the tests can look at and lose. */
const records: SimpleStore = new Map();
const others: SimpleStore = new Map();
const simple = makeSimpleEngine({ id: "simple", store: records });
/** How often it breaks as it is opened, before it is told anything. */
let breaks = 0;
const other: Engine = {
  ...makeSimpleEngine({ id: "other", store: others }),
  name: "Other",
  open: (options) =>
    Effect.suspend(() => {
      if (breaks > 0) {
        breaks -= 1;
        return Effect.fail(new EngineFailed({ operation: "open", cause: new Error("no luck") }));
      }
      return makeSimpleEngine({ id: "other", store: others }).open(options);
    }),
};
/** An engine whose model never comes to an end. */
const stuckStore: SimpleStore = new Map();
const stuckEngine = makeSimpleEngine({ id: "stuck", store: stuckStore });
const stuck: Engine = {
  ...stuckEngine,
  name: "Stuck",
  models: Effect.map(stuckEngine.models, (all) =>
    all.map((model) => ({ ...model, id: ModelId.make("stuck/one"), provider: "stuck" })),
  ),
  open: (options) => Effect.map(stuckEngine.open(options), (session) => ({ ...session, submit: () => Effect.never })),
};
const PLUGINS = [handoverPlugin, enginePlugin(simple), enginePlugin(other), enginePlugin(stuck)];
const turnSummaries = Effect.fnUntraced(function* (isOn: boolean) {
  yield* (yield* Plugins).turn(handoverPlugin.id, isOn);
});

const SIMPLE = { model: ModelId.make("simple/echo"), engine: EngineId.make("simple") };
const OTHER = { model: ModelId.make("simple/echo"), engine: EngineId.make("other") };

/** The last thing the agent said, once it has said something after a position. */
const answerAfter = Effect.fnUntraced(function* (id: ThreadId, position: number) {
  const threads = yield* Threads;
  const looked = Effect.gen(function* () {
    // A subagent gives its answer with a call, whose result comes behind that.
    const last = (yield* itemsOf(id, position)).findLast(
      ({ content }) => content._tag !== "ToolResult" || content.name !== "status",
    )?.content;
    const { state } = yield* threads.get(id);
    return state !== "running" && last?._tag === "Assistant" ? last.text : undefined;
  });
  return yield* looked.pipe(waitUntil(`an answer in thread ${id} after ${position}`, (text) => text !== undefined));
});
const begin = Effect.fnUntraced(function* (
  how: { model: ModelId; engine?: EngineId },
  text = "hello",
  attachmentIds: ReadonlyArray<AttachmentId> = [],
) {
  const created = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    effort: null,
    title: "handed over",
    message: { text, attachmentIds },
    ...how,
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* answerAfter(created.id, 0);
  return created;
});
const send = Effect.fnUntraced(function* (id: ThreadId, text: string) {
  yield* (yield* Threads).enqueue(id, { source: "user", text });
  yield* (yield* AgentRunner).wake(id);
});
const ask = Effect.fnUntraced(function* (id: ThreadId, text: string) {
  const before = yield* lastPosition(id);
  yield* send(id, text);
  return yield* answerAfter(id, before);
});
const change = Effect.fnUntraced(function* (id: ThreadId, to: Thread.UpdateThread) {
  yield* (yield* Threads).update(id, to);
});
const handovers = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* itemsOf(id)).flatMap(({ content }) => (content._tag === "Handover" ? [content] : []));
});
const preview = Effect.fnUntraced(function* (id: ThreadId) {
  const thread = yield* (yield* Threads).get(id);
  const need = yield* (yield* EngineSessions).need(thread);
  return need === undefined ? null : yield* (yield* Handovers).preview(thread, need);
});
/** The record or the like that the thread's session began with. */
const beginning = Effect.fnUntraced(function* (id: ThreadId) {
  return yield* (yield* Contexts).text({ threadId: id, place: "beginning", id: "loft/record" });
});
const timesIn = (text: string, part: string) => text.split(part).length - 1;
/** What a thread begun with this has is too long for all of it to be told whole. In one word, as the engines say one after another. */
const LONG = "a-long-story-".repeat(1200);
const LEAST = { window: 200_000 };
const priceOf = (input: number) => ({ input, output: input, cacheRead: input, cacheWrite: input, tiers: [] });

const WAYS = ["record", "handover/summary", "handover/brief"] as const;
/** What the other engine would begin with by each way, with nothing said there. */
const textsBy = Effect.fnUntraced(function* (id: ThreadId, to: Thread.UpdateThread) {
  return yield* Effect.forEach(
    WAYS,
    Effect.fnUntraced(function* (way) {
      yield* change(id, { ...to, handover: { way } });
      const thread = yield* (yield* Threads).get(id);
      const need = yield* Effect.fromNullishOr(yield* (yield* EngineSessions).need(thread));
      const made = yield* (yield* Handovers).make(thread, need, () => Effect.void);
      return { way: made?.way.id, text: made?.beginning._tag === "Text" ? made.beginning.text : "" };
    }),
  );
});

layer(
  LoftThatStops({ plugins: PLUGINS }).pipe(
    Layer.tap((loft) => Effect.provideContext(onServer(turnSummaries(true)), loft)),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("hands the conversation to another harness on failover only if allowed", () =>
    onServer(
      Effect.gen(function* () {
        const backup = yield* profile({ ...SIMPLE, handover: "handover/summary" });
        for (const allowHarnessSwitch of [false, true]) {
          const { projectId } = yield* begin(SIMPLE);
          yield* configure(projectId, { settings: { failover: { profiles: [backup.id], allowHarnessSwitch } } });
          const { apis, model } = yield* provide({ "claude-opus-5-6": {} });
          apis.closing = { after: 0, status: 401, body: '{"error":{"message":"Unauthorized"}}' };
          const { id } = yield* startWith(model("claude-opus-5-6"), "ship", { projectId });
          expect((yield* (yield* Threads).get(id)).state).toBe(allowHarnessSwitch ? "idle" : "failed");
          expect((yield* handovers(id)).map(({ how }) => how)).toEqual(allowHarnessSwitch ? ["Record"] : []);
        }
      }),
    ),
  );

  it.effect("goes back to the old session of an engine, and tells it only what it missed", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* begin(SIMPLE, "the first word");
        yield* change(id, OTHER);
        yield* ask(id, "said to the other");
        yield* change(id, SIMPLE);
        yield* ask(id, "back again");
        const all = yield* ask(id, "?");
        yield* change(id, OTHER);
        yield* ask(id, "and there");
        const there = yield* ask(id, "?");
        const sql = yield* SqlClient.SqlClient;
        const sessions = yield* sql`SELECT 1 FROM engine_sessions WHERE thread_id = ${id}`;
        const seen = { all, there, sessions: sessions.length, ways: (yield* handovers(id)).map(({ how }) => how) };
        expect(seen.ways).toEqual(["Record", "Return", "Return"]);
        expect(seen.sessions).toBe(2);
        // What it said and heard itself it knows, and is not told.
        expect(timesIn(seen.all, "the first word")).toBe(1);
        expect(timesIn(seen.all, "<record>")).toBe(1);
        expect(seen.all).toMatch(/said to the other.*<\/record>\n\nback again/s);
        // Its own record has the first word, and what it missed since then the rest.
        expect(seen.there).toMatch(/back again.*<\/record>\n\nand there/s);
        expect(timesIn(seen.there, "## The person\n> the first word")).toBe(1);
      }),
    ),
  );

  it.effect("shows a session that went back with what it knows by itself, and what it missed", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* begin(SIMPLE, "apples");
        yield* change(id, OTHER);
        yield* ask(id, "two");
        yield* ask(id, "three");
        yield* change(id, SIMPLE);
        yield* ask(id, "four");
        const contexts = yield* Contexts;
        const seen = {
          context: yield* contexts.thread(id),
          missed: yield* contexts.text({ threadId: id, place: "beginning", id: "loft/missed" }),
        };

        expect(seen.context.conversation.map(({ kind, count }) => `${kind} ${count}`)).toEqual([
          "person 2",
          "answer 2",
          "call 2",
          "result 2",
        ]);
        expect(seen.context.parts.filter(({ place }) => place === "beginning").map((part) => part.id)).toEqual([
          "loft/missed",
        ]);
        expect(seen.missed).toMatch(/two.*three/s);
        expect(seen.missed).not.toContain("apples");
      }),
    ),
  );

  it.effect("tells again what a session had missed, when its engine has lost the message it came with", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const created = yield* begin(SIMPLE, "one");
          yield* change(created.id, OTHER);
          yield* ask(created.id, "zanzibar");
          yield* change(created.id, SIMPLE);
          yield* ask(created.id, "back");
          const sql = yield* SqlClient.SqlClient;
          // As after a stop in the middle of the turn.
          yield* sql`
        UPDATE turns SET state = 'running' WHERE first_position = (
          SELECT max(t.first_position) FROM turns t JOIN branches b ON b.id = t.branch_id WHERE b.thread_id = ${created.id}
        ) AND branch_id IN (SELECT id FROM branches WHERE thread_id = ${created.id})
      `;
          yield* sql`UPDATE threads SET state = 'running' WHERE id = ${created.id}`;
          return created.id;
        }),
      );
      for (const [native, entries] of records) {
        const at = entries.findIndex(({ text }) => text.includes("zanzibar"));
        records.set(native, at === -1 ? entries : entries.slice(0, at));
      }
      yield* restart({ plugins: PLUGINS });
      const all = yield* onServer(
        Effect.gen(function* () {
          yield* ask(id, "go on");
          return yield* ask(id, "?");
        }),
      );
      expect(timesIn(all, "said: zanzibar")).toBe(1);
    }),
  );

  it.effect("has a cheap model of the same provider sum up what is long, and counts what that took", () =>
    onServer(
      Effect.gen(function* () {
        const seen = yield* Effect.gen(function* () {
          const { apis, model } = yield* provide({
            "claude-dear": { ...LEAST, price: priceOf(50) },
            "claude-cheap": { ...LEAST, price: priceOf(1) },
            "claude-small": { window: 8000, price: priceOf(0.1) },
          });
          const { id } = yield* begin(SIMPLE, "the first word");
          yield* ask(id, `walnuts ${LONG.repeat(4)}`);
          yield* ask(id, "the last word");
          yield* change(id, { model: model("claude-dear"), engine: EngineId.make("pi") });
          const plain = (yield* preview(id))?.way;
          yield* change(id, { handover: { way: "handover/summary" } });
          const shown = yield* preview(id);
          const asked = apis.asked.length;
          yield* ask(id, "go on");
          const usage = yield* (yield* Usages).thread(id);
          return {
            plain,
            shown,
            shownAsked: asked,
            asked: apis.asked.slice(asked).map((one) => ({ model: one.model, text: one.text })),
            text: yield* beginning(id),
            note: (yield* handovers(id))[0],
            usage,
            left: (yield* (yield* SqlClient.SqlClient)`SELECT 1 FROM engine_sessions WHERE thread_id IS NULL`).length,
          };
        }).pipe(Effect.scoped);
        // To look at it costs nothing.
        expect(seen.shownAsked).toBe(0);
        // Nobody asks a model unless a person said so, however long it is.
        expect(seen.plain).toBe("record");
        expect(seen.shown).toMatchObject({ engine: "Pi", way: "handover/summary", said: "handover/summary" });
        expect(seen.shown).toMatchObject({
          because: "engine",
          from: { engine: "simple", name: "Simple", model: "simple/echo", profile: null },
        });
        expect(seen.shown?.options.map(({ id }) => id).toSorted()).toEqual([
          "handover/brief",
          "handover/summary",
          "record",
        ]);
        expect(seen.asked.map((one) => one.model)).toEqual(["claude-cheap", "claude-dear"]);
        expect(seen.asked[0]?.text).toContain("walnuts");
        expect(seen.text).toContain("They spoke at length, and this is the summary.");
        expect(seen.text).toContain("the last word");
        expect(seen.text).toContain("the first word");
        expect(seen.text).not.toContain("walnuts");
        expect(seen.note).toMatchObject({ how: "Summary", because: "engine", details: { by: expect.any(String) } });
        const [used] = Object.values(seen.note?.used ?? {});
        expect(used?.input).toBeGreaterThan(10_000);
        expect(seen.usage.total.cost).toBeGreaterThan(used?.cost ?? Infinity);
        expect(seen.usage.total.input).toBeGreaterThan(used?.input ?? Infinity);
        expect(seen.left).toBe(0);
      }),
    ),
  );

  it.effect("keeps a summary, and asks nobody again for the next engine while little was said since", () =>
    onServer(
      Effect.gen(function* () {
        const { apis, model } = yield* provide({ "claude-one": { ...LEAST, price: priceOf(1) } });
        const { id, projectId } = yield* begin(SIMPLE, LONG);
        yield* configure(projectId, {
          settings: {
            handoverOptions: { "handover/summary": { model: model("claude-one") } },
            handover: "handover/summary",
          },
        });
        yield* change(id, OTHER);
        yield* ask(id, "one more");
        const first = apis.asked.length;
        yield* change(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") });
        yield* ask(id, "and here");
        const seen = { first, second: apis.asked.length, text: yield* beginning(id) };
        expect([seen.first, seen.second]).toEqual([1, 1]);
        expect(seen.text).toMatch(/this is the summary\..*one more/s);
      }),
    ),
  );

  it.effect("falls back on the record when the model does not answer, and says so", () =>
    onServer(
      Effect.gen(function* () {
        const { apis, model } = yield* provide({ "claude-one": LEAST });
        const { id, projectId } = yield* begin(SIMPLE, LONG);
        yield* configure(projectId, {
          settings: {
            handoverOptions: { "handover/summary": { model: model("claude-one") } },
            handover: "handover/summary",
          },
        });
        apis.failing.push(...Array.from({ length: 20 }, () => ({ status: 401, body: '{"error":{"message":"no"}}' })));
        yield* change(id, OTHER);
        const answer = yield* ask(id, "the last word");
        const seen = { answer, note: (yield* handovers(id))[0], text: yield* beginning(id) };
        expect(seen.note).toMatchObject({ how: "Record", instead: "Summary", why: expect.stringContaining("no") });
        expect(seen.answer).toContain("the last word");
        expect(seen.text).toMatch(/^<record>/);
      }),
    ),
  );

  it.effect("shows that it sums up, and stops: the message waits, wakes nobody, and goes with the next one", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const { id, projectId } = yield* begin(SIMPLE, LONG);
        yield* configure(projectId, {
          settings: {
            handoverOptions: { "handover/summary": { model: ModelId.make("stuck/one") } },
            handover: "handover/summary",
          },
        });
        yield* change(id, OTHER);
        const shown = yield* Deferred.make<Thread.Live["handover"]>();
        yield* (yield* ThreadEvents).after(id, null).pipe(
          Stream.runForEach((event) =>
            event._tag === "Live" && event.live.handover !== undefined
              ? Deferred.succeed(shown, event.live.handover)
              : Effect.void,
          ),
          Effect.forkChild,
        );
        yield* send(id, "wait for me");
        const handover = yield* Deferred.await(shown).pipe(waitFor("the handover to be shown"));
        yield* (yield* AgentRunner).stop(id);
        const rested = yield* threads
          .get(id)
          .pipe(waitUntil(`thread ${id} at rest`, ({ state }) => state !== "running"));
        const { isUnfinished } = yield* askStore((yield* ThreadStore).workOf(id));
        const notes = yield* handovers(id);
        yield* change(id, { handover: { way: "record" } });
        yield* ask(id, "and me");
        const said = (yield* itemsOf(id)).flatMap(({ content }) => (content._tag === "User" ? [content.text] : []));
        const { held } = yield* threads.get(id);
        const seen = { handover, rested, isUnfinished, notes, said: said.slice(-2), held, later: yield* handovers(id) };
        expect(seen.handover).toEqual({
          engine: "Other",
          from: "Simple",
          how: "Summary",
          way: "handover/summary",
          since: expect.any(Number),
          details: { by: "Simple echo" },
        });
        expect(seen.rested).toMatchObject({ state: "idle", held: 1 });
        expect([seen.isUnfinished, seen.notes]).toEqual([false, []]);
        expect(seen.said).toEqual(["wait for me", "and me"]);
        expect(seen.held).toBeUndefined();
        expect(seen.later.map(({ how }) => how)).toEqual(["Record"]);
        // Nothing of what was asked is left with the engine.
        expect(stuckStore.size).toBe(0);
      }),
    ),
  );

  it.effect("knows by which profile the engine before was set", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* begin(SIMPLE, LONG);
        const { id: ofProfile, name } = yield* profile(SIMPLE);
        yield* change(id, { model: { profile: ofProfile } });
        yield* ask(id, "one");
        yield* change(id, OTHER);
        expect((yield* preview(id))?.from).toMatchObject({ engine: "simple", model: "simple/echo", profile: name });
      }),
    ),
  );

  it.effect("does as a person says once, then as the profile or the settings say", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* begin(SIMPLE, LONG);
        yield* configure(projectId, { settings: { handover: "handover/brief" } });
        yield* change(id, { ...OTHER, handover: { way: "record" } });
        const said = yield* preview(id);
        yield* ask(id, "one");
        // Its engine loses the session, so there is something to hand over again.
        yield* (yield* AgentRunner).forget([id]);
        others.clear();
        yield* ask(id, "one and a half");
        yield* change(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") });
        const then = yield* preview(id);
        yield* ask(id, "two");
        const text = yield* beginning(id);
        const { id: ofProfile } = yield* profile({ ...SIMPLE, handover: "record" });
        yield* change(id, { model: { profile: ofProfile } });
        const byProfile = (yield* preview(id))?.way;
        yield* change(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") });
        const { id: short } = yield* begin(SIMPLE, "short");
        yield* change(short, OTHER);
        const seen = {
          said: [said?.said, said?.way],
          after: [then?.said, then?.way],
          text,
          byProfile,
          ways: (yield* handovers(id)).map(({ how }) => how),
          short: yield* preview(short),
          same: yield* preview(id),
        };
        expect(seen.said).toEqual(["record", "record"]);
        expect(seen.after).toEqual([null, "handover/brief"]);
        expect(seen.byProfile).toBe("record");
        expect(seen.ways).toEqual(["Record", "Brief", "Brief"]);
        expect(seen.text).toMatch(/^<handover\.brief>.*`read_thread`.*<\/handover\.brief>$/s);
        expect(seen.text.length).toBeLessThan(18_000);
        // Hardly anything to hand over, and nothing at all.
        expect([seen.short, seen.same]).toEqual([null, null]);
      }),
    ),
  );

  it.effect("hands over to a fork and to a subagent in the same way, and says where files are", () =>
    onServer(
      Effect.gen(function* () {
        const file = yield* attach("tides.txt", utf8("high at noon"));
        const { id } = yield* begin(SIMPLE, "read this", [file.id]);
        const { id: forked } = yield* (yield* Threads).fork(id);
        yield* change(forked, OTHER);
        yield* ask(forked, "in the fork");
        yield* ask(
          id,
          call("delegate", {
            title: "Part",
            task: "do it",
            model: ModelId.make("demo/echo"),
            with_conversation: true,
          }),
        );
        const [child] = yield* childrenOf(id);
        if (child === undefined) {
          return yield* Effect.die(new Error("There is no subagent"));
        }
        yield* answerAfter(child.id, 0);
        const seen = {
          fork: yield* beginning(forked),
          ways: [...(yield* handovers(forked)), ...(yield* handovers(child.id))].map(({ how }) => how),
        };

        expect(seen.ways).toEqual(["Record", "Record"]);
        expect(seen.fork).toContain("/attachments/tides.txt");
      }),
    ),
  );

  it.effect("hands over by each way what an engine kept beside its own summary, and not what that stands for", () =>
    onServer(
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-k": LEAST });
        const { id: chosen } = yield* profile({ model: model("claude-k"), options: { keepRecentTokens: 100 } });
        const { id } = yield* begin(
          { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") },
          "the first word",
        );
        yield* change(id, { model: { profile: chosen } });
        yield* ask(id, `summed up: walnuts ${"w".repeat(2000)}`);
        yield* ask(id, `kept: kumquats ${"k".repeat(2000)}`);
        yield* (yield* AgentRunner).compact(id);
        const summary = (yield* itemsOf(id)).find(({ content }) => content._tag === "Compaction");
        expect(summary?.content).toMatchObject({ keepsFrom: expect.any(Number) });
        const all = yield* textsBy(id, SIMPLE);
        expect(all.map(({ way }) => way)).toEqual(WAYS);
        for (const { text } of all) {
          expect(text).toContain("this is the summary");
          expect(text).toContain("kept: kumquats");
          expect(text).not.toContain("walnuts");
        }
      }),
    ),
  );

  it.effect("tells a session that comes back what the other engine kept beside its summary", () =>
    onServer(
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-r": LEAST });
        const { id: chosen } = yield* profile({ model: model("claude-r"), options: { keepRecentTokens: 100 } });
        const { id } = yield* begin(SIMPLE, "the first word");
        yield* change(id, { model: { profile: chosen } });
        yield* ask(id, `summed up: walnuts ${"w".repeat(2000)}`);
        yield* ask(id, `kept: kumquats ${"k".repeat(2000)}`);
        yield* (yield* AgentRunner).compact(id);
        yield* change(id, SIMPLE);
        yield* ask(id, "back");
        const missed = yield* (yield* Contexts).text({ threadId: id, place: "beginning", id: "loft/missed" });
        expect(missed).toContain("this is the summary");
        expect(missed).toContain("kept: kumquats");
      }),
    ),
  );

  it.effect(
    "has the person's first request whole by each way, however long ago it was, and says how to read the rest",
    () =>
      onServer(
        Effect.gen(function* () {
          const request = `Build a tide table. ${"Mind the harbour. ".repeat(60)}And never touch the forecast.`;
          const { all, asked } = yield* Effect.gen(function* () {
            const { apis, model } = yield* provide({ "claude-one": LEAST });
            const { id, projectId } = yield* begin(SIMPLE, request);
            yield* configure(projectId, {
              settings: { handoverOptions: { "handover/summary": { model: model("claude-one") } } },
            });
            yield* Effect.forEach([1, 2], () => ask(id, LONG.repeat(3)), { discard: true });
            return { all: yield* textsBy(id, OTHER), asked: apis.asked.map((one) => one.text) };
          }).pipe(Effect.scoped);
          expect(all.map(({ way }) => way)).toEqual(WAYS);
          for (const { text } of all) {
            expect(timesIn(text, request)).toBe(1);
            expect(text.indexOf(request)).toBeLessThan(text.lastIndexOf("a-long-story-"));
            expect(text).toContain("`read_thread`");
            expect(text).toContain("`search_threads`");
          }
          // Only one of them asks a model, which is given it too.
          expect(asked).toEqual([expect.stringContaining("And never touch the forecast.")]);
        }),
      ),
  );

  it.effect("goes on without the plugin of a way, says which one is missing, and still knows what it did", () =>
    onServer(
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-one": LEAST });
        const { id, projectId } = yield* begin(SIMPLE, LONG);
        yield* configure(projectId, {
          settings: {
            handoverOptions: { "handover/summary": { model: model("claude-one") } },
            handover: "handover/summary",
          },
        });
        yield* change(id, OTHER);
        yield* ask(id, "one");
        yield* change(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") });
        yield* turnSummaries(false);
        const shown = yield* preview(id);
        yield* ask(id, "two");
        const context = yield* (yield* Contexts).thread(id);
        yield* turnSummaries(true);
        const seen = {
          shown,
          notes: yield* handovers(id),
          part: context.parts.find(({ place }) => place === "beginning")?.handover?.way,
        };
        expect(seen.shown).toMatchObject({ way: "record", said: null, missing: "handover/summary" });
        expect(seen.notes.map(({ how, way }) => [how, way])).toEqual([
          ["Summary", "handover/summary"],
          ["Record", "record"],
        ]);
        expect(seen.part).toBe("record");
      }),
    ),
  );

  it.effect("writes a large handover record to workspace and keeps the recent tail and waking message inline", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* begin(SIMPLE, "Початок розмови про припливи в гавані");
        // Multibyte Cyrillic pushes UTF-8 bytes well past the inline cap even when character count looks moderate.
        const middle = `середина-історії-${"приплив-у-гавані-".repeat(250)}`;
        for (let step = 1; step <= 4; step += 1) {
          yield* ask(id, `крок-${step}: ${middle}`);
        }
        const tail = "останній-запис-маяка-42";
        yield* ask(id, tail);
        const firstUpTo = yield* lastPosition(id);
        yield* change(id, OTHER);
        const shown = yield* preview(id);
        const firstFile = `/workspace/handoff/${id}-${firstUpTo}.md`;
        // Preview predicts the abridged record without writing any workspace file.
        expect(shown?.options.find((option) => option.id === "record")).toMatchObject({
          details: { isWhole: false },
        });
        expect(yield* Effect.isFailure((yield* WorkspaceFiles).read(projectId, firstFile))).toBe(true);

        const waking = "перевір-рівень-води-зараз";
        const answer = yield* ask(id, waking);
        const inline = yield* beginning(id);
        const saved = new TextDecoder().decode(yield* (yield* WorkspaceFiles).read(projectId, firstFile));

        expect(new TextEncoder().encode(inline).length).toBeLessThanOrEqual(24 * 1024);
        expect(inline).toMatch(/^<record>.*<\/record>$/s);
        expect(inline).toContain(firstFile);
        expect(inline).toContain(tail);
        expect(answer).toContain(waking);
        expect(saved).toContain("Початок розмови про припливи в гавані");
        expect(saved).toContain("крок-1:");
        expect(saved).toContain("крок-4:");
        expect(saved).toContain(tail);

        // A later handover writes to its own position-scoped path instead of overwriting the earlier file.
        const secondTail = "другий-хвіст-гавані-99";
        yield* ask(id, secondTail);
        const secondUpTo = yield* lastPosition(id);
        yield* change(id, {
          model: ModelId.make("demo/echo"),
          engine: EngineId.make("pi"),
          handover: { way: "record" },
        });
        yield* ask(id, "пішли далі");
        const secondFile = `/workspace/handoff/${id}-${secondUpTo}.md`;
        expect(secondFile).not.toBe(firstFile);
        const savedFirstStill = new TextDecoder().decode(yield* (yield* WorkspaceFiles).read(projectId, firstFile));
        const savedSecond = new TextDecoder().decode(yield* (yield* WorkspaceFiles).read(projectId, secondFile));
        expect(savedFirstStill).not.toContain(secondTail);
        expect(savedSecond).toContain(secondTail);
      }),
    ),
  );
});
