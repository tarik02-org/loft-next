import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "./lines.ts";

const asSizes = rows(Schema.Struct({ context: Schema.Int }));

/**
 * How many tokens the model of a thread had last, with its answer. Nothing before the first one, and since a summary, as
 * nobody knows the size until the model has answered again.
 */
export const makeContextSize = (sql: SqlClient.SqlClient) => {
  const { lineOf, lastOf } = makeLines(sql);
  return (id: Thread.ThreadId): Effect.Effect<number | null> =>
    sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}
      SELECT t.context FROM (${lastOf(sql`items`, sql`o.position`, sql`o.kind IN ('Assistant', 'Compaction')`)}) i
      CROSS JOIN (${lastOf(sql`turns`, sql`o.first_position`, sql`o.context IS NOT NULL`)}) t
      WHERE i.kind <> 'Compaction'
    `.pipe(
      asSizes,
      query,
      Effect.map(([size]) => size?.context ?? null),
      Effect.withSpan("History.contextSize"),
    );
};
