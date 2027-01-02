import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import type { News } from "@loft/domain/Change";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Settings from "@loft/domain/Settings";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { NotFound } from "@loft/domain/error";
import { NO_ZONE } from "@loft/domain/Zones";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeStoredRows } from "../src/blobs/StorageStoreTest.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Changes } from "../src/changes/Changes.ts";
import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { makeMachineRecords } from "../src/environments/MachineRecordsLive.ts";
import { MachineRecords } from "../src/environments/MachineRecords.ts";
import { MachineStore } from "../src/environments/MachineStore.ts";
import { machineStoreTest } from "../src/environments/MachineStoreTest.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { AskedBy } from "../src/machines/AskedBy.ts";
import { makeMachineLimits } from "../src/machines/machineLimits.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { makeMachineTurns } from "../src/events/MachineTurnsLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import { HappeningStore } from "../src/threads/HappeningStore.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { equippedOf } from "./support/equipped.ts";

// Who of the agents that were refused a machine is told that there is one, and when. That they are told so by a real server
// is in `agentsInMachines.test.ts`.

/** So many seconds, one after another: what is woken by one is through before the next. */
const goesBy = (seconds: number) => Effect.repeat(TestClock.adjust("1 second"), { times: seconds - 1 });

const PIER = ProjectId.make("pier");
const FOLDERS = ProviderId.make("folders");
const CELLAR = ProviderId.make("cellar");

/** A project with so many machines awake as `atOnce` says, and agents that were refused one. */
const place = Effect.fnUntraced(function* (atOnce: number) {
  const rows = makeStoredRows();
  const news = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const came = yield* PubSub.unbounded<void>();
  const provider: { away?: string } = {};
  const gone = new Set<ThreadId>();
  const detached = new Set<EnvironmentId>();
  const told: Array<string> = [];
  const templates = new Map<TemplateId, Template>();
  const SIZE = { provider: FOLDERS, cpus: 1, memoryMb: 512 };

  const services = Layer.mergeAll(
    WithoutDatabase,
    Layer.mock(Changes, { server: "here", topics: Stream.fromPubSub(news) }),
    Layer.mock(Catalog, {}),
    Layer.mock(EnvironmentProviders, {
      // SAFETY: only what is said here is asked of it.
      all: Effect.sync(() => [
        { id: FOLDERS, together: { sandboxes: atOnce }, ...provider } as EnvironmentProvider,
        // SAFETY: as above.
        { id: CELLAR, together: { sandboxes: 1 } } as EnvironmentProvider,
      ]),
      changes: Stream.fromPubSub(came),
    }),
    Layer.mock(Projects, {
      settingsIn: () => Effect.sync(() => Settings.resolve(Settings.layersOf({}, undefined, []))),
      settingsOfMany: Effect.succeed(() => Effect.sync(() => Settings.resolve(Settings.layersOf({}, undefined, [])))),
      equipped: () =>
        Effect.sync(() =>
          equippedOf(PIER, {
            environments: [...rows.environments.values()].filter(({ id }) => !detached.has(id)),
          }),
        ),
    }),
    Layer.mock(MachineTemplates, {
      get: (id) =>
        Effect.fromNullishOr(templates.get(id)).pipe(Effect.mapError(() => new NotFound({ entity: "Template", id }))),
    }),
    Layer.mock(Threads, {
      get: (id) =>
        gone.has(id)
          ? Effect.fail(new NotFound({ entity: "Thread", id }))
          : Effect.succeed(threadOf(id, { projectId: PIER })),
      meta: (id) =>
        gone.has(id)
          ? Effect.fail(new NotFound({ entity: "Thread", id }))
          : Effect.succeed(threadOf(id, { projectId: PIER })),
    }),
    Layer.mock(ThreadStore, { takePositions: () => Effect.succeed(1) }),
    Layer.mock(HappeningStore, { add: ({ threadId }) => Effect.sync(() => told.push(threadId) > 0) }),
    Layer.mock(ThreadEvents, { publish: () => Effect.void }),
  ).pipe(
    Layer.provideMerge(Layer.effect(MachineRecords, makeMachineRecords())),
    Layer.provideMerge(machineStoreTest(rows)),
  );
  const context = yield* Layer.build(services);
  const here = Effect.provideContext(context);
  const store = yield* here(MachineStore);
  const { checkLimit } = yield* here(makeMachineLimits());

  const machine = Effect.fnUntraced(function* (name: string, state: "hot" | "cold", on = FOLDERS) {
    const id = EnvironmentId.make(name);
    rows.environments.set(id, { id, name, target: { _tag: "Local" }, zones: NO_ZONE });
    const spec = {
      provider: on,
      image: "",
      cpus: 1,
      memoryMb: 512,
      setup: "",
      folders: ["~/work"] as const,
      retention: {},
    };
    yield* store.add({ id, spec, projectId: PIER, kept: false, by: undefined });
    yield* store.change(id, () => ({ state, wanted: state }));
    return id;
  });
  return {
    told,
    gone,
    detached,
    machine,
    begins: here(makeMachineTurns()),
    /** As `begins`, with agents whose calls wait to create one: each that has its turn is in `told`. */
    beginsWithCalls: here(makeMachineTurns(undefined, ({ threadId }) => Effect.sync(() => told.push(threadId) > 0))),
    /** A call waits for one of a template that was of `FOLDERS` then, and is `on` another server by now. */
    creates: (name: string, on = FOLDERS) => {
      const templateId = TemplateId.make(name);
      const size = { image: "debian", cpus: 1, memoryMb: 512, setup: "", folders: ["~/work"] as const, retention: {} };
      templates.set(templateId, {
        id: templateId,
        name: TemplateName.make(name),
        zones: NO_ZONE,
        ...size,
        provider: on,
      });
      const by = { threadId: ThreadId.make(name), callId: CallId.make("a") };
      return Effect.andThen(store.queueCreation(by, { templateId, provider: FOLDERS }, PIER), goesBy(1));
    },
    /** It is saving its memory. */
    leaves: (id: EnvironmentId) =>
      Effect.andThen(
        store.change(id, () => ({ wanted: "cold", leaving: "stopping" })),
        PubSub.publish(news, ["machines"]),
      ),
    sleeps: (id: EnvironmentId) =>
      Effect.andThen(
        store.change(id, () => ({ state: "cold", wanted: "cold" })),
        PubSub.publish(news, ["machines"]),
      ),
    wakes: (id: EnvironmentId) => store.change(id, () => ({ state: "hot", wanted: "hot" })),
    /** An agent is refused one, and a moment goes by. */
    refused: (name: string, environmentId: EnvironmentId | null = null) =>
      store
        .wait({ threadId: ThreadId.make(name), environmentId, projectId: PIER, provider: FOLDERS, ceiling: null })
        .pipe(Effect.andThen(goesBy(1))),
    comes: (name: string) => store.endWait(ThreadId.make(name)),
    waits: Effect.map(store.waits, (all) => all.map(({ threadId }) => threadId)),
    /** Whether an agent gets one more now, or a person. */
    mayHave: (name?: string) =>
      checkLimit({ projectId: PIER, zones: NO_ZONE, spec: SIZE }).pipe(
        Effect.provideService(
          AskedBy,
          name === undefined ? undefined : { threadId: ThreadId.make(name), callId: CallId.make("a") },
        ),
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
    isAway: (why?: string) =>
      Effect.suspend(() => {
        delete provider.away;
        Object.assign(provider, why === undefined ? {} : { away: why });
        return PubSub.publish(came, undefined);
      }),
  };
});

it.effect("gives a free place to who was refused first, and keeps it from others until that one has come", () =>
  Effect.gen(function* () {
    const { told, begins, machine, sleeps, refused, comes, mayHave } = yield* place(1);
    const box = yield* machine("box", "hot");
    yield* begins;
    yield* refused("first");
    yield* refused("second");
    yield* goesBy(120);
    expect(told).toEqual([]);
    yield* sleeps(box);
    expect(yield* mayHave("third")).toBe(false);
    yield* goesBy(120);
    expect(told).toEqual(["first"]);
    expect([yield* mayHave("second"), yield* mayHave("third"), yield* mayHave("first")]).toEqual([false, false, true]);
    // Nobody is in the way of the person.
    expect(yield* mayHave()).toBe(true);
    yield* comes("first");
    yield* goesBy(120);
    expect(told).toEqual(["first", "second"]);
  }).pipe(Effect.scoped),
);

it.effect("gives a place only once who had it sleeps, as its memory is taken until then", () =>
  Effect.gen(function* () {
    const { told, begins, machine, leaves, sleeps, refused } = yield* place(1);
    const box = yield* machine("box", "hot");
    yield* begins;
    yield* refused("first");
    yield* leaves(box);
    yield* goesBy(120);
    expect(told).toEqual([]);
    yield* sleeps(box);
    yield* goesBy(120);
    expect(told).toEqual(["first"]);
  }).pipe(Effect.scoped),
);

it.effect("looks for a place where a template makes them by now, and keeps nobody waiting for where it did", () =>
  Effect.gen(function* () {
    const { told, beginsWithCalls, machine, creates } = yield* place(1);
    yield* machine("full", "hot", CELLAR);
    yield* creates("moved", CELLAR);
    yield* creates("stayed");
    yield* beginsWithCalls;
    yield* goesBy(60);
    expect(new Set(told)).toEqual(new Set(["stayed"]));
  }).pipe(Effect.scoped),
);

it.effect("goes on to the next one if who was told does not come", () =>
  Effect.gen(function* () {
    const { told, begins, refused, waits } = yield* place(1);
    yield* refused("first");
    yield* refused("second");
    yield* begins;
    yield* goesBy(240);
    expect(told).toEqual(["first"]);
    yield* goesBy(180);
    expect(told).toEqual(["first", "second"]);
    expect(yield* waits).toEqual(["second"]);
  }).pipe(Effect.scoped),
);

it.effect("tells one after another that a server is back, and none before", () =>
  Effect.gen(function* () {
    const { told, begins, machine, refused, isAway } = yield* place(3);
    yield* isAway("It has not called");
    yield* begins;
    for (const name of ["first", "second", "third"]) {
      yield* refused(name, yield* machine(`box-of-${name}`, "cold"));
    }
    yield* goesBy(600);
    expect(told).toEqual([]);
    yield* isAway();
    yield* goesBy(14);
    expect(told).toEqual([]);
    yield* goesBy(2);
    expect(told).toEqual(["first"]);
    yield* goesBy(15);
    expect(told).toEqual(["first", "second"]);
    yield* goesBy(60);
    expect(told).toEqual(["first", "second", "third"]);
  }).pipe(Effect.scoped),
);

it.effect("needs no place for one that is awake already", () =>
  Effect.gen(function* () {
    const { told, begins, machine, refused, isAway } = yield* place(1);
    const box = yield* machine("box", "hot");
    yield* isAway("It has not called");
    yield* begins;
    yield* refused("first", box);
    yield* isAway();
    yield* goesBy(60);
    expect(told).toEqual(["first"]);
  }).pipe(Effect.scoped),
);

it.effect("tells nobody for whom it does not matter any more, and holds no place for them", () =>
  Effect.gen(function* () {
    const { told, gone, detached, begins, machine, refused, waits } = yield* place(1);
    const box = yield* machine("box", "cold");
    yield* refused("deleted");
    yield* refused("without it", box);
    yield* refused("third");
    gone.add(ThreadId.make("deleted"));
    detached.add(box);
    yield* begins;
    yield* goesBy(120);
    expect(told).toEqual(["third"]);
    expect(yield* waits).toEqual(["third"]);
  }).pipe(Effect.scoped),
);
