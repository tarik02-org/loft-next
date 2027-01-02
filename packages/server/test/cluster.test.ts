// @module-tag slow
// @module-tag database

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { databaseNow } from "@loft/database/time";
import { fromPieces } from "@loft/domain/LivePiece";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { tlsFiles } from "./support/clusterTls.ts";
import { freePort } from "./support/localServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process } from "./support/loft/spawnedServer.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";

const idle = (server: Process, threadId: ThreadId) =>
  server.loft["threads.list"]().pipe(
    waitUntil(`thread ${threadId} to rest`, (rows) => rows.some((row) => row.id === threadId && row.state === "idle")),
  );

const send = (server: Process, threadId: ThreadId, text: string) =>
  server.loft["threads.send"]({ threadId, message: { text, attachmentIds: [] } });

// A frozen process, unlike a dead one, keeps its old writer and can try to commit after takeover.
it.live.skipIf(process.platform !== "linux")(
  "serves a thread through another node and takes over its unfinished work",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const b = yield* makeSpawned({
        ...WITH_LOCAL,
        LOFT_DEMO: "true",
        LOFT_DEMO_PACE: "500",
        LOFT_HOST: "127.0.0.1",
        LOFT_ORIGIN: `http://127.0.0.1:${yield* freePort}`,
        ...(yield* tlsFiles),
        LOFT_CLUSTER_HOST: "127.0.0.1",
        LOFT_CLUSTER_PORT: String(yield* freePort),
      });

      yield* b.start;

      const zones = onlyIn(...(yield* b.loft["zones.list"]()).map(({ id }) => id));
      const local = yield* localAs(b.loft, { name: "studio", zones });

      const begin = Effect.fnUntraced(function* (server: Process, text: string) {
        return (yield* server.loft["threads.start"]({
          place: { parentId: null, environmentIds: [local.id] },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text, attachmentIds: [] },
        })).id;
      });

      const leaseOf = (id: ThreadId) =>
        b.onDatabase(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [lease] = yield* sql<{
              holder: string;
              epoch: string;
            }>`SELECT holder, epoch::text FROM thread_leases WHERE thread_id = ${id}`;
            return yield* Effect.fromNullishOr(lease);
          }),
        );

      const holder = (id: ThreadId) => Effect.map(leaseOf(id), (lease) => lease.holder);

      const first = yield* begin(b, "= first");
      yield* idle(b, first);
      const owner = yield* holder(first);

      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${dir}/data`);
      yield* fs.copyFile(`${b.dir}/data/secrets.key`, `${dir}/data/secrets.key`);
      const a = yield* b.besideWith({ LOFT_CLUSTER_PORT: String(yield* freePort) }, dir);
      yield* a.start;

      const joined = b
        .onDatabase(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            return yield* sql`
              SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted AND objsubid = 2
                AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              GROUP BY pid HAVING count(*) > 1
            `;
          }),
        )
        .pipe(waitUntil("both runners to hold shards", (sessions) => sessions.length === 2));
      yield* joined;

      const key = { provider: "north", model: null };
      const issue = { ...key, reason: "auth", failures: 1, state: "auth_broken", until: null };
      const circuits = JSON.stringify([{ _tag: "Provider", issue }]);
      yield* b.onDatabase(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`UPDATE provider_health SET circuits = ${circuits}::jsonb WHERE singleton`,
        ),
      );
      expect(yield* b.loft["providers.health"]()).toEqual([issue]);
      yield* a.loft["providers.resetHealth"](key);
      expect(yield* b.loft["providers.health"]()).toEqual([]);

      // The old runner died before handing the probe to the model. Its reservation outlives the thread lease.
      const model = "demo/echo";
      const probe = JSON.stringify([
        {
          _tag: "Model",
          model,
          probing: first,
          issue: { provider: "demo", model, reason: "overloaded", failures: 1, state: "cooling", until: 0 },
          active: [{ id: "orphan", owner: "gone", expires: 0 }],
        },
      ]);
      yield* b.onDatabase(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            UPDATE provider_health SET circuits = jsonb_set(${probe}::jsonb, '{0,active,0,expires}',
              to_jsonb(extract(epoch FROM ${databaseNow}) * 1000 + 3000)) WHERE singleton
          `,
        ),
      );
      yield* send(a, first, "= recovered");
      yield* idle(a, first);
      expect((yield* a.items(first)).at(-1)?.content).toMatchObject({
        _tag: "Assistant",
        text: "recovered",
        error: null,
      });

      // The server chooses thread IDs. Find both owners without copying the cluster's hash function.
      const claims = Effect.forEach(
        [a, b, a, b],
        (server) =>
          Effect.gen(function* () {
            const id = yield* begin(server, "= second");
            yield* idle(server, id);
            return { id, heldBy: yield* holder(id) };
          }),
        { concurrency: "unbounded" },
      );
      const split = yield* claims.pipe(
        waitUntil(
          "both nodes to run threads concurrently",
          (rows) => rows.some(({ heldBy }) => heldBy === owner) && rows.some(({ heldBy }) => heldBy !== owner),
        ),
      );
      const { id: threadId } = yield* Effect.fromNullishOr(split.find(({ heldBy }) => heldBy === owner));
      const { heldBy: successor } = yield* Effect.fromNullishOr(split.find(({ heldBy }) => heldBy !== owner));

      const watching = yield* Latch.make();
      const told = yield* a.loft["changes.watch"]().pipe(
        Stream.tap(() => watching.open),
        Stream.drop(1),
        Stream.filter((batch) =>
          batch.some((news) => !Predicate.isString(news) && news.topic === "threads" && news.ids.includes(threadId)),
        ),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
        Effect.forkChild,
      );
      yield* watching.await;
      const speak = yield* Effect.cached(send(b, threadId, `= ${"pears ".repeat(3000)}`));
      yield* a.loft["threads.events"]({ threadId, after: null }).pipe(
        fromPieces,
        Stream.tap((event) => (event._tag === "State" ? speak : Effect.void)),
        Stream.filter((event) => event._tag === "Live" && (event.live.partial?.text.length ?? 0) >= 100),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      yield* Fiber.join(told);
      expect(yield* holder(threadId)).toBe(owner);
      yield* a.loft["threads.stop"]({ threadId });

      yield* idle(a, threadId);
      const stopped = yield* a.items(threadId);
      expect(stopped.at(-1)?.content).toMatchObject({ _tag: "Assistant", stopped: true });

      yield* a.loft["threads.goOn"]({ threadId });

      yield* idle(a, threadId);
      const continued = yield* a.items(threadId);
      expect(continued.length).toBeGreaterThan(stopped.length);
      expect(continued.at(-1)?.content).toMatchObject({ _tag: "Assistant", error: null });

      const words = "quinces ".repeat(1000).trim();
      yield* send(a, threadId, `= ${words}`);
      yield* a.writes(threadId, 100);
      const previous = yield* leaseOf(threadId);
      expect(previous.holder).toBe(owner);

      const interrupted = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => process.kill(b.pid(), "SIGSTOP")),
            () => Effect.sync(() => process.kill(b.pid(), "SIGCONT")),
          );
          yield* holder(threadId).pipe(waitUntil("A to take over B's expired lease", (heldBy) => heldBy === successor));
          yield* idle(a, threadId);
          const items = yield* a.items(threadId);
          // By itself, and without what was cut off.
          expect(items.slice(-4).map(({ content }) => content)).toMatchObject([
            { _tag: "User" },
            { _tag: "Failure", goesOn: true },
            { _tag: "Restart" },
            { _tag: "Assistant", error: null },
          ]);

          return items;
        }),
      );

      yield* b.health.pipe(waitUntil("the paused server to answer again", (response) => response?.status === 200));
      yield* joined;
      const remote = Effect.gen(function* () {
        const id = yield* begin(a, "= remote");
        yield* idle(a, id);
        return (yield* holder(id)) === successor ? undefined : id;
      }).pipe(waitUntil("B to run a new thread", (id) => id !== undefined));
      const work = yield* remote;
      expect(yield* leaseOf(threadId)).toEqual({ holder: successor, epoch: String(BigInt(previous.epoch) + 1n) });
      expect(yield* b.items(threadId)).toEqual(interrupted);

      const log = `${b.dir}/started`;
      const go = `${b.dir}/go`;
      const command = `echo begun >> ${log}; ${untilMade(go)}; echo finished`;
      yield* send(a, work, call("bash", { command, background: true }));

      yield* linesIn(log, 1);
      yield* idle(a, work);
      expect(yield* holder(work)).toBe(owner);

      yield* b.kill(null);
      yield* make(go);
      yield* holder(work).pipe(waitUntil("A to recover the command", (heldBy) => heldBy === successor));
      const done = yield* a
        .items(work)
        .pipe(
          waitUntil(
            "the command to wake its agent",
            (items) =>
              items.some(({ content }) => content._tag === "Outcome") && items.at(-1)?.content._tag === "Assistant",
          ),
        );
      expect(done.filter(({ content }) => content._tag === "Outcome").map(({ content }) => content)).toMatchObject([
        { state: "done", text: expect.stringContaining("finished") },
      ]);

      yield* b.start;
      yield* joined;
      yield* remote;
      yield* send(b, threadId, "= last");
      yield* idle(a, threadId);

      const finished = yield* b.items(threadId);
      expect(finished.slice(0, interrupted.length)).toEqual(interrupted);
      expect(finished.slice(interrupted.length).map(({ content }) => content)).toMatchObject([
        { _tag: "User" },
        { _tag: "Assistant", text: "last", error: null },
      ]);
      expect(yield* linesIn(log, 1)).toBe(1);
    }).pipe(Effect.provide(NodeServices.layer)),
  4 * LONGEST_START,
);
