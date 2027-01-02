// @module-tag database
import { ModelId, modelIdOf } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import type { OwnModel } from "@loft/domain/Provider";
import { changeOf } from "@loft/domain/SettingsChange";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { SuggestionRpcs } from "@loft/plugin-suggestions/SuggestionRpcs";
import { suggestionsPlugin } from "@loft/plugin-suggestions/server/plugin";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { beforeEach, expect, it } from "@effect/vitest";

import { ASKS_FOR_TITLE, KEY, serveModelApis } from "./support/fakes/modelApis.ts";
import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";

const HOUR = 3_600_000;
const SIMPLE = ModelId.make("simple/echo");

/** What the model of a conversation was asked beside it, and what it says to that. */
let asked: Array<string> = [];
let answer: Effect.Effect<string> = Effect.succeed("");
beforeEach(() => {
  asked = [];
  answer = Effect.succeed("run the tests of the parser");
});
const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(
    Effect.sync(() =>
      makeSimpleEngine({
        id: "simple",
        store: new Map(),
        cache: HOUR,
        aside: (question) =>
          Effect.suspend(() => {
            asked.push(question);
            return answer;
          }),
      }),
    ),
  ),
});

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [suggestionsPlugin, simplePlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));

/** As the page asks, whose field is empty. */
const next = (threadId: ThreadId) =>
  askPlugin(server.host, headers, "suggestions", SuggestionRpcs).pipe(
    Effect.flatMap((suggestions) => suggestions.next({ threadId })),
    Effect.scoped,
  );
const message = (text: string) => ({ text, attachmentIds: [] });
const begin = (text: string, model = SIMPLE) =>
  loft["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model,
    effort: null,
    message: message(text),
  });
const rests = (id: ThreadId, turns: number) =>
  machine.sql((sql) =>
    sql`
      SELECT 1 FROM threads t WHERE t.id = ${id} AND t.state <> 'running' AND ${turns} = (
        SELECT count(*) FROM turns o JOIN branches b ON b.id = o.branch_id WHERE b.thread_id = t.id AND o.ended_at IS NOT NULL
      )
    `.pipe(waitUntil(`the end of turn ${turns}`, (rows) => rows.length > 0)),
  );
/** What a model costs, for each kind of tokens. */
const own = (input: number) => ({
  window: 200_000,
  price: { input, output: input, cacheRead: input, cacheWrite: input },
});
const sideOf = (id: ThreadId) =>
  machine.sql((sql) => sql<{ used: string }>`SELECT side_used::text AS used FROM threads WHERE id = ${id}`);

it.live("asks the model of the conversation what comes next, once at each end of it, and counts that", () =>
  Effect.gen(function* () {
    const { id } = yield* begin("make the parser read dates");
    yield* rests(id, 1);
    expect(yield* next(id)).toBe("run the tests of the parser");
    expect(yield* next(id)).toBe("run the tests of the parser");
    expect(asked).toHaveLength(1);
    expect((yield* sideOf(id))[0]?.used).toContain('"output": 1');
    // Nothing of it is in the thread.
    expect((yield* loft["usage.thread"]({ threadId: id })).total.output).toBeGreaterThan(1);
    const items = yield* machine.sql(
      (sql) => sql`SELECT 1 FROM items i JOIN branches b ON b.id = i.branch_id WHERE b.thread_id = ${id}`,
    );
    expect(items).toHaveLength(3);
    answer = Effect.succeed("-");
    yield* loft["threads.send"]({ threadId: id, message: message("and those with a time zone") });
    yield* rests(id, 2);
    expect(yield* next(id)).toBe(null);
    expect(asked).toHaveLength(2);
  }),
);

it.live("has the model never suggest what is risky, nor say thanks", () =>
  Effect.gen(function* () {
    const { id } = yield* begin("tidy up the branches");
    yield* rests(id, 1);
    yield* next(id);
    const [question = ""] = asked;
    expect(question).toContain(
      "Never allow or order something risky that only the agent has brought up, such as deleting, overwriting, merging, publishing, deploying, sending or paying.",
    );
    expect(question).toContain("Never thank, praise, agree or just say to continue.");
    expect(question).toContain("in the language that they write in");
  }),
);

/** A provider with these models, and what a person says of them. */
const serve = Effect.fnUntraced(function* (called: string, models: Readonly<Record<string, OwnModel>>) {
  const apis = yield* serveModelApis;
  apis.models = Object.keys(models);
  const name = ProviderName.make(called);
  yield* loft["providers.save"]({
    name,
    baseUrl: apis.url,
    protocol: null,
    key: { _tag: "New", value: KEY },
    headers: [],
    offersAll: true,
  });
  yield* loft["providers.saveModels"]({
    name,
    models: Object.entries(models).map(([id, of]) => ({ id, own: of })),
  });
  return { apis, name };
});
/** A dear one and a cheap one, of a provider that keeps no conversation. */
const serveModels = serve("stand-in", { "claude-dear": own(50), "claude-cheap": own(1) });

it.live("asks the model that is said for it, and not that of the conversation then", () =>
  Effect.gen(function* () {
    const { apis, name } = yield* serveModels;
    const { id, projectId } = yield* begin("make the parser read dates");
    yield* rests(id, 1);
    const settings = changeOf({}, { pluginOptions: { "suggestions/model": modelIdOf(name, "claude-dear") } });
    yield* loft["projects.configure"]({ projectId, settings });
    expect(yield* next(id)).toBe("They spoke at length, and this is the summary.");
    expect(asked).toEqual([]);
    expect(apis.asked.map(({ model }) => model)).toEqual(["claude-dear"]);
  }).pipe(Effect.scoped),
);

it.live("asks the small model with the last of it where the provider keeps no conversation", () =>
  Effect.gen(function* () {
    const { apis, name } = yield* serveModels;
    const { id } = yield* begin("when is it high at the pier", modelIdOf(name, "claude-dear"));
    yield* rests(id, 1);
    expect(yield* next(id)).toBe("They spoke at length, and this is the summary.");
    // One more is asked for a title.
    const { model, text = "" } = apis.asked.findLast((one) => !one.text.includes(ASKS_FOR_TITLE)) ?? {};
    expect(model).toBe("claude-cheap");
    expect(text).toContain("Never allow or order something risky");
    expect(text).toContain("The person:\n> when is it high at the pier\n\nThe agent:\n> Yes.");
  }).pipe(Effect.scoped),
);

it.live("asks nobody after a failure, nor where it is turned off", () =>
  Effect.gen(function* () {
    const failed = yield* begin("refuse?");
    yield* rests(failed.id, 1);
    expect(yield* next(failed.id)).toBe(null);
    const { id, projectId } = yield* begin("hello");
    yield* rests(id, 1);
    const off = { pluginOptions: { "suggestions/next": "off" } };
    yield* loft["projects.configure"]({ projectId, settings: changeOf({}, off) });
    expect(yield* next(id)).toBe(null);
    expect(asked).toEqual([]);
  }),
);

it.live("stops asking as the thread goes on", () =>
  Effect.gen(function* () {
    let isStopped = false;
    answer = Effect.onInterrupt(Effect.never, () =>
      Effect.sync(() => {
        isStopped = true;
      }),
    );
    const { id } = yield* begin("hello");
    yield* rests(id, 1);
    const waiting = yield* Effect.forkChild(next(id));
    yield* Effect.sync(() => asked).pipe(waitUntil("the question", (all) => all.length === 1));
    yield* Effect.sync(() => isStopped).pipe(stays((isOver) => !isOver));
    yield* loft["threads.send"]({ threadId: id, message: message("go on") });
    expect(yield* Fiber.join(waiting)).toBe(null);
    yield* Effect.sync(() => isStopped).pipe(waitUntil("the model to be stopped", (isOver) => isOver));
  }),
);

/** One whose provider keeps what it reads, for a tenth of the price. */
const kept = (input: number): OwnModel => ({
  window: 200_000,
  price: { input, output: 5 * input, cacheRead: input / 10, cacheWrite: 1.25 * input },
});
it.live("asks in the conversation only where that costs less than the small model", () =>
  Effect.gen(function* () {
    const { apis, name } = yield* serve("keeps", { "claude-opus-5-6": kept(4), "claude-haiku-5-5": kept(1) });
    /** Which model was asked, and whether with all that was said. */
    const askedAfter = Effect.fnUntraced(function* (model: string, text: string) {
      const { id } = yield* begin(text, modelIdOf(name, model));
      yield* rests(id, 1);
      const count = apis.asked.length;
      yield* next(id);
      const questions = apis.asked.slice(count).filter((one) => !one.text.includes(ASKS_FOR_TITLE));
      return questions.map((one) => [one.model, one.text.includes("This is no message of the person")]);
    });
    expect(yield* askedAfter("claude-opus-5-6", "pears ".repeat(40_000))).toEqual([["claude-haiku-5-5", false]]);
    expect(yield* askedAfter("claude-haiku-5-5", `Sort them. ${"pears ".repeat(1500)}`)).toEqual([
      ["claude-haiku-5-5", true],
    ]);
  }).pipe(Effect.scoped),
);
