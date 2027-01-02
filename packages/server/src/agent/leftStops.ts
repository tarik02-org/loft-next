import { inserted, query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AgentSession } from "./AgentSessions.ts";

/** Of those in `thread_orders`, one that no server does as an order: it waits for the next session of its thread. */
const STOPPED = "Stopped";
/** Whether a row there is an order to be done now. */
export const isOrder = Effect.map(SqlClient.SqlClient, (sql) => sql`what->>'_tag' <> ${STOPPED}`);

const asIds = rows(Schema.Struct({ id: Schema.String }));

/** A stop between two tries to open a session, or as the server stops, waits for whoever opens the next one. */
export const makeLeftStops = Effect.fn("makeLeftStops")(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The session may have heard the stop, but not written the end of the turn yet.
  const acknowledge = (id: Thread.ThreadId, orders: ReadonlyArray<string>) =>
    Effect.asVoid(
      query(sql`
        DELETE FROM thread_orders WHERE thread_id = ${id} AND id = ANY(${orders}::bigint[])
          AND NOT EXISTS (
            SELECT 1 FROM branches b JOIN turns t ON t.branch_id = b.id
            WHERE b.thread_id = ${id} AND b.is_current AND t.state = 'running'
          )
      `),
    );

  const leave = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const order = yield* query(
      sql`
        INSERT INTO thread_orders (thread_id, what, created_at)
        VALUES (${id}, jsonb_build_object('_tag', ${STOPPED}::text), ${yield* now}) RETURNING id::text
      `.pipe(asIds, inserted),
    );
    return order.id;
  });

  /** Under the delivery permit: no other run may start a new turn between reading the stop and acting on it. */
  const obey = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    session: Pick<AgentSession, "stop" | "recovery" | "lease">,
  ) {
    const orders = yield* query(
      sql`
        SELECT id::text FROM thread_orders WHERE thread_id = ${id} AND what->>'_tag' = ${STOPPED}
      `.pipe(asIds),
    );
    if (orders.length === 0) {
      return false;
    }
    yield* session.lease.check;
    yield* session.stop;
    yield* session.recovery;
    const ids = orders.map((order) => order.id);
    yield* session.lease.guarded(acknowledge(id, ids));
    return true;
  });

  return { leave, acknowledge, obey };
});
