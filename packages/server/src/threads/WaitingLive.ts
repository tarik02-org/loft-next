import { ask, millisOf, rows, uuids } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { callName } from "@loft/domain/callName";
import { subscribedTo, subscriptionTarget } from "@loft/domain/loftEvents";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { NewSubscription, SubscriptionId } from "@loft/domain/Subscription";
import { modelWaitOf, PendingFailover, ThreadId } from "@loft/domain/Thread";
import { waitsAmong } from "@loft/domain/WaitsFor";
import type { KnownWaits, WaitsFor } from "@loft/domain/WaitsFor";
import type { WaitingFor } from "@loft/plugin/server/Waits";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";

import { isThreadThere } from "../history/thatAreThere.ts";
import { reportKey } from "../history/ThreadInbox.ts";
import { isAgentTask } from "../history/ThreadInboxLive.ts";
import { Waiting } from "./Waiting.ts";

const Row = Schema.Struct({
  id: ThreadId,
  isWorking: Schema.Boolean,
  updatedAt: Schema.Finite,
  resumesAt: Schema.NullOr(Schema.Finite),
  pendingFailover: Schema.NullOr(PendingFailover),
  wakesAt: Schema.NullOr(Schema.Finite),
  queuedAt: Schema.NullOr(Schema.Finite),
  /** Since when it waits for others to end their turns. */
  slotSince: Schema.NullOr(Schema.Finite),
  calls: Schema.Array(
    Schema.Struct({
      since: Schema.Finite,
      callId: CallId,
      tool: Schema.String,
      input: Schema.fromJsonString(Schema.Unknown),
    }),
  ),
  owed: Schema.Array(
    Schema.Struct({ since: Schema.Finite, threadId: ThreadId, name: Schema.String, isSubagent: Schema.Boolean }),
  ),
  events: Schema.Array(
    Schema.Struct({
      since: Schema.Finite,
      id: SubscriptionId,
      ...Struct.pick(NewSubscription.fields, ["server", "event", "arguments"]),
    }),
  ),
  sandbox: Schema.NullOr(Schema.Struct({ since: Schema.Finite, name: Schema.NullOr(Schema.String) })),
  messages: Schema.Struct({ count: Schema.Int, since: Schema.NullOr(Schema.Finite) }),
});
type Row = typeof Row.Type;

const asRows = rows(Row);
const asThreads = rows(Schema.Struct({ id: ThreadId, title: Schema.String }));
const asProjects = rows(Schema.Struct({ id: ProjectId, name: Schema.String }));

type Named = Parameters<typeof subscribedTo>[1];

const limitsOf = ({
  updatedAt,
  resumesAt,
  pendingFailover,
}: Pick<Row, "updatedAt" | "resumesAt" | "pendingFailover">): ReadonlyArray<WaitsFor> => {
  if (resumesAt !== null) {
    return [{ _tag: "Limit", name: "Reset of the usage limit", since: updatedAt, at: resumesAt }];
  }
  const wait = pendingFailover === null ? undefined : modelWaitOf({ pendingFailover });
  return wait === undefined
    ? []
    : [
        {
          _tag: "Limit",
          name: `${wait.model} to answer again`,
          model: wait.model,
          since: updatedAt,
          ...(wait.until === null ? {} : { at: wait.until }),
        },
      ];
};

const knownOf = (
  {
    id,
    isWorking,
    updatedAt,
    resumesAt,
    pendingFailover,
    wakesAt,
    queuedAt,
    slotSince,
    calls,
    owed,
    events,
    sandbox,
    messages,
  }: Row,
  named: Named,
): KnownWaits => ({
  id,
  isWorking,
  owed: owed.map(({ isSubagent, ...one }) => ({ _tag: isSubagent ? "Subagent" : "Thread", ...one })),
  own: [
    ...calls.map(({ input, ...call }): WaitsFor => ({ _tag: "Call", ...call, name: callName(call.tool, input) })),
    ...limitsOf({ updatedAt, resumesAt, pendingFailover }),
    ...[queuedAt, slotSince].flatMap((since) =>
      since === null ? [] : [{ _tag: "Turn", name: "its turn", since } as const],
    ),
    ...(sandbox === null
      ? []
      : [
          {
            _tag: "Sandbox",
            name: sandbox.name ?? "a new sandbox",
            since: sandbox.since,
          } as const,
        ]),
    // Those of one that has not begun are what it begins with.
    ...(messages.count === 0 || queuedAt !== null
      ? []
      : [
          {
            _tag: "Messages",
            name: Plural.count(messages.count, "message"),
            since: messages.since ?? updatedAt,
            count: messages.count,
            ...(wakesAt === null ? {} : { at: wakesAt }),
          } as const,
        ]),
    ...events.map((one): WaitsFor => ({
      _tag: "Event",
      name: subscribedTo(one, named),
      since: one.since,
      subscriptionId: one.id,
    })),
  ],
});

/** What the tables of Loft itself know that threads wait for: calls, answers, events, limits and what is to be told. */
export const makeWaitingQueries = Effect.fn("makeWaitingQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** Whether it can go on only once the person has answered: `isWaitedFor`. */
  const asksPerson = (which: Statement.Fragment) => sql`EXISTS (
    SELECT 1 FROM requests q WHERE q.thread_id = o.id AND q.answer IS NULL AND q.left_at IS NULL AND ${which}
      AND (q.ask->>'_tag' <> 'Questions' OR (q.ask->>'isAwaited')::boolean)
  )`;

  // Where a message was given to a subagent, or to the first thread of a project, its answer is an entry of the inbox of
  // who gave it, by the key that has the message in it. Others are asked by `asked_by`, until they have answered.
  const known = (which: Statement.Fragment) => sql`
    SELECT o.id::text, o.state = 'running' OR ${asksPerson(sql`true`)} AS "isWorking", ${millisOf(sql, "o.updated_at")} AS "updatedAt",
      ${millisOf(sql, "o.resume_at")} AS "resumesAt", o.pending_failover AS "pendingFailover",
      ${millisOf(sql, "o.wakes_at")} AS "wakesAt", ${millisOf(sql, "o.queued_at")} AS "queuedAt",
      (
        SELECT ${millisOf(sql, "s.since")} FROM turn_slots s
        WHERE s.thread_id = o.id AND s.state = 'waits' AND o.state = 'running'
      ) AS "slotSince",
      (
        SELECT coalesce(json_agg(json_build_object(
          'since', ${millisOf(sql, "c.left_at")}, 'callId', c.call_id, 'tool', c.tool, 'input', c.input
        ) ORDER BY c.n), '[]')
        FROM left_calls c WHERE c.thread_id = o.id AND c.outcome IS NULL AND c.tool <> ${ASK_TOOL}
          AND NOT ${asksPerson(sql`split_part(q.call_id, '/', 1) = c.call_id`)}
      ) AS calls,
      (
        SELECT coalesce(json_agg(json_build_object(
          'since', a.since, 'threadId', a.thread_id, 'name', a.title, 'isSubagent', a.is_subagent
        ) ORDER BY a.since, a.thread_id), '[]')
        FROM (
          SELECT DISTINCT ON (e.thread_id) e.* FROM (
            SELECT t.id AS thread_id, t.title, coalesce(t.parent_id = o.id, false) AS is_subagent,
              ${millisOf(sql, "m.created_at")} AS since
            FROM thread_inbox m JOIN threads t ON t.id = m.thread_id
            WHERE m.asked_by = o.id AND NOT (m.held AND m.delivered_at IS NULL)
            UNION ALL
            SELECT t.id, t.title, t.parent_id IS NOT NULL, ${millisOf(sql, "m.created_at")}
            FROM threads t CROSS JOIN LATERAL (
              SELECT i.id, i.created_at, i.held AND i.delivered_at IS NULL AS is_held FROM thread_inbox i
              WHERE i.thread_id = t.id AND ${isAgentTask(sql, sql`i.message`)}
              ORDER BY i.seq DESC LIMIT 1
            ) m
            WHERE (t.parent_id = o.id OR (t.started_by = o.id AND t.is_awaited)) AND NOT m.is_held AND NOT EXISTS (
              SELECT 1 FROM thread_inbox r WHERE r.thread_id = o.id AND r.key = ${reportKey("")}::text || m.id
            )
          ) e ORDER BY e.thread_id, e.since
        ) a
      ) AS owed,
      (
        SELECT coalesce(json_agg(json_build_object(
          'since', ${millisOf(sql, "s.created_at")}, 'id', s.id, 'server', s.server, 'event', s.event,
          'arguments', s.arguments
        ) ORDER BY s.created_at, s.id), '[]')
        FROM subscriptions s WHERE s.thread_id = o.id AND s.state = 'active'
      ) AS events,
      (
        SELECT json_build_object('since', ${millisOf(sql, "v.since")}, 'name', e.name)
        FROM machine_waits v LEFT JOIN environments e ON e.id = v.environment_id
        WHERE v.thread_id = o.id AND v.told_at IS NULL
      ) AS sandbox,
      (
        SELECT json_build_object('count', count(*)::int, 'since', ${millisOf(sql, sql`min(w.created_at)`)}) FROM (
          SELECT i.created_at FROM thread_inbox i
          WHERE i.thread_id = o.id AND i.delivered_at IS NULL AND NOT i.held AND message->>'wake' IS DISTINCT FROM 'false'
          UNION ALL
          SELECT h.created_at FROM thread_wakes h WHERE h.thread_id = o.id AND h.told_at IS NULL AND NOT h.held
        ) w
      ) AS messages
    FROM threads o WHERE o.id IN (${which}) ORDER BY o.created_at, o.id
  `;

  const these = (ids: ReadonlyArray<ThreadId>) => sql`SELECT unnest(${uuids(ids)}::uuid[])`;

  /** Most threads rest for good. Those that do not, and whoever is to have an answer of one of these. */
  const goingOn = (also: ReadonlyArray<ThreadId>) => sql`
    WITH RECURSIVE going (id) AS (
      (
        SELECT id FROM threads WHERE state = 'running' OR resume_at IS NOT NULL OR queued_at IS NOT NULL
        UNION SELECT thread_id FROM left_calls WHERE outcome IS NULL
        UNION SELECT thread_id FROM requests WHERE answer IS NULL
        UNION SELECT thread_id FROM subscriptions WHERE state = 'active'
        UNION SELECT thread_id FROM machine_waits WHERE told_at IS NULL
        UNION SELECT thread_id FROM thread_inbox WHERE delivered_at IS NULL
        UNION SELECT thread_id FROM thread_wakes WHERE told_at IS NULL
        UNION (${these(also)})
      )
      UNION
      SELECT owner.id FROM going JOIN threads t ON t.id = going.id CROSS JOIN LATERAL (
        SELECT t.parent_id UNION ALL SELECT t.started_by
        UNION ALL SELECT m.asked_by FROM thread_inbox m WHERE m.thread_id = t.id
      ) owner (id)
      WHERE owner.id IS NOT NULL
    )
    SELECT id FROM going WHERE ${isThreadThere(sql, sql`going.id`)}
  `;

  const read = Effect.fnUntraced(function* (which: Statement.Fragment) {
    const found = yield* asRows(known(which));
    const threadIds = new Set<string>();
    const projectIds = new Set<string>();
    for (const row of found) {
      for (const event of row.events) {
        const target = subscriptionTarget(event);
        if (target?.kind === "thread") {
          threadIds.add(target.id);
        } else if (target?.kind === "project") {
          projectIds.add(target.id);
        }
      }
    }
    const wantedThreads = uuids(threadIds);
    const wantedProjects = uuids(projectIds);
    const threads =
      wantedThreads.length === 0
        ? []
        : yield* asThreads(sql`SELECT id::text, title FROM threads WHERE id = ANY(${wantedThreads}::uuid[])`);
    const projects =
      wantedProjects.length === 0
        ? []
        : yield* asProjects(sql`SELECT id::text, name FROM projects WHERE id = ANY(${wantedProjects}::uuid[])`);
    const named: Named = {
      threads: new Map(threads.map(({ id, title }) => [id, title])),
      projects: new Map(projects.map(({ id, name }) => [id, name])),
    };
    return found.map((row) => knownOf(row, named));
  });

  return {
    known: (ids: ReadonlyArray<ThreadId>) => read(these(ids)),
    /** Of all threads that go on or may wait for something, and of these with those that they owe an answer. */
    goingOn: (also: ReadonlyArray<ThreadId>) => read(goingOn(also)),
  };
});
export type WaitingQueries = Effect.Success<ReturnType<typeof makeWaitingQueries>>;

export const makeWaiting = (store: WaitingQueries) => {
  const ofPlugins = new Set<{ readonly plugin: PluginId; readonly waits: WaitingFor }>();

  const known = Effect.fnUntraced(function* (ids?: ReadonlyArray<ThreadId>) {
    const others = yield* Effect.forEach(
      ofPlugins,
      ({ plugin, waits }) =>
        Effect.suspend(() => waits.of(ids)).pipe(
          Effect.map((all) =>
            all.map(({ threadId, id, name, kind, since, at }) => {
              const one: WaitsFor = {
                _tag: "OfPlugin",
                plugin,
                id,
                name,
                kind,
                since,
                ...(at === undefined ? {} : { at }),
              };
              return { threadId, one };
            }),
          ),
          Effect.catchDefect((defect) =>
            Effect.as(Effect.logError("What a plugin has threads wait for is not known", { plugin, defect }), []),
          ),
        ),
      { concurrency: "unbounded" },
    );
    const byThread = Map.groupBy(others.flat(), ({ threadId }) => threadId);
    const own = yield* ask(ids === undefined ? store.goingOn([...byThread.keys()]) : store.known(ids));
    return own.map(({ id, isWorking, owed, own: ofLoft }): KnownWaits => ({
      id,
      isWorking,
      owed,
      own: [...ofLoft, ...(byThread.get(id) ?? []).map(({ one }) => one)],
    }));
  });

  const of = Effect.fn("Waiting.of")(function* (id: ThreadId) {
    const ids = new Set([id]);
    let found: ReadonlyArray<KnownWaits> = [];
    let before = 0;
    // With those that are to answer it, those that are to answer these, and so on. All of them anew each time, so that
    // what counts is of one moment: one that has answered and rests since would look as if it never answered.
    while (before !== ids.size) {
      before = ids.size;
      found = yield* known([...ids]);
      found.forEach(({ owed }) => {
        owed.forEach(({ threadId }) => ids.add(threadId));
      });
    }
    const asRested = found.map((one) => (one.id === id ? Object.assign({}, one, { isWorking: false }) : one));
    return waitsAmong(asRested).get(id) ?? [];
  });

  const allInWaiting = Effect.map(
    Effect.suspend(() => known()),
    (all) => new Map([...waitsAmong(all)].filter(([, waits]) => waits.length > 0)),
  ).pipe(Effect.withSpan("Waiting.all"));

  const register = Effect.fn("Waiting.register")((plugin: PluginId, waits: WaitingFor) =>
    Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => {
          const one = { plugin, waits };
          ofPlugins.add(one);
          return one;
        }),
        (one) => Effect.sync(() => ofPlugins.delete(one)),
      ),
    ),
  );

  return Waiting.of({ of, all: allInWaiting, register });
};

export const WaitingLive = Layer.effect(Waiting, Effect.map(makeWaitingQueries(), makeWaiting));
