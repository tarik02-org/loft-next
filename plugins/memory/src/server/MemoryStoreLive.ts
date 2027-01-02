import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Domain from "../Memory.ts";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { MemoryCall, Reach } from "./Memories.ts";
import { CalledMemory, MemoryStore, PlacedMemory } from "./MemoryStore.ts";
import type { Which, NewBatch } from "./MemoryStore.ts";
import { projectIdsOf } from "./reach.ts";

const asMemories = rows(Domain.Memory);
const asBatches = rows(Domain.MemoryBatch);
const asBatchLines = rows(Domain.MemoryBatchLine);
const asPlaced = rows(PlacedMemory);
const asCalled = rows(CalledMemory);
const asKept = rows(Schema.Struct({ projectId: ProjectId, zoneId: ZoneId, count: Schema.Int }));
const asUndoing = rows(Schema.Struct({ undoes: Schema.NullOr(Domain.MemoryBatchId) }));
const encodeOrigins = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Domain.Origin)));
const encodeState = Schema.encodeEffect(Schema.fromJsonString(Domain.MemoryState));
const stateJson = (state: Domain.MemoryState | null) =>
  state === null ? Effect.succeed(null) : Effect.orDie(encodeState(state));

const columnsOf = (scope: Domain.MemoryScope) => ({
  zoneId: scope._tag === "Global" ? null : scope.zoneId,
  projectId: scope._tag === "Project" ? scope.projectId : null,
  repository: scope._tag === "Repository" ? scope.repository : null,
  environmentId: scope._tag === "Environment" ? scope.environmentId : null,
});

const toldIn =
  ({ reach }: Which) =>
  (found: ReadonlyArray<Domain.Memory>) =>
    found.filter(({ scope }) => reach?.isTold?.(scope) ?? true);

/** Steps by when they are written. Those that go are first, as another one may take over the name. */
const rank = ({ before, after }: Domain.MemoryStep) => (after === null ? 0 : before === null ? 2 : 1);

export const makeMemoryStore = Effect.fn("makeMemoryStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("plugin_memory.memories", Domain.Memory);

  const within = (reach: Reach | undefined): Statement.Fragment => {
    if (reach === undefined) {
      return sql`true`;
    }
    const { zone } = reach;
    const ofProjects = sql`(m.scope = 'Project' AND m.project_id = ANY(${uuids(projectIdsOf(reach))}::uuid[]))`;
    return sql`(m.scope = 'Global' OR (m.zone_id = ${uuid(zone.id)} AND (
          m.scope = 'Zone'
          OR ${ofProjects}
          OR (m.scope = 'Repository' AND m.repository = ANY(${zone.allRepositories}::text[]))
          OR (m.scope = 'Environment' AND m.environment_id = ANY(${uuids(zone.environments.map(({ id }) => id))}::uuid[]))
        )))`;
  };

  const scopeOf = sql`
    json_strip_nulls(json_build_object('_tag', m.scope, 'zoneId', m.zone_id, 'projectId', m.project_id,
      'repository', m.repository, 'environmentId', m.environment_id))
  `;
  const memories = ({ ids, names, reach }: Which, locking: Statement.Fragment = sql``) =>
    sql`
      SELECT m.id::text, m.version, m.name, m.description, m.type, m.body, m.origins, m.pinned AS "isPinned",
        ${scopeOf} AS scope,
        m.by_agent AS "isByAgent", m.thread_id::text AS "threadId", m.read_count AS "readCount",
        ${millisOf(sql, "m.created_at")} AS "createdAt", ${millisOf(sql, "m.changed_at")} AS "changedAt",
        ${millisOf(sql, "m.last_read_at")} AS "lastReadAt"
      FROM plugin_memory.memories m WHERE ${within(reach)} AND ${
        ids === undefined && names === undefined
          ? sql`true`
          : sql`(m.id = ANY(${uuids(ids ?? [])}::uuid[]) OR m.name = ANY(${names ?? []}::text[]))`
      }
      ORDER BY m.pinned DESC, greatest(m.changed_at, m.last_read_at) DESC, m.name, m.id ${locking}
    `;

  const batches = (condition: Statement.Fragment, shown: Statement.Fragment, most: number | null) => sql`
    SELECT b.id::text, b.message, b.by_agent AS "isByAgent", b.thread_id::text AS "threadId", b.undone AS "isUndone",
      ${millisOf(sql, "b.created_at")} AS "createdAt",
      (SELECT coalesce(json_agg(json_build_object('memoryId', s.memory_id, 'mergedInto', s.merged_into, ${shown})
        ORDER BY s.position), '[]') FROM plugin_memory.memory_steps s WHERE s.batch_id = b.id) AS steps
    FROM plugin_memory.memory_batches b WHERE ${condition} ORDER BY b.seq DESC LIMIT ${most}
  `;
  const wholeBatches = (condition: Statement.Fragment, most: number | null) =>
    batches(condition, sql`'before', s.before, 'after', s.after`, most).pipe(asBatches);
  const oneBatch = (condition: Statement.Fragment) => Effect.map(wholeBatches(condition, 1), ([batch]) => batch);

  const writeStep = Effect.fnUntraced(function* (
    { memoryId, before, after }: Domain.MemoryStep,
    by: MemoryCall | undefined,
  ) {
    if (after === null) {
      return yield* sql`DELETE FROM plugin_memory.memories WHERE id = ${memoryId}`;
    }
    const { version, name, description, type, body, origins, isPinned, scope } = after;
    const { zoneId, projectId, repository, environmentId } = columnsOf(scope);
    const why = yield* Effect.orDie(encodeOrigins(origins));
    const time = yield* now;
    return before === null
      ? yield* sql`
          INSERT INTO plugin_memory.memories (id, version, name, description, type, body, origins, pinned, scope, zone_id, project_id,
            repository, environment_id, by_agent, thread_id, created_at, changed_at)
          VALUES (${memoryId}, ${version}, ${name}, ${description}, ${type}, ${body}, ${why}::text::jsonb, ${isPinned},
            ${scope._tag}, ${zoneId}, ${projectId}, ${repository}, ${environmentId}, ${by !== undefined},
            ${by?.threadId ?? null}, ${time}, ${time})
        `
      : yield* sql`
          UPDATE plugin_memory.memories SET version = ${version}, name = ${name}, description = ${description}, type = ${type},
            body = ${body}, origins = ${why}::text::jsonb, pinned = ${isPinned}, scope = ${scope._tag},
            zone_id = ${zoneId}, project_id = ${projectId}, repository = ${repository},
            environment_id = ${environmentId}, by_agent = ${by !== undefined}, thread_id = ${by?.threadId ?? null},
            changed_at = ${time}
          WHERE id = ${memoryId}
        `;
  });

  const all = Effect.all({
    memories: asMemories(memories({})),
    batches: wholeBatches(sql`true`, null),
  });

  const find = Effect.fn("MemoryStore.find")((which: Which) => Effect.map(fitting(memories(which)), toldIn(which)));

  const read = Effect.fn("MemoryStore.read")((which: Which) => Effect.map(asMemories(memories(which)), toldIn(which)));

  const called = Effect.fn("MemoryStore.called")((names: ReadonlyArray<string>) =>
    sql`
      SELECT m.id::text, m.name, m.version, ${scopeOf} AS scope FROM plugin_memory.memories m
      WHERE m.name = ANY(${names}::text[]) ORDER BY m.id
    `.pipe(asCalled),
  );

  const locked = Effect.fn("MemoryStore.locked")((which: Which) =>
    Effect.map(asMemories(memories(which, sql`FOR UPDATE`)), toldIn(which)),
  );

  const noteRead: MemoryStore["Service"]["noteRead"] = Effect.fn("MemoryStore.noteRead")(function* (ids) {
    yield* sql`
      UPDATE plugin_memory.memories SET last_read_at = ${yield* now}, read_count = read_count + 1 WHERE id = ANY(${uuids(ids)}::uuid[])
    `;
  });

  const pin: MemoryStore["Service"]["pin"] = Effect.fn("MemoryStore.pin")(function* (id, isPinned) {
    const pinned =
      yield* sql`UPDATE plugin_memory.memories SET pinned = ${isPinned} WHERE id = ${uuid(id)} RETURNING id`;
    return pinned.length > 0;
  });

  const write = Effect.fn("MemoryStore.write")(function* ({ id, message, steps, by, undoes }: NewBatch) {
    yield* sql`
      INSERT INTO plugin_memory.memory_batches (id, message, by_agent, thread_id, call_id, undoes, created_at)
      VALUES (${id}, ${message}, ${by !== undefined}, ${by?.threadId ?? null}, ${by?.callId ?? null}, ${undoes}, ${yield* now})
    `;
    // All let go of their names before one takes that of another, also where two swap theirs.
    const renamed = steps.flatMap(({ memoryId, before, after }) =>
      before !== null && after !== null && before.name !== after.name ? [memoryId] : [],
    );
    yield* sql`UPDATE plugin_memory.memories SET name = id::text WHERE id = ANY(${uuids(renamed)}::uuid[])`;
    yield* Effect.forEach(
      steps.toSorted((one, other) => rank(one) - rank(other)),
      (step) => writeStep(step, by),
      { discard: true },
    );
    for (const [position, { memoryId, before, after, mergedInto }] of steps.entries()) {
      yield* sql`
        INSERT INTO plugin_memory.memory_steps (batch_id, position, memory_id, before, after, merged_into)
        VALUES (${id}, ${position}, ${memoryId}, ${yield* stateJson(before)}::text::jsonb,
          ${yield* stateJson(after)}::text::jsonb, ${mergedInto})
      `;
    }
    yield* sql`DELETE FROM plugin_memory.memory_batches WHERE created_at < ${yield* now} - interval '90 days'`;
  }, sql.withTransaction);

  const batch: MemoryStore["Service"]["batch"] = Effect.fn("MemoryStore.batch")((id) =>
    oneBatch(sql`b.id = ${uuid(id)}`),
  );

  const batchOf = Effect.fn("MemoryStore.batchOf")(({ threadId, callId }: MemoryCall) =>
    oneBatch(sql`b.thread_id = ${threadId} AND b.call_id = ${callId}`),
  );

  const history = Effect.fn("MemoryStore.history")((most: number) =>
    batches(
      sql`true`,
      sql`
        'before', CASE WHEN s.before IS NOT NULL THEN json_build_object('name', s.before->'name', 'scope', s.before->'scope') END,
        'after', CASE WHEN s.after IS NOT NULL THEN json_build_object('name', s.after->'name', 'scope', s.after->'scope') END
      `,
      most,
    ).pipe(asBatchLines),
  );

  const lockBatch: MemoryStore["Service"]["lockBatch"] = Effect.fn("MemoryStore.lockBatch")((id) =>
    sql`SELECT undoes::text FROM plugin_memory.memory_batches WHERE id = ${uuid(id)} FOR UPDATE`.pipe(
      asUndoing,
      Effect.map(([row]) => row?.undoes ?? null),
    ),
  );

  const setUndone: MemoryStore["Service"]["setUndone"] = Effect.fn("MemoryStore.setUndone")(function* (id, isUndone) {
    yield* sql`UPDATE plugin_memory.memory_batches SET undone = ${isUndone} WHERE id = ${uuid(id)}`;
  });

  const ofProjects = Effect.fn("MemoryStore.ofProjects")((ids: ReadonlyArray<ProjectId>) =>
    sql`
      SELECT project_id::text AS "projectId", zone_id::text AS "zoneId", count(*)::int AS count FROM plugin_memory.memories
      WHERE project_id = ANY(${uuids(ids)}::uuid[]) GROUP BY project_id, zone_id ORDER BY 1, 2
    `.pipe(asKept),
  );

  const placed = sql`
    SELECT DISTINCT m.id::text AS "memoryId", m.name, o->'reference'->>'threadId' AS "threadId",
      (o->'reference'->>'position')::float8 AS position
    FROM plugin_memory.memories m CROSS JOIN LATERAL jsonb_array_elements(m.origins) AS o
    WHERE jsonb_typeof(o->'reference') = 'object' ORDER BY position, name
  `.pipe(asPlaced);

  return MemoryStore.of({
    all,
    find,
    read,
    called,
    locked,
    noteRead,
    pin,
    write,
    batch,
    batchOf,
    history,
    lockBatch,
    setUndone,
    ofProjects,
    placed,
  });
});

export const MemoryStoreLive = Layer.effect(MemoryStore, makeMemoryStore());
