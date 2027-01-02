// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EngineId } from "@loft/domain/Engine";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { expect, it } from "@effect/vitest";

import { ThreadStore } from "../src/history/ThreadStore.ts";
import type { AddThread } from "../src/history/ThreadStore.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { forFile } from "./support/forFile.ts";

// Without a server, which would do something with these threads.
const database = await forFile(
  Layer.build(Layer.provideMerge(ThreadStoreLive, Layer.mergeAll(NodeServices.layer, MigratedDatabase))),
);

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const NOBODY = ThreadId.make("00000000-0000-4000-8000-000000000000");
const plain = {
  model: ModelId.make("demo/echo"),
  engine: EngineId.make("pi"),
  effort: null,
  context: null,
  cache: null,
  profileId: null,
  setup: null,
};

const project = Effect.gen(function* () {
  const time = yield* now;
  const sql = yield* SqlClient.SqlClient;
  const [made] =
    yield* sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
      asProjects,
    );
  return yield* Effect.fromNullishOr(made?.id);
});
const add = Effect.fnUntraced(function* (thread: Partial<AddThread> = {}) {
  const store = yield* ThreadStore;
  return yield* store.add({ projectId: yield* project, title: "Tides", startedBy: null, ...plain, ...thread });
});

it.live("keeps all that was said of a thread as it was added", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* ThreadStore;
        const starter = yield* add();
        const projectId = yield* project;
        const setup = {
          profile: "Careful",
          compactAt: null,
          maxSteps: 3,
          handover: "one/way",
          options: { deep: true },
        };
        const startedBy = { threadId: starter, callId: CallId.make("call"), isAwaited: true };
        const id = yield* add({ projectId, title: "Winds", effort: "low", setup, startedBy });
        return {
          ids: { id, projectId, starter },
          shown: yield* store.get(id),
          setup: yield* store.setup(id),
          begun: (yield* store.startedBy(starter)).map((one) => one.id),
          titles: yield* store.titles(projectId),
        };
      }),
      database,
    );
    const { id, projectId, starter } = seen.ids;
    expect(seen.shown).toEqual({
      id,
      projectId,
      title: "Winds",
      model: ModelId.make("demo/echo"),
      engine: "pi",
      effort: "low",
      // The profile itself is not there any more.
      profile: { id: null, name: "Careful" },
      state: "idle",
      unread: false,
      parent: null,
      forkedFrom: null,
      startedBy: { threadId: starter, callId: CallId.make("call"), isAwaited: true },
      closedAt: null,
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
    });
    expect(seen.setup).toEqual({
      setup: { profile: "Careful", compactAt: null, maxSteps: 3, handover: "one/way", options: { deep: true } },
      handover: null,
      handoverOptions: null,
    });
    expect(seen.begun).toEqual([id]);
    expect(seen.titles).toEqual(["Winds"]);
  }),
);

it.live("lists all others where one thread cannot be read, and hides that from nobody who asks for it", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* ThreadStore;
        const sql = yield* SqlClient.SqlClient;
        const [whole, broken] = [yield* add(), yield* add()];
        yield* sql`UPDATE threads SET effort = 'as never before' WHERE id = ${broken}`;
        const listed = new Set((yield* store.list).map(({ id }) => id));
        const found = {
          whole: listed.has(whole),
          broken: listed.has(broken),
          some: (yield* store.some([whole, broken])).map(({ id }) => id),
          get: (yield* Effect.exit(store.get(broken)))._tag,
          all: (yield* Effect.exit(store.all))._tag,
        };
        yield* sql`DELETE FROM threads WHERE id = ${broken}`;
        return { ...found, whole: found.whole, some: found.some.length, after: (yield* Effect.exit(store.all))._tag };
      }),
      database,
    );
    expect(seen).toEqual({ whole: true, broken: false, some: 1, get: "Failure", all: "Failure", after: "Success" });
  }),
);

it.live("keeps threads that began at the same moment in one order, whatever is written of them", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* ThreadStore;
        const sql = yield* SqlClient.SqlClient;
        const ids = yield* Effect.forEach(["one", "two", "three", "four"], (title) => add({ title }));
        yield* sql`UPDATE threads SET created_at = '2020-01-01T00:00:00Z' WHERE id::text = ANY(${ids})`;
        const mine = new Set(ids);
        const orders = Effect.gen(function* () {
          const listed = (yield* store.list).map(({ id }) => id).filter((id) => mine.has(id));
          return [listed, (yield* store.some(ids)).map(({ id }) => id)];
        });
        const before = yield* orders;
        yield* Effect.forEach(before[0]?.slice(0, 2) ?? [], (id) => store.setTitle(id, "Tides"));
        return { ids, orders: [...before, ...(yield* orders)] };
      }),
      database,
    );
    const inOrder = seen.ids.toSorted();
    expect(seen.orders).toEqual([inOrder, inOrder, inOrder, inOrder]);
  }),
);

it.live("counts what models were asked beside a conversation, all of it", () =>
  Effect.gen(function* () {
    const used = { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, cost: 1 };
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* ThreadStore;
        const id = yield* add();
        const { projectId } = yield* Effect.fromNullishOr(yield* store.get(id));
        const counted = [
          yield* store.addSideUse(id, { "demo/echo": used }),
          yield* store.addSideUse(id, { "demo/echo": used, "demo/other": used }),
          yield* store.addSideUse(NOBODY, { "demo/echo": used }),
        ];
        return {
          counted: counted.map((one) => one === projectId),
          isGone: counted[2] === undefined,
          kept: (yield* store.all).kept.find((one) => one.id === id)?.sideUsed,
        };
      }),
      database,
    );
    expect(seen).toEqual({
      counted: [true, true, false],
      isGone: true,
      kept: { "demo/echo": { ...used, input: 20, output: 4, cost: 2 }, "demo/other": used },
    });
  }),
);

it.live("begins another one beside a thread, and a subagent, without what the thread says for a while", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const store = yield* ThreadStore;
        const id = yield* add();
        yield* store.setSettings(id, { settings: { eventWakesPerMinute: 10 }, until: 1_000 });
        yield* store.setSpeechModel(id, ModelId.make("demo/hears"));
        const beside = yield* store.addBeside(id, "Winds");
        const callId = CallId.make("call");
        const child = yield* store.addChild({ parentId: id, callId, title: "helper", choice: undefined });
        const all = yield* store.some([id, beside ?? NOBODY, child ?? NOBODY]);
        return Object.fromEntries(
          all.map(({ title, settings, speechModel }) => [title, { ...settings?.settings, speechModel }]),
        );
      }),
      database,
    );
    expect(seen).toEqual({
      Tides: { eventWakesPerMinute: 10, speechModel: "demo/hears" },
      Winds: { speechModel: "demo/hears" },
      helper: { speechModel: undefined },
    });
  }),
);

it.live("reads lightweight thread metadata with zero subqueries and respects soft-deleted projects", () =>
  Effect.gen(function* () {
    const statements: Array<string> = [];
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* ThreadStore;
        const projectId = yield* project;
        const id = yield* add({ projectId, title: "Meta check", effort: "high" });
        const full = yield* store.get(id);
        const meta = yield* store.meta(id).pipe(
          Effect.provideService(Statement.CurrentTransformer, (statement) =>
            Effect.sync(() => {
              statements.push(statement.compile()[0]);
              return statement;
            }),
          ),
        );
        const missing = yield* store.meta(NOBODY);
        yield* sql`UPDATE projects SET deleted_at = ${yield* now} WHERE id = ${projectId}`;
        const deleted = yield* store.meta(id);
        return { full, meta, missing, deleted };
      }),
      database,
    );
    const full = yield* Effect.fromNullishOr(seen.full);
    const {
      forkedFrom: _forkedFrom,
      held: _held,
      leftCalls: _leftCalls,
      endedCalls: _endedCalls,
      equipment: _equipment,
      ...expectedMeta
    } = full;
    expect(seen.meta).toEqual(expectedMeta);
    expect(seen.missing).toBeUndefined();
    expect(seen.deleted).toBeUndefined();
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toMatch(/left_calls|thread_inbox|thread_equipment|branches/);
  }),
);
