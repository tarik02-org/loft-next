// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { EngineId } from "@loft/domain/Engine";
import type { PluginContext } from "@loft/plugin/server/Told";
import { ThreadId } from "@loft/domain/Thread";
import type { ContextPart, PartPlace } from "@loft/domain/ThreadContext";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { SimpleStore } from "@loft/engine/testing/simpleTranscript";
import { Engines } from "@loft/plugin/server/Engines";
import { Told } from "@loft/plugin/server/Told";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { beforeEach, expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { History } from "../src/history/History.ts";
import { Threads } from "../src/threads/Threads.ts";
import { kettlePlugin } from "./support/kits/kettle.ts";
import { makeGateway, profile, provide, startWith } from "./support/kits/modelKit.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftThatStops, onServer } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";
import { configure } from "./support/saidSettings.ts";

type Said = Effect.Effect<string | null, Error>;
/** What the plugin has to say now, for each test to change. */
let rules: Said = Effect.succeed(null);
let weather: Said = Effect.succeed(null);
beforeEach(() => {
  rules = Effect.succeed("Speak softly.");
  weather = Effect.succeed("It rains.");
});
const SAID: ReadonlyArray<PluginContext> = [
  { id: "rules", title: "Manners", when: "session", text: Effect.suspend(() => rules) },
  { id: "weather", title: "Weather", when: "message", text: Effect.suspend(() => weather) },
];
const tellerPlugin = ServerPlugin.make({
  id: "teller",
  name: "Teller",
  description: "",
  layer: Told.addMade(Effect.succeed(SAID)),
});

/** The instructions that the engine without any comforts was given last. */
let given = "";
/** What that engine has written down, for a test to lose. */
const records: SimpleStore = new Map();
const simple = makeSimpleEngine({ id: "simple", store: records });
const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(
    Effect.succeed({
      ...simple,
      open: (options) =>
        Effect.map(simple.open(options), (session) => ({
          ...session,
          configure: (settings) => {
            given = settings.instructions;
            return session.configure(settings);
          },
        })),
    }),
  ),
});
const PLUGINS = [tellerPlugin, simplePlugin, kettlePlugin];

const SIMPLE = { model: ModelId.make("simple/echo"), engine: EngineId.make("simple") };
const begin = Effect.fnUntraced(function* (model: { model: ModelId; engine?: EngineId }, text = "hello") {
  const created = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    effort: null,
    title: "made here",
    message: { text, attachmentIds: [] },
    ...model,
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* settled(created.id, 0);
  return created;
});
const contextOf = (id: ThreadId) => Effect.flatMap(Contexts, ({ thread }) => thread(id));
const partsOf = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* contextOf(id)).parts;
});
const textOf = Effect.fnUntraced(function* (threadId: ThreadId, place: PartPlace, id: string) {
  return yield* (yield* Contexts).text({ threadId, place, id });
});
const named = (parts: ReadonlyArray<ContextPart>, id: string) => parts.find((part) => part.id === id);

layer(LoftThatStops({ plugins: PLUGINS }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("does the same with Pi, whose model reads it", () =>
    onServer(
      Effect.gen(function* () {
        const gateway = yield* makeGateway;
        const { id } = yield* begin({ model: gateway.model });
        const message = yield* gateway.lastMessage;
        rules = Effect.succeed("Shout.");
        yield* say(id, "more");
        const seen = { message, prompt: yield* gateway.lastPrompt, more: yield* gateway.lastMessage };
        expect(seen.message).toMatch(/^hello\n\n<context>\n.*\n\n# Weather\n\nIt rains\.\n<\/context>$/s);
        expect(seen.prompt).toContain("# Manners\n\nSpeak softly.");
        expect(seen.prompt).not.toContain("It rains.");
        expect(seen.more).toBe("more");
      }),
    ),
  );

  it.effect("shows what was given and not what would be now, with tools and their schemas", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* begin(SIMPLE);
        yield* configure(projectId, { settings: { instructions: "Be brief." } });
        const before = yield* partsOf(id);
        yield* say(id, "more");
        const after = yield* partsOf(id);
        const own = after.find(({ title }) => title === "Instructions");
        const seen = {
          before: before.map(({ title }) => title),
          own,
          text: yield* textOf(id, "message", own?.id ?? ""),
          whole: yield* Effect.forEach(
            after.filter(({ place, problem }) => place === "instructions" && problem === null),
            (part) => textOf(id, "instructions", part.id),
          ),
          given,
          tools: yield* textOf(id, "tools", "loft"),
          places: [...new Set(after.map(({ place }) => place))],
        };
        expect(seen.before).not.toContain("Instructions");
        expect(seen.own).toMatchObject({ place: "message", source: { kind: "loft" }, state: "here", problem: null });
        expect(seen.own?.size).toBe(seen.text.length);
        expect(seen.text).toContain("Be brief.");
        // Every word that the engine got is in one of the parts.
        expect(seen.whole.join("").replaceAll("\n", "")).toBe(seen.given.replaceAll("\n", ""));
        expect(JSON.parse(seen.tools)).toContainEqual(
          expect.objectContaining({ name: "bash", parameters: expect.objectContaining({ type: "object" }) }),
        );
        expect(seen.places).toEqual(["instructions", "tools", "message"]);
      }),
    ),
  );

  it.effect("counts the conversation by kind, and shows what another engine was handed", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* begin(SIMPLE, call("bash", { at: "workspace", command: "echo hi" }));
        const first = yield* contextOf(id);
        yield* (yield* Threads).update(id, { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") });
        yield* say(id, "hello");
        // The handover is noted before the thread is running, so that it rests says nothing yet.
        const second = yield* contextOf(id).pipe(
          waitUntil("an answer in what the model was given", ({ conversation }) =>
            conversation.some(({ kind }) => kind === "answer"),
          ),
        );
        const seen = { first, second, record: yield* textOf(id, "beginning", "loft/record") };
        const counts = ({ conversation }: typeof seen.first) =>
          conversation.map(({ kind, count }) => `${kind} ${count}`);
        expect(counts(seen.first)).toEqual(["person 1", "answer 1", "call 2", "result 2"]);
        expect(counts(seen.second)).toEqual(["person 1", "answer 1", "call 1", "result 1"]);
        expect(seen.record).toMatch(/^<record>.*echo hi.*<\/record>$/s);
        expect(named(seen.first.parts, "loft/record")).toBeUndefined();
        expect(named(seen.second.parts, "loft/record")).toMatchObject({ place: "beginning", state: "here" });
      }),
    ),
  );

  it.effect("shows the summary in place of what it stands for, and tells again what went with that", () =>
    onServer(
      Effect.gen(function* () {
        const { model } = yield* provide({ "claude-s": { window: 200_000 } });
        const { id: chosen } = yield* profile({ model: model("claude-s"), options: { keepRecentTokens: 100 } });
        const long = "a long story ".repeat(400);
        const { id } = yield* startWith({ profile: chosen }, long);
        yield* say(id, long);
        yield* say(id, "and now");
        const before = yield* contextOf(id);
        yield* (yield* AgentRunner).compact(id);
        const after = yield* contextOf(id);
        const summary = yield* textOf(id, "summary", "summary");
        yield* say(id, "go on");
        const seen = { before, after, summary, next: yield* contextOf(id) };
        const weatherIn = ({ parts }: typeof seen.before) => named(parts, "teller/weather")?.state;
        expect(seen.before.summedUp).toBe(0);
        // Pi keeps the last messages from the one on with which they are a hundred tokens: the second long one.
        const counts = ({ conversation }: typeof seen.before) =>
          conversation.map(({ kind, count }) => `${kind} ${count}`);
        expect([seen.after.summedUp, counts(seen.after)]).toEqual([2, ["person 2", "answer 2", "call 2", "result 2"]]);
        expect(seen.summary).toContain("this is the summary");
        expect(named(seen.after.parts, "summary")).toMatchObject({ place: "summary", size: seen.summary.length });
        expect([weatherIn(seen.before), weatherIn(seen.after), weatherIn(seen.next)]).toEqual([
          "here",
          "summedUp",
          "here",
        ]);
        expect(counts(seen.next)).toEqual(["person 3", "answer 3", "call 3", "result 3"]);
      }),
    ),
  );

  it.effect("tells who looks how far the thread has come, now and with each thing that is said", () =>
    onServer(
      Effect.gen(function* () {
        const { follow } = yield* Contexts;
        const { id } = yield* begin(SIMPLE);
        const other = yield* begin(SIMPLE);
        const heard: Array<number> = [];
        const first = yield* Deferred.make<void>();
        const looking = yield* follow(id).pipe(
          Stream.tap(({ position }) =>
            Effect.andThen(
              Effect.sync(() => heard.push(position)),
              Deferred.succeed(first, undefined),
            ),
          ),
          // The answer to the message that is sent below.
          Stream.takeUntil(({ position }) => position >= 6),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Deferred.await(first);
        yield* say(other.id, "not here");
        yield* say(id, "more");
        yield* Fiber.join(looking).pipe(waitFor("the end of looking on"));
        const missing = yield* Effect.flip(Stream.runDrain(follow(ThreadId.make(crypto.randomUUID()))));
        const seen = { heard, missing: missing._tag };
        expect(seen.heard[0]).toBe(3);
        expect(seen.heard.at(-1)).toBe(6);
        // Each position once, though the thread is written more often.
        expect(new Set(seen.heard).size).toBe(seen.heard.length);
        expect(seen.missing).toBe("NotFound");
      }),
    ),
  );

  it.effect("follows a switch between two finished versions without a new message", () =>
    onServer(
      Effect.gen(function* () {
        const history = yield* History;
        const threads = yield* Threads;
        const { id } = yield* begin(SIMPLE);
        const original = yield* history.branch(id);
        yield* threads.edit(id, { position: 1, message: { text: "instead", attachmentIds: [] } });
        yield* (yield* AgentRunner).wake(id);
        yield* settled(id, 2);
        const edited = yield* history.branch(id);

        const heard = yield* (yield* Contexts).follow(id).pipe(
          Stream.take(2),
          Stream.tap(() => threads.choose(id, original)),
          Stream.runCollect,
          waitFor("the context of the original version"),
        );
        expect(heard).toEqual([
          { branchId: edited, position: 6 },
          { branchId: original, position: 6 },
        ]);
      }),
    ),
  );

  it.effect("keeps a text for as long as a session was told it, and no longer", () =>
    onServer(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const history = yield* History;
        rules = Effect.succeed("Only here: zanzibar.");
        const { id } = yield* begin(SIMPLE);
        const old = Effect.flatMap(now, (time) => sql`UPDATE contents SET written_at = ${time} - interval '2 hours'`);
        const isThere = Effect.map(
          sql`SELECT 1 FROM contents WHERE position(${"zanzibar"}::text::bytea IN bytes) > 0`,
          ({ length }) => length > 0,
        );
        yield* old;
        yield* history.collect;
        const before = { isThere: yield* isThere, text: yield* textOf(id, "instructions", "teller/rules") };
        yield* (yield* AgentRunner).forget([id]);
        yield* sql`DELETE FROM threads WHERE id = ${id}`;
        yield* sql`DELETE FROM engine_sessions WHERE thread_id IS NULL`;
        yield* history.collect;
        const seen = { before, after: yield* isThere };
        expect(seen.before).toEqual({ isThere: true, text: "# Manners\n\nOnly here: zanzibar." });
        expect(seen.after).toBe(false);
      }),
    ),
  );
});
