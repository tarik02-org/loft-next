import { ZoneId } from "@loft/domain/Zone";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { NotFound } from "@loft/domain/error";
import { EngineId, EngineSessionId } from "@loft/domain/Engine";
import type { UsageByModel } from "@loft/domain/Engine";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import { ProjectId } from "@loft/domain/Project";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import { addUsed } from "@loft/domain/Usage";
import type { Asked, Engine, EngineQuestion } from "@loft/engine/Engine";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type { JustUsed } from "@loft/plugin/server/Spending";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { SideModels } from "../src/asking/SideModels.ts";
import { makeSideModels } from "../src/asking/SideModelsLive.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Engines } from "../src/engines/Engines.ts";
import { SessionStore } from "../src/history/SessionStore.ts";
import type { Session } from "../src/history/SessionStore.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { PluginRegistry, makePluginRegistry } from "../src/registry/PluginRegistry.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { Projects } from "../src/projects/Projects.ts";

const ROWING = EngineId.make("rowing");
const SAILING = EngineId.make("sailing");
const [DEAR, CHEAP, OTHERS, SAILED] = ["pier/dear", "pier/cheap", "quay/small", "sea/echo"].map((id) =>
  ModelId.make(id),
) as [ModelId, ModelId, ModelId, ModelId];
const PROJECT = ProjectId.make("00000000-0000-4000-8000-000000000001");
const THREAD = ThreadId.make("00000000-0000-4000-8000-000000000002");
const PROFILE = ProfileId.make("00000000-0000-4000-8000-000000000003");

const modelOf = (id: ModelId, input: number | null, engine = ROWING): Model => ({
  id,
  engine,
  name: id,
  vendor: "",
  provider: "",
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: {
    ...NOTHING_KNOWN,
    window: 200_000,
    price: input === null ? null : { input, output: input, cacheRead: input, cacheWrite: input, tiers: [] },
  },
});
const usedOf = (model: ModelId, output: number): UsageByModel => ({
  [model]: { input: 1, output, cacheRead: 0, cacheWrite: 0, cost: 0.5 },
});

/** Two providers on an engine that answers at once, and one on an engine that only has sessions. */
const begun = Effect.gen(function* () {
  /** What the settings of the project say. */
  const says: { settings: Settings } = { settings: {} };
  const offers = { models: [modelOf(DEAR, 50), modelOf(CHEAP, 2), modelOf(OTHERS, 1), modelOf(SAILED, null, SAILING)] };
  const asked: Array<EngineQuestion> = [];
  const answers: { next: Effect.Effect<Asked> } = { next: Effect.succeed({ text: " hi ", used: usedOf(CHEAP, 2) }) };
  const gone = yield* Deferred.make<void>();
  const kept = new Map();
  const simple = makeSimpleEngine({ id: SAILING, store: kept });
  const engines: ReadonlyArray<Engine> = [
    {
      ...makeSimpleEngine({ id: ROWING, store: new Map() }),
      ask: (question) =>
        Effect.suspend(() => {
          asked.push(question);
          return answers.next;
        }),
    },
    simple,
  ];
  const threads = new Map([[THREAD, { projectId: PROJECT, model: DEAR, used: {} as UsageByModel }]]);
  const sessions = new Map<EngineSessionId, Session>();
  const spent: Array<JustUsed> = [];

  const settings = Effect.sync(() =>
    resolve(layersOf({}, undefined, [{ id: PROJECT, name: "Harbour", settings: says.settings }])),
  );
  const around = Layer.mergeAll(
    WithoutDatabase,
    Layer.mock(SessionStore, {
      addAside: (engine) =>
        Effect.sync(() => {
          const id = EngineSessionId.make(crypto.randomUUID());
          const session: Session = {
            id,
            threadId: null,
            branchId: null,
            engine,
            native: null,
            seen: 0,
            told: 0,
            began: 0,
            missed: [],
            isLost: false,
            owes: false,
          };
          sessions.set(id, session);
          return id;
        }),
      get: (id) => Effect.sync(() => sessions.get(id)),
      setNative: (id, native) =>
        Effect.sync(() => {
          const one = sessions.get(id);
          if (one !== undefined) {
            sessions.set(id, { ...one, native });
          }
        }),
      remove: (id) => Effect.sync(() => void sessions.delete(id)),
    }),
    Layer.mock(ThreadStore, {
      get: (id) =>
        Effect.sync(() => {
          const one = threads.get(id);
          return one === undefined ? undefined : threadOf(id, { projectId: one.projectId, model: one.model });
        }),
      meta: (id) =>
        Effect.sync(() => {
          const one = threads.get(id);
          return one === undefined ? undefined : threadOf(id, { projectId: one.projectId, model: one.model });
        }),
      addSideUse: (id, used) =>
        Effect.sync(() => {
          const one = threads.get(id);
          if (one !== undefined) {
            threads.set(id, { ...one, used: addUsed(one.used, used) });
          }
          return one?.projectId;
        }),
    }),
    Layer.mock(Engines, {
      models: Effect.sync(() => offers.models),
      allowed: () => Effect.sync(() => offers.models),
      offering: (_settings, id) => Effect.sync(() => offers.models.find((one) => one.id === id)?.engine),
      find: (id) =>
        Effect.sync(() => {
          const engine = engines.find((one) => one.id === id);
          return engine && { engine, readOptions: Effect.succeed, gone: Deferred.await(gone) };
        }),
    }),
    Layer.mock(Projects, {
      equipped: (id) =>
        Effect.map(settings, (resolved) => ({
          own: projectOf(id),
          parents: [],
          environments: [],
          settings: resolved,
          layers: [],
          view: { zoneId: ZoneId.make("a-zone"), words: [], settings: resolved, attached: new Set<string>() },
        })),
    }),
    Layer.mock(Profiles, {
      choose: (chosen) => {
        const plain = { engine: ROWING, context: null, cache: null, profileId: null, setup: null } as const;
        if (typeof chosen === "string") {
          return Effect.succeed({ model: chosen, effort: null, ...plain });
        }
        return chosen.profile === PROFILE
          ? Effect.succeed({
              model: OTHERS,
              effort: "low" as const,
              engine: ROWING,
              context: null,
              cache: null,
              profileId: PROFILE,
              setup: { profile: "Short", compactAt: null, maxSteps: null, options: { temperature: 0.5 } },
            })
          : Effect.fail(new NotFound({ entity: "Profile", id: chosen.profile }));
      },
    }),
    Layer.mock(Catalog, { defaults: Effect.succeed({ settings: {}, presets: [], hasAgents: false }) }),
    Layer.effect(
      PluginRegistry,
      Effect.map(makePluginRegistry(), (registry) => ({
        ...registry,
        spendings: { ...registry.spendings, used: (used) => Effect.sync(() => void spent.push(used)) },
      })),
    ),
  );
  const context = yield* Layer.build(Layer.provide(Layer.effect(SideModels, makeSideModels()), around));
  return {
    models: Context.get(context, SideModels),
    says,
    offers,
    asked,
    answers,
    gone,
    kept,
    threads,
    sessions,
    spent,
  };
});

const TIDES = { name: "tides/model", title: "Tides" };
const HELLO = { task: TIDES, instructions: "Be short", text: "hello" };
const ofProject = { projectId: PROJECT };
const ofThread = { threadId: THREAD };

it.effect("has the cheapest for small things, for a thread only of the provider that it uses", () =>
  Effect.gen(function* () {
    const { models, threads } = yield* begun;
    const small = [
      yield* models.small(ofProject, TIDES),
      yield* models.small(ofThread, TIDES),
      yield* models.small(null, TIDES),
    ];
    expect(small.map((one) => one?.id)).toEqual([OTHERS, CHEAP, OTHERS]);
    threads.clear();
    expect(yield* models.small(ofThread, TIDES)).toBeUndefined();
  }),
);

it.effect("has what settings say for small things, which may be a profile, as long as that is offered", () =>
  Effect.gen(function* () {
    const { asked, models, offers, says } = yield* begun;
    says.settings = { smallModel: DEAR };
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(DEAR);
    says.settings = { smallModel: { profile: PROFILE } };
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(OTHERS);
    yield* models.ask({ of: ofThread, ...HELLO });
    expect(asked).toMatchObject([
      { model: { id: OTHERS }, effort: "low", options: { temperature: 0.5 }, text: "hello" },
    ]);
    offers.models = offers.models.filter(({ id }) => id !== OTHERS);
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(CHEAP);
    says.settings = { smallModel: { profile: ProfileId.make("00000000-0000-4000-8000-000000000009") } };
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(CHEAP);
  }),
);

it.effect("has the model that is said for a task before the small one", () =>
  Effect.gen(function* () {
    const { asked, models, says } = yield* begun;
    says.settings = { smallModel: CHEAP };
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(CHEAP);
    says.settings = { smallModel: CHEAP, pluginOptions: { "tides/model": DEAR } };
    expect((yield* models.small(ofThread, TIDES))?.id).toBe(DEAR);
    expect((yield* models.small(ofThread, { name: "tides/names", title: "Names" }))?.id).toBe(CHEAP);
    yield* models.ask({ of: ofThread, ...HELLO });
    expect(asked).toMatchObject([{ model: { id: DEAR } }]);
  }),
);

const Tide = Schema.Struct({ height: Schema.Finite });
const TIDE = { of: ofThread, task: TIDES, instructions: "How high is it?", text: "at the pier" };

it.effect("takes an answer by a schema from all that a model puts around it", () =>
  Effect.gen(function* () {
    const { answers, models } = yield* begun;
    const saying = (text: string) => {
      answers.next = Effect.succeed({ text, used: {} });
      return Effect.map(models.askFor(Tide, TIDE), ({ answer }) => answer);
    };
    expect([
      yield* saying('{ "height": 1 }'),
      yield* saying('Sure:\n```json\n{ "height": 2 }\n```'),
      yield* saying('I need {height} as in {"height": 9}, so it is {"height": 3}. Good luck!'),
      yield* saying('<think>Is it {"height": 9}?</think>\n[{"height": 4}]'),
    ]).toEqual([{ height: 1 }, { height: 2 }, { height: 3 }, { height: 4 }]);
  }),
);

/** Has the model answer with these, one after the other, each at the same price. */
const saying = ({ answers }: Pick<Effect.Success<typeof begun>, "answers">, ...texts: ReadonlyArray<string>) => {
  const left = [...texts];
  answers.next = Effect.sync(() => ({ text: left.shift() ?? "", used: usedOf(CHEAP, 2) }));
};
const times = (count: number) =>
  Array.from({ length: count }, () => usedOf(CHEAP, 2)).reduce((one, other) => addUsed(one, other));

it.effect("has a model try again with what was wrong with its last answer, and counts each try", () =>
  Effect.gen(function* () {
    const here = yield* begun;
    saying(here, "{'height': 3}", '{ "height": "three" }', '{ "height": 3 }');
    const found = yield* here.models.askFor(Tide, TIDE);
    expect(found).toEqual({ answer: { height: 3 }, used: times(3) });
    expect(here.asked.map(({ text }) => text)).toEqual(Array.from({ length: 3 }, () => "at the pier"));
    expect(here.asked[0]?.instructions).not.toContain("You have answered this before");
    expect(here.asked[1]?.instructions).toContain("There is no JSON object in it.");
    expect(here.asked[2]?.instructions).toContain("height");
    expect(here.asked[2]?.instructions).not.toContain("There is no JSON object in it.");
    expect(here.threads.get(THREAD)?.used).toEqual(times(3));
  }),
);

const isShort = (answer: string) => (answer.length > 12 ? "It is too long." : undefined);

it.effect("does the same with a text that is empty or not what a plugin accepts", () =>
  Effect.gen(function* () {
    const here = yield* begun;
    saying(here, " ", "It is high water at the pier", '{"title": "High water"}');
    const found = yield* here.models.ask({ of: ofThread, ...HELLO, check: isShort });
    expect(found).toEqual({ answer: "High water", used: times(3) });
    expect(here.asked[1]?.instructions).toContain("It was empty.");
    expect(here.asked[2]?.instructions).toContain("It is too long.");
  }),
);

it.effect("gives up after three tries, and says which model failed at what, but nothing of what it said", () =>
  Effect.gen(function* () {
    const here = yield* begun;
    saying(here, "About three metres", "Three", '{ "height": "three" }', '{ "height": 3 }');
    const failed = yield* Effect.flip(here.models.askFor(Tide, TIDE));
    expect(here.asked).toHaveLength(3);
    expect(failed).toMatchObject({ detail: "it gave no usable answer", used: times(3) });
    expect(failed.message).toBe(`Tides: ${CHEAP} didn't respond: it gave no usable answer`);
  }),
);

it.effect("asks nobody any more once whoever waited has stopped, also between two tries", () =>
  Effect.gen(function* () {
    const { answers, asked, models, spent } = yield* begun;
    const isAsked = yield* Deferred.make<void>();
    const goesOn = yield* Deferred.make<void>();
    answers.next = Effect.as(Effect.andThen(Deferred.succeed(isAsked, undefined), Deferred.await(goesOn)), {
      text: "",
      used: usedOf(CHEAP, 2),
    });
    const waiting = yield* Effect.forkChild(models.ask({ of: ofThread, ...HELLO }));
    yield* Deferred.await(isAsked).pipe(waitFor("the first try"));
    // The second try begins, and is stopped.
    answers.next = Effect.never;
    yield* Deferred.succeed(goesOn, undefined);
    yield* Effect.sync(() => asked.length).pipe(waitUntil("the second try", (count) => count === 2));
    yield* Fiber.interrupt(waiting);
    expect(asked).toHaveLength(2);
    expect(spent.map(({ models: one }) => one)).toEqual([usedOf(CHEAP, 2)]);
  }),
);

it.effect("does not ask a model again that did not get to answer: its engine has done that", () =>
  Effect.gen(function* () {
    const { answers, asked, models } = yield* begun;
    answers.next = Effect.succeed({ text: "", used: {}, problem: "it is overloaded" });
    const failed = yield* Effect.flip(models.ask({ of: ofThread, ...HELLO }));
    expect(failed.message).toBe(`Tides: ${CHEAP} didn't respond: it is overloaded`);
    expect(asked).toHaveLength(1);
  }),
);

it.effect("counts a question where it belongs: a thread and its project, a project, or nothing", () =>
  Effect.gen(function* () {
    const { models, spent, threads } = yield* begun;
    const question = { model: CHEAP, ...HELLO };
    const { answer, used } = yield* models.ask({ of: ofThread, ...question });
    yield* models.ask({ of: ofThread, ...question });
    yield* models.ask({ of: ofProject, ...question });
    yield* models.ask({ of: null, ...question });
    const one = usedOf(CHEAP, 2);
    expect([answer, used]).toEqual(["hi", one]);
    expect(threads.get(THREAD)?.used).toEqual(addUsed(one, one));
    expect(spent).toEqual([
      { threadId: THREAD, projectId: PROJECT, models: one },
      { threadId: THREAD, projectId: PROJECT, models: one },
      { threadId: null, projectId: PROJECT, models: one },
      { threadId: null, projectId: null, models: one },
    ]);
  }),
);

it.effect("counts what a model took that did not answer, and nothing for a thread that is gone by then", () =>
  Effect.gen(function* () {
    const { answers, models, spent, threads } = yield* begun;
    const used = usedOf(CHEAP, 7);
    const ask = Effect.flip(models.ask({ of: ofThread, model: CHEAP, ...HELLO }));
    answers.next = Effect.succeed({ text: "", used, problem: "it is tired" });
    const tired = yield* ask;
    answers.next = Effect.sync(() => {
      threads.clear();
      return { text: "hi", used };
    });
    yield* models.ask({ of: ofThread, model: CHEAP, ...HELLO });
    expect(tired).toMatchObject({ model: CHEAP, detail: "it is tired", used });
    expect(spent.map(({ models: one }) => one)).toEqual([used]);
  }),
);

it.effect("tells the model which schema its answer has to fit", () =>
  Effect.gen(function* () {
    const { answers, asked, models } = yield* begun;
    const question = { of: null, model: CHEAP, ...HELLO };
    const text = 'Here it is:\n```json\n{"title":"High water"}\n```';
    answers.next = Effect.succeed({ text, used: usedOf(CHEAP, 2) });
    const { answer } = yield* models.askFor(Schema.Struct({ title: Schema.String }), question);
    expect(answer).toEqual({ title: "High water" });
    // It is told what is wanted, behind what whoever asks says themselves.
    expect(asked[0]?.instructions).toMatch(/^Be short\n[^]*"title"/);
    expect(asked[0]?.schema).toMatchObject({ type: "object", required: ["title"] });
    yield* models.ask(question);
    expect(asked[1]?.schema).toBeUndefined();
  }),
);

it.live("opens a session for a question where the engine has no other way, of which nothing is left", () =>
  Effect.gen(function* () {
    const { kept, models, sessions, spent } = yield* begun;
    const { answer, used } = yield* models.ask({ of: ofProject, model: SAILED, ...HELLO });
    const failed = yield* Effect.flip(models.ask({ of: ofProject, model: SAILED, ...HELLO, text: "refuse?" }));
    expect(answer).toBe("You said: hello");
    expect(Object.values(used)[0]?.output).toBe(3);
    expect(failed.detail).toBe("Not today");
    expect(spent[0]).toEqual({ threadId: null, projectId: PROJECT, models: used });
    expect([sessions.size, kept.size]).toEqual([0, 0]);
  }),
);

it.effect("says why nobody can be asked", () =>
  Effect.gen(function* () {
    const { answers, gone, models, offers, threads } = yield* begun;
    const why = (question: Partial<Parameters<typeof models.ask>[0]>) =>
      Effect.map(Effect.flip(models.ask({ of: ofThread, ...HELLO, ...question })), ({ detail }) => detail);
    const unknown = yield* why({ model: ModelId.make("pier/none") });
    const isAsked = yield* Deferred.make<void>();
    answers.next = Effect.andThen(Deferred.succeed(isAsked, undefined), Effect.never);
    const waiting = yield* Effect.forkChild(why({ model: CHEAP }));
    yield* Deferred.await(isAsked).pipe(waitFor("the question"));
    yield* Deferred.succeed(gone, undefined);
    const turnedOff = yield* Fiber.join(waiting);
    offers.models = [modelOf(DEAR, null)];
    const noneSmall = yield* why({});
    threads.clear();
    expect([unknown, turnedOff, noneSmall, yield* why({ model: DEAR })]).toEqual([
      "nothing that may run it there offers it",
      "what ran it was turned off",
      "there is none for small things there",
      "nothing that may run it there offers it",
    ]);
  }),
);
