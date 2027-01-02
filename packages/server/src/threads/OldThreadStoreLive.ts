import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { OwnTool } from "@loft/domain/OwnTool";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isAsking, needsPerson } from "./needsPerson.ts";
import { OldThreadStore, Rest } from "./OldThreadStore.ts";

const asRests = rows(Rest);

/** Those that answer with what a command or a terminal has printed. */
const PRINTING: ReadonlyArray<OwnTool> = ["bash", "left_call", "see_terminal", "type_in_terminal"];
/** What an agent reads in the place of a result. A person is shown a line of the app's own. */
const CLEANED = Schema.encodeSync(Schema.fromJsonString(Schema.Json))({
  text: "Output cleaned up",
  answer: { start: 0, end: 0 },
  isCleaned: true,
});

export const makeOldThreadStore = Effect.fn("makeOldThreadStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const isWorking = sql`(t.state = 'running' OR t.queued_at IS NOT NULL)`;
  const isBusy = sql`(
    ${isWorking}
    OR EXISTS (SELECT 1 FROM requests r WHERE r.thread_id = t.id AND r.answer IS NULL)
    OR EXISTS (SELECT 1 FROM terminals c WHERE c.thread_id = t.id AND c.state = 'running')
  )`;
  const isClean = sql`coalesce(t.cleaned_at >= t.updated_at, false)`;

  const all = sql`
    SELECT t.id::text, t.project_id::text AS "projectId", ${millisOf(sql, "t.updated_at")} AS "updatedAt",
      ${isBusy} AS "isBusy", ${isWorking} AS "isWorking", t.unread AS "isNew", t.parent_id::text AS "parentId",
      ${millisOf(sql, "t.closed_at")} AS "closedAt", ${millisOf(sql, "t.reopened_at")} AS "reopenedAt",
      t.is_kept_open AS "isKeptOpen",
      ${needsPerson(sql, sql`t.id`)} AS "needsPerson", ${isAsking(sql, sql`t.id`, false)} AS "asksAside",
      t.state = 'failed' AND t.closed_at IS NULL AND t.parent_id IS NULL AS "hasFailed", ${isClean} AS "isClean"
    FROM threads t
  `.pipe(asRests, Effect.withSpan("OldThreadStore.all"));

  const clean = Effect.fn("OldThreadStore.clean")(function* (id: ThreadId, days: number) {
    const time = yield* now;
    const taken = yield* sql`
      UPDATE threads t SET cleaned_at = ${time}
      WHERE t.id = ${uuid(id)} AND NOT ${isBusy} AND NOT ${isClean}
        AND t.updated_at < ${time} - ${days}::int * interval '1 day'
      RETURNING t.id
    `;
    if (taken.length === 0) {
      return;
    }
    yield* sql`UPDATE engine_sessions SET is_lost = true WHERE thread_id = ${uuid(id)}`;
    yield* sql`DELETE FROM terminal_output o USING terminals c WHERE c.id = o.terminal_id AND c.thread_id = ${uuid(id)}`;
    // What it shows of others goes with it, such as of one that is gone, but nothing that one shows that is not cleaned.
    yield* sql`
      WITH RECURSIVE own (id) AS (
        SELECT id FROM branches WHERE thread_id = ${uuid(id)}
        UNION SELECT b.parent_id FROM own JOIN branches b ON b.id = own.id WHERE b.parent_id IS NOT NULL
      ), kept (id) AS (
        SELECT b.id FROM branches b JOIN threads t ON t.id = b.thread_id WHERE NOT ${isClean}
        UNION SELECT b.parent_id FROM kept JOIN branches b ON b.id = kept.id WHERE b.parent_id IS NOT NULL
      ), emptied AS (
        UPDATE items i SET head = (i.head - 'sgr') || ${CLEANED}::text::jsonb
        WHERE i.branch_id IN (SELECT id FROM own EXCEPT SELECT id FROM kept) AND i.kind IN ('ToolResult', 'Outcome')
          AND NOT i.head ?| ARRAY['byPerson', 'isRefused', 'isCleaned'] AND i.head->>'left' IS DISTINCT FROM 'notRun'
          AND i.head->>'text' <> '' AND (i.head->'answer'->'start' = i.head->'answer'->'end') IS NOT TRUE
          AND (i.head->>'name' = ANY(${PRINTING}::text[]) OR EXISTS (
            SELECT 1 FROM item_parts p WHERE p.branch_id = i.branch_id AND p.position = i.position AND p.path = '/text'
          ))
        RETURNING i.branch_id, i.position
      )
      DELETE FROM item_parts p USING emptied e
      WHERE p.branch_id = e.branch_id AND p.position = e.position AND p.path IN ('/text', '/sgr')
    `;
  }, sql.withTransaction);

  return OldThreadStore.of({ all, clean });
});

export const OldThreadStoreLive = Layer.effect(OldThreadStore, makeOldThreadStore());
