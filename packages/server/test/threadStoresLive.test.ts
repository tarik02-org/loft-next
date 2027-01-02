// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { SubscriptionId } from "@loft/domain/Subscription";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SpokenStoreLive } from "../src/history/SpokenStoreLive.ts";
import { ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { HappeningStoreLive } from "../src/threads/HappeningStoreLive.ts";
import { ThreadGround, threadStoresContract } from "./support/contracts/threadStores.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { projectRow } from "./support/loft/threadRow.ts";

const asIds = rows(Schema.Struct({ id: SubscriptionId }));

const Ground = Layer.effect(
  ThreadGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: projectRow(sql),
    subscription: (id, note) =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO subscriptions (thread_id, server, event, arguments, note, state_at, created_at) VALUES (${id}, 'sea', 'tide', '{}', ${note}, ${time}, ${time})
          RETURNING id::text
        `.pipe(
          asIds,
          inserted,
          Effect.map((row) => row.id),
          query,
        ),
      ),
    runs: (id, script) =>
      sql`INSERT INTO scripts (thread_id, call_id, start) VALUES (${id}, ${script}, '{}')`.pipe(Effect.asVoid, query),
  })),
);

threadStoresContract(
  Layer.provide(
    Layer.mergeAll(ThreadStoreLive, ThreadInboxLive, SpokenStoreLive, HappeningStoreLive, Ground),
    MigratedDatabase,
  ),
);
