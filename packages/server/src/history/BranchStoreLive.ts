import { BranchId, MESSAGE_KINDS } from "@loft/domain/Thread";
import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { BranchStore, OwnBranch, ShownOn, Step, StoredBranch } from "./BranchStore.ts";
import { collect } from "./collect.ts";
import { makeLines } from "./lines.ts";

const asBranches = rows(StoredBranch);
const asIds = rows(Schema.Struct({ id: BranchId }));
const asOwn = rows(OwnBranch);
const asSteps = rows(Step);
const asShownOn = rows(ShownOn);
/** What is said, and not only noted. */
const SAID = [...MESSAGE_KINDS, "Assistant", "ToolResult"];
const asPlaces = rows(Schema.Struct({ at: Schema.NullOr(Schema.Int) }));

export const makeBranchStore = Effect.fn("makeBranchStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { isShown, line, lineOf, visible } = makeLines(sql);
  const shownItems = visible(sql`items`, sql`o.position`);

  /** For each branch of a thread, as `start`, all that it runs through. */
  const way = (id: ThreadId) => sql`
    way AS (
      SELECT b.id AS start, b.id, b.parent_id, b.forked_at, NULL::bigint AS upper
      FROM branches b WHERE b.thread_id = ${uuid(id)}
      UNION ALL
      SELECT w.start, b.id, b.parent_id, b.forked_at, least(w.forked_at, w.upper)
      FROM way w JOIN branches b ON b.id = w.parent_id
    )
  `;

  const all = sql`
    SELECT id::text, thread_id::text AS "threadId", is_current AS "isCurrent", parent_id::text AS "parentId",
      forked_at::float8 AS "forkedAt"
    FROM branches ORDER BY created_at, id
  `.pipe(asBranches);

  const current = Effect.fn("BranchStore.current")((id: ThreadId) =>
    Effect.map(
      asIds(sql`SELECT id::text FROM branches WHERE thread_id = ${uuid(id)} AND is_current`),
      ([branch]) => branch?.id,
    ),
  );

  const add: BranchStore["Service"]["add"] = Effect.fn("BranchStore.add")(function* (id, from) {
    const time = yield* now;
    yield* sql`
      INSERT INTO branches (thread_id, is_current, parent_id, forked_at, created_at, shown_at)
      VALUES (${id}, true, ${from?.branchId ?? null}, ${from?.at ?? null}, ${time}, ${time})
    `;
  });

  const leave = Effect.fn("BranchStore.leave")((id: ThreadId) =>
    Effect.map(
      asIds(sql`
        UPDATE branches SET is_current = false WHERE thread_id = ${uuid(id)} AND is_current RETURNING id::text
      `),
      ([branch]) => branch?.id,
    ),
  );

  const show = Effect.fn("BranchStore.show")(function* (id: ThreadId, branchId: BranchId) {
    const found = yield* sql`SELECT 1 FROM branches WHERE id = ${uuid(branchId)} AND thread_id = ${uuid(id)}`;
    if (found.length === 0) {
      return false;
    }
    yield* sql`UPDATE branches SET is_current = false WHERE thread_id = ${uuid(id)} AND is_current`;
    yield* sql`UPDATE branches SET is_current = true, shown_at = ${yield* now} WHERE id = ${uuid(branchId)}`;
    return true;
  }, sql.withTransaction);

  const ofThread = Effect.fn("BranchStore.ofThread")((id: ThreadId) =>
    sql`
      SELECT b.id::text, b.is_current AS "isCurrent",
        CASE WHEN p.thread_id = b.thread_id THEN b.forked_at::float8 END AS after, (
          WITH RECURSIVE ${line(sql`b.id = p.id`)}
          SELECT l.branch_id::text FROM ${shownItems} WHERE o.position = b.forked_at
        ) AS "saidOn",
        coalesce((
          SELECT i.kind = 'Compaction' FROM items i
          WHERE i.branch_id = b.parent_id AND i.position > b.forked_at ORDER BY i.position LIMIT 1
        ), false) AS "leftSummary",
        NOT EXISTS (
          SELECT 1 FROM items i WHERE i.branch_id = b.id AND i.kind = ANY(${[...SAID, "Compaction"]}::text[])
        ) AS "isEmpty",
        (row_number() OVER (ORDER BY b.is_current DESC, b.shown_at DESC, b.id))::int AS rank
      FROM branches b LEFT JOIN branches p ON p.id = b.parent_id
      WHERE b.thread_id = ${uuid(id)} ORDER BY b.created_at, b.id
    `.pipe(asOwn),
  );

  const steps = Effect.fn("BranchStore.steps")((id: ThreadId) =>
    sql`
      WITH RECURSIVE ${way(id)}
      SELECT start::text AS "from", id::text AS through, upper::float8 AS upper FROM way
    `.pipe(asSteps),
  );

  const showing = Effect.fn("BranchStore.showing")((id: ThreadId, position: number) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${way(id)}
        SELECT b.id::text AS "branchId", b.is_current AS "isCurrent", i.branch_id::text AS "saidOn"
        FROM way w
        JOIN items i ON i.branch_id = w.id AND i.position = ${position} AND ${isShown(sql`i.position`, sql`w`)}
        JOIN branches b ON b.id = w.start ORDER BY b.is_current DESC, b.shown_at DESC, b.id LIMIT 1
      `.pipe(asShownOn),
      ([found]) => found,
    ),
  );

  const beginningOf = Effect.fn("BranchStore.beginningOf")((id: ThreadId, position: number) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}, own AS (
          SELECT o.branch_id FROM ${shownItems} WHERE o.position = ${position}
        )
        SELECT (CASE WHEN EXISTS (
          SELECT 1 FROM items i WHERE i.branch_id = (SELECT w.branch_id FROM own w) AND i.position < ${position}
            AND i.kind = ANY(${SAID}::text[])
        ) THEN (
          -- The engine had them and the message as one, and loses them with it. The new version brings instructions again.
          SELECT max(o.position) FROM ${shownItems}
          WHERE o.position < ${position} AND o.kind <> 'Instructions' AND o.head->>'wake' IS DISTINCT FROM 'false'
        )
        ELSE (SELECT b.forked_at FROM branches b WHERE b.id = (SELECT w.branch_id FROM own w)) END)::float8 AS at
      `.pipe(asPlaces),
      ([found]) => found?.at ?? undefined,
    ),
  );

  const collectInStore = Effect.provideService(collect, SqlClient.SqlClient, sql);

  return BranchStore.of({
    all,
    current,
    add,
    leave,
    show,
    ofThread,
    steps,
    showing,
    beginningOf,
    collect: collectInStore,
  });
});

export const BranchStoreLive = Layer.effect(BranchStore, makeBranchStore());
