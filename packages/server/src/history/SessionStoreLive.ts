import { EngineId, EngineSessionId } from "@loft/domain/Engine";
import { NOTE_KINDS } from "@loft/domain/Thread";
import type { BranchId } from "@loft/domain/Thread";
import type { Setup } from "@loft/domain/Profile";
import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { oncePerMoment } from "@loft/database/Moment";
import { inserted } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { makeLines } from "./lines.ts";
import { Choice, LastSaid, OldSession, Session, SessionStore, StoredSession, Telling } from "./SessionStore.ts";
import type { AddSession, SessionKeeper } from "./SessionStore.ts";
import { setupColumn } from "./setupColumn.ts";

const Gone = Session.mapFields(Struct.pick(["id", "engine", "native"]));

const asStored = rows(StoredSession);
const asSessions = rows(Session);
const asGoingOn = rows(Session.mapFields(Struct.pick(["id", "native"])));
const asOld = rows(OldSession);
const asLastSaid = rows(LastSaid);
const asTellings = rows(Telling);
const asChoices = rows(Choice);
const asIds = rows(Schema.Struct({ id: EngineSessionId }));
const asNatives = rows(Schema.Struct({ native: Schema.NullOr(Schema.String) }));
const asCached = rows(Schema.Struct({ engine: EngineId, at: Schema.NullOr(Schema.Finite) }));
const asPositions = rows(Schema.Struct({ told: Schema.Int }));

export const makeSessionStore = Effect.fn("makeSessionStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, lastOf } = makeLines(sql);
  const fitting = (yield* makeFitting())("engine_sessions", Gone);

  const columns = sql`
    id::text, thread_id::text AS "threadId", branch_id::text AS "branchId", engine, native, seen::float8 AS seen,
    told::float8 AS told, began::float8 AS began, missed, is_lost AS "isLost", owes
  `;
  const newest = (condition: Statement.Fragment) =>
    asSessions(sql`SELECT ${columns} FROM engine_sessions WHERE ${condition} ORDER BY seq DESC LIMIT 1`);
  const byId = oncePerMoment((id: EngineSessionId) => newest(sql`id = ${id}`));

  const all = sql`
    SELECT ${columns}, model, effort, speed, setup, ${millisOf(sql, "kept_until")} AS "keptUntil"
    FROM engine_sessions ORDER BY seq
  `.pipe(asStored);

  const get = Effect.fn("SessionStore.get")((id: EngineSessionId) => Effect.map(byId(id), ([session]) => session));

  const lastInStore = Effect.fn("SessionStore.last")((branchId: BranchId) =>
    Effect.map(newest(sql`branch_id = ${branchId}`), ([session]) => session),
  );

  const goingOn = Effect.fn("SessionStore.goingOn")((branchId: BranchId, { engine, harness }: SessionKeeper) =>
    Effect.map(
      sql`
        SELECT s.id::text, s.native FROM (
          SELECT * FROM engine_sessions
          WHERE branch_id = ${branchId} AND engine = ${engine} AND harness IS NOT DISTINCT FROM ${harness} AND NOT is_lost
          ORDER BY seq DESC LIMIT 1
        ) s WHERE NOT EXISTS (
          SELECT 1 FROM items i
          WHERE i.branch_id = ${branchId} AND i.position > s.seen AND i.session_id IS NOT NULL AND i.session_id <> s.id
        )
      `.pipe(asGoingOn),
      ([session]) => session,
    ),
  );

  const resumable = Effect.fn("SessionStore.resumable")((branchId: BranchId, { engine, harness }: SessionKeeper) =>
    sql`
      SELECT s.id::text, s.seen::float8 AS seen, s.told::float8 AS told, (
        SELECT t.context FROM turns t WHERE t.session_id = s.id AND t.context IS NOT NULL
        ORDER BY t.first_position DESC LIMIT 1
      ) AS context
      FROM engine_sessions s
      WHERE s.branch_id = ${branchId} AND s.engine = ${engine} AND s.harness IS NOT DISTINCT FROM ${harness}
        AND s.native IS NOT NULL AND NOT s.is_lost
      ORDER BY s.seq DESC
    `.pipe(asOld),
  );

  const cachedUntil = Effect.fn("SessionStore.cachedUntil")((branchId: BranchId, engine: EngineId) =>
    Effect.map(
      sql`
        SELECT engine, ${millisOf(sql, "cached_until")} AS at FROM engine_sessions
        WHERE branch_id = ${branchId} ORDER BY seq DESC LIMIT 1
      `.pipe(asCached),
      ([last]) => (last?.engine === engine ? (last.at ?? undefined) : undefined),
    ),
  );

  const lastSaid = Effect.fn("SessionStore.lastSaid")((branchId: BranchId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ branchId })}, said AS (
          ${lastOf(sql`items`, sql`o.position`, sql`o.kind <> ALL(${NOTE_KINDS}::text[]) AND strpos(o.kind, '/') = 0`)}
        )
        SELECT s.id::text AS "sessionId", s.engine, s.harness, s.native, s.is_lost AS "isLost", p.at, i.position::float8 AS position,
          s.model, s.effort, coalesce(s.speed, 'normal') AS speed, s.setup->>'profile' AS profile
        FROM said i LEFT JOIN engine_sessions s ON s.id = i.session_id
        LEFT JOIN fork_points p ON p.branch_id = i.branch_id AND p.position = i.position AND p.session_id = i.session_id
      `.pipe(asLastSaid),
      ([last]) => last,
    ),
  );

  const isFirst = Effect.fn("SessionStore.isFirst")(function* (id: EngineSessionId) {
    // By when they were made: one that goes on again is the last by its number.
    const found = yield* sql`
      SELECT 1 FROM engine_sessions s JOIN branches b ON b.id = s.branch_id
      WHERE s.id = ${uuid(id)} AND b.parent_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM engine_sessions o WHERE o.thread_id = s.thread_id AND o.created_at < s.created_at
      )
    `;
    return found.length > 0;
  });

  const telling = Effect.fn("SessionStore.telling")((id: EngineSessionId) =>
    Effect.map(
      sql`
        SELECT thread_id::text AS "threadId", branch_id::text AS "branchId", (
          SELECT coalesce(max(position), 0) FROM items i WHERE i.branch_id = s.branch_id AND i.session_id = s.id
        )::float8 AS last, (SELECT project_id::text FROM threads t WHERE t.id = s.thread_id) AS "projectId"
        FROM engine_sessions s WHERE id = ${id} AND thread_id IS NOT NULL
      `.pipe(asTellings),
      ([session]) => session,
    ),
  );

  const gone = Effect.flatMap(now, (time) =>
    fitting(sql`
      SELECT id::text, engine, native FROM engine_sessions s
      WHERE (thread_id IS NULL AND (kept_until IS NULL OR kept_until < ${time})) OR (
        is_lost AND native IS NOT NULL
        AND EXISTS (SELECT 1 FROM threads t WHERE t.id = s.thread_id AND t.cleaned_at > s.created_at)
      )
    `),
  );

  const setCachedUntil = Effect.fn("SessionStore.setCachedUntil")(function* (id: EngineSessionId, at: number) {
    yield* sql`UPDATE engine_sessions SET cached_until = ${timeOf(at)} WHERE id = ${id}`;
  });

  const add = Effect.fn("SessionStore.add")(({ threadId, branchId, engine, harness, told, began }: AddSession) =>
    Effect.flatMap(now, (time) =>
      Effect.map(
        sql`
          INSERT INTO engine_sessions (thread_id, branch_id, engine, harness, seen, told, began, created_at)
          SELECT id, ${branchId}, ${engine}, ${harness}, last_position, ${told}, ${began}, ${time}
          FROM threads WHERE id = ${uuid(threadId)} RETURNING id::text
        `.pipe(asIds),
        ([created]) => created?.id,
      ),
    ),
  );

  const addAside = Effect.fn("SessionStore.addAside")((engine: EngineId) =>
    Effect.flatMap(now, (time) =>
      Effect.map(
        sql`
          INSERT INTO engine_sessions (engine, seen, created_at, kept_until)
          VALUES (${engine}, 0, ${time}, ${time} + interval '15 minutes') RETURNING id::text
        `.pipe(asIds, inserted),
        ({ id }) => id,
      ),
    ),
  );

  const returnTo: SessionStore["Service"]["returnTo"] = Effect.fn("SessionStore.returnTo")((id, { upTo, owes }) =>
    Effect.map(
      sql`
        UPDATE engine_sessions SET
          -- The last one of the thread is the one that has the word.
          seq = DEFAULT, model = NULL, effort = NULL, speed = DEFAULT, setup = NULL,
          missed = missed || jsonb_build_array(jsonb_build_array(seen + 1, ${upTo}::bigint)),
          seen = ${upTo}, told = ${upTo}, owes = ${owes}
        WHERE id = ${id} RETURNING native
      `.pipe(asNatives),
      ([session]) => session?.native ?? undefined,
    ),
  );

  const setNative = Effect.fn("SessionStore.setNative")(function* (id: EngineSessionId, native: string) {
    yield* sql`UPDATE engine_sessions SET native = ${native} WHERE id = ${id}`;
  });

  const setSeen = Effect.fn("SessionStore.setSeen")(function* (id: EngineSessionId, position: number) {
    yield* sql`UPDATE engine_sessions SET seen = ${position} WHERE id = ${id}`;
  });

  const setTold = Effect.fn("SessionStore.setTold")(function* (id: EngineSessionId, position: number) {
    yield* sql`UPDATE engine_sessions SET told = ${position} WHERE id = ${id}`;
  });

  const settle = Effect.fn("SessionStore.settle")(function* (id: EngineSessionId) {
    yield* sql`UPDATE engine_sessions SET owes = false WHERE id = ${id}`;
  });

  const tellAgain = Effect.fn("SessionStore.tellAgain")(function* (id: EngineSessionId) {
    // What the turn that goes on was told came after the one before it had begun.
    const [last] = yield* sql`
      UPDATE engine_sessions s SET told = least(told, began.at) FROM (
        SELECT coalesce((
          SELECT t.first_position FROM engine_sessions o JOIN turns t ON t.branch_id = o.branch_id
          WHERE o.id = ${id} ORDER BY t.ordinal DESC OFFSET 1 LIMIT 1
        ), 0) AS at
      ) began WHERE id = ${id} RETURNING began.at::float8 AS told
    `.pipe(asPositions);
    // Then it does not know any more what it had missed either.
    yield* sql`
      UPDATE engine_sessions SET owes = true
      WHERE id = ${id} AND jsonb_array_length(missed) > 0 AND told < (missed->-1->>1)::bigint
    `;
    return last?.told ?? 0;
  }, sql.withTransaction);

  const inherit: SessionStore["Service"]["inherit"] = Effect.fn("SessionStore.inherit")(function* ({ to, from }) {
    yield* sql`
      UPDATE engine_sessions s SET began = o.began, missed = o.missed FROM engine_sessions o
      WHERE s.id = ${to} AND o.id = ${from}
    `;
  });

  const lose = Effect.fn("SessionStore.lose")(function* (engine: EngineId, native: string) {
    yield* sql`UPDATE engine_sessions SET is_lost = true WHERE engine = ${engine} AND native = ${native}`;
  });

  const forgetEngine = Effect.fn("SessionStore.forgetEngine")(function* (engine: EngineId) {
    yield* sql`UPDATE engine_sessions SET is_lost = true WHERE engine = ${engine} AND thread_id IS NOT NULL`;
    yield* sql`DELETE FROM engine_sessions WHERE engine = ${engine} AND thread_id IS NULL`;
  });

  const remove = Effect.fn("SessionStore.remove")(function* (id: EngineSessionId) {
    yield* sql`DELETE FROM engine_sessions WHERE id = ${id}`;
  });

  const forgotten = Effect.fn("SessionStore.forgotten")(function* (id: EngineSessionId) {
    yield* sql`DELETE FROM engine_sessions WHERE id = ${id} AND thread_id IS NULL`;
    yield* sql`UPDATE engine_sessions SET native = NULL WHERE id = ${id}`;
  });

  const choiceInStore = Effect.fn("SessionStore.choice")(function* (id: EngineSessionId, setup: Setup | null) {
    const [choice] = yield* sql`
      SELECT s.thread_id::text AS "threadId", s.engine, b.model, b.effort, coalesce(b.speed, 'normal') AS speed,
        b.setup IS NOT DISTINCT FROM ${yield* setupColumn(sql, setup)} AS "isSetSo"
      FROM engine_sessions s LEFT JOIN LATERAL (
        SELECT * FROM engine_sessions o WHERE o.thread_id = s.thread_id AND o.model IS NOT NULL
        ORDER BY o.id = s.id DESC, o.seq DESC LIMIT 1
      ) b ON true
      WHERE s.id = ${id}
    `.pipe(asChoices);
    return choice;
  });

  const setChoice: SessionStore["Service"]["setChoice"] = Effect.fn("SessionStore.setChoice")(function* (
    id,
    { model, effort, speed = "normal", setup },
  ) {
    yield* sql`
      UPDATE engine_sessions SET model = ${model}, effort = ${effort}, speed = ${speed}, setup = ${yield* setupColumn(sql, setup)}
      WHERE id = ${id}
    `;
  });

  return SessionStore.of({
    all,
    get,
    last: lastInStore,
    goingOn,
    resumable,
    cachedUntil,
    lastSaid,
    isFirst,
    telling,
    gone,
    setCachedUntil,
    add,
    addAside,
    returnTo,
    setNative,
    setSeen,
    setTold,
    settle,
    tellAgain,
    inherit,
    lose,
    forgetEngine,
    remove,
    forgotten,
    choice: choiceInStore,
    setChoice,
  });
});

export const SessionStoreLive = Layer.effect(SessionStore, makeSessionStore());
