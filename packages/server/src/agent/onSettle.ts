import { ask, rows, uuid, uuids } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import { isBackgroundCommand } from "./bashTool.ts";
import { StoredLeftCall } from "./LeftCallStore.ts";

const asCommands = rows(
  Schema.Struct({ id: ThreadId, callId: CallId, tool: Schema.String, input: StoredLeftCall.fields.input }),
);

export const onSettle = Effect.fn("onSettle")(function* (stop: (id: ThreadId, callId: CallId) => Effect.Effect<void>) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* Projects;
  const machines = yield* Machines;
  const settle = Effect.gen(function* () {
    const { projectIds, threadId } = yield* projects.nextSettlement;
    const settled =
      threadId === undefined
        ? sql`SELECT id FROM threads WHERE project_id IN (
          SELECT id FROM projects WHERE settled AND id = ANY(${uuids(projectIds)}::uuid[])
        )`
        : sql`WITH RECURSIVE family AS (
          SELECT id FROM threads WHERE id = ${uuid(threadId)} AND closed_at IS NOT NULL
          UNION ALL SELECT t.id FROM threads t JOIN family f ON t.parent_id = f.id
        ) SELECT id FROM family`;
    const calls = yield* sql`
      SELECT thread_id::text AS id, call_id AS "callId", tool, input FROM left_calls l
      WHERE thread_id IN (${settled}) AND outcome IS NULL AND (
        tool IN ('bash', 'create_environment') OR EXISTS (
          SELECT FROM machine_creations c WHERE c.thread_id = l.thread_id AND c.left_id = l.call_id
        )
      )
    `.pipe(asCommands, ask);
    for (const { id, callId, tool, input } of calls) {
      if (tool !== "bash" || isBackgroundCommand(input)) {
        yield* stop(id, callId);
      }
    }
    yield* machines.restOnSettle(projectIds);
  });
  yield* settle.pipe(
    Effect.catchDefect((defect) => Effect.logError("Background work was not put away on settle", { defect })),
    Effect.forever,
    Effect.forkScoped,
  );
});
