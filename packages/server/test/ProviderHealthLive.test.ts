// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { modelIdOf } from "@loft/domain/Model";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeThreadStore } from "../src/history/ThreadStoreLive.ts";
import { makeAskInOrder } from "../src/providers/askInOrder.ts";
import { ProviderHealth } from "../src/providers/ProviderHealth.ts";
import { ProviderHealthLive } from "../src/providers/ProviderHealthLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

/** As one of several servers has it. */
const start = Effect.provide(
  ProviderHealth,
  ProviderHealthLive.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_CLUSTER_PORT: "3010" }))),
  ),
);

it.effect("has a model well again on all servers once it answers one that had no other left", () =>
  Effect.gen(function* () {
    const model = { id: modelIdOf("north", "hears"), name: "Hears" };
    const first = yield* start;
    const second = yield* start;
    const attempt = yield* first.reserve(model.id, "a recording");
    if (attempt._tag !== "Reserved") {
      return expect.unreachable("Expected a reservation");
    }
    yield* attempt.failed("quota");
    expect(yield* second.blocked(model.id)).toMatchObject({ reason: "quota" });

    const askInOrder = yield* makeAskInOrder().pipe(Effect.provideService(ProviderHealth, second));
    expect(yield* askInOrder([model], () => Effect.succeed("words"))).toBe("words");
    expect(yield* first.blocked(model.id)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide([MigratedDatabase, NodeCrypto.layer])),
);

it.effect("shares one probe across connections and rolls a reset back with the wait", () =>
  Effect.gen(function* () {
    const model = modelIdOf("north", "a/b");
    const key = { provider: "north", model };

    const sql = yield* SqlClient.SqlClient;
    const id = yield* threadRow(sql);
    const store = yield* makeThreadStore();
    const first = yield* start;
    const second = yield* start;
    const attempt = yield* first.reserve(model, id);
    if (attempt._tag !== "Reserved") {
      return expect.unreachable("Expected a reservation");
    }

    yield* attempt.failed("overloaded", { retryAfter: 60_000 });
    expect(yield* second.blocked(model)).toMatchObject({ reason: "overloaded" });

    expect(yield* first.blocked(model)).toMatchObject({ state: "cooling" });

    yield* sql`UPDATE provider_health SET circuits = jsonb_set(circuits, '{0,issue,until}', '0')`;

    const race = yield* Effect.all([first.reserve(model, id), second.reserve(model, id)], { concurrency: 2 });
    const probes = race.filter((one) => one._tag === "Reserved");
    expect(probes).toHaveLength(1);
    const successor = yield* start;
    expect(yield* successor.blocked(model)).toMatchObject({ state: "half_open" });
    expect(yield* successor.reserve(model, id)).toMatchObject({ _tag: "Blocked", previousOwner: true });

    yield* sql`UPDATE provider_health SET circuits = jsonb_set(circuits, '{0,active,0,expires}', '0')`;
    const replacement = yield* successor.reserve(model, id);
    if (replacement._tag !== "Reserved") {
      return expect.unreachable("Expected a replacement probe");
    }
    for (const probe of probes) {
      expect(yield* probe.failed("auth")).toBeUndefined();
    }
    expect(yield* replacement.failed("overloaded")).toMatchObject({ failures: 2 });

    const until = (yield* second.blocked(model))?.until ?? 0;
    yield* store.setPendingFailover(id, {
      id: "waiting",
      model,
      target: modelIdOf("west", "b"),
      profileId: null,
      name: "B",
      reason: "overloaded",
      until,
      deadline: 500,
      phase: "waiting",
      trace: [],
      blocked: true,
    });

    const reset = Effect.gen(function* () {
      yield* store.lockFailovers(key.provider);
      yield* store.resetFailovers(key, 100);
      return yield* second.resetWithWaits(key);
    });

    const wait = Effect.map(store.workOf(id), (work) => work.pendingFailover?.until);
    const changed = yield* Deferred.make<void>();
    const checked = yield* Deferred.make<void>();
    const rollback = sql
      .withTransaction(
        Effect.gen(function* () {
          yield* Effect.asVoid(reset);
          expect(yield* wait).toBe(100);
          expect(yield* second.list).toEqual([]);
          yield* Deferred.succeed(changed, undefined);
          yield* Deferred.await(checked);
          return yield* Effect.fail("rollback");
        }),
      )
      .pipe(Effect.flip);
    const observe = Effect.gen(function* () {
      yield* Deferred.await(changed);
      expect(yield* wait).toBe(until);
      expect(yield* first.blocked(model)).toMatchObject({ failures: 2 });

      yield* Deferred.succeed(checked, undefined);
    });

    yield* Effect.all([rollback, observe], { concurrency: 2 });
    expect(yield* wait).toBe(until);
    expect(yield* second.blocked(model)).toMatchObject({ failures: 2 });

    yield* Effect.flatten(sql.withTransaction(reset));
    expect(yield* wait).toBe(100);
    expect(yield* first.list).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(MigratedDatabase)),
);
