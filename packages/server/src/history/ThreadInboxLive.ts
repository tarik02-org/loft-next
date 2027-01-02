import { CallId } from "@loft/domain/CallId";
import { partOf } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { storableJson } from "@loft/database/storable";
import { apart, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { InstructionsItem, MessageItem } from "@loft/domain/Thread";
import type { ThreadId, ReportItem } from "@loft/domain/Thread";
import type { TokenId } from "@loft/domain/Auth";
import type { ProjectId } from "@loft/domain/Project";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { jsonOfMark, MarkColumn } from "./Mark.ts";
import type { Mark } from "./Mark.ts";
import {
  answeredKey,
  LastAsked,
  Question,
  reportKey,
  StoredMessage,
  TakenMessage,
  ThreadInbox,
  triedKey,
  Unanswered,
  WaitingMessage,
} from "./ThreadInbox.ts";

const asMessages = rows(StoredMessage);
const waitingApart = apart(WaitingMessage);
const asTaken = rows(TakenMessage);
const asTogether = rows(Schema.Struct({ id: Schema.String, message: MessageItem, ceiling: MarkColumn }));
const asThrottled = rows(Schema.Struct({ id: Schema.String, ceiling: MarkColumn, isFromOutside: Schema.Boolean }));
const asMarks = rows(Schema.Struct({ ceiling: MarkColumn }));
const asTimes = rows(Schema.Struct({ at: Schema.Finite }));
const asQuestions = rows(Question);
const asUnanswered = rows(Unanswered);
const asAsked = rows(LastAsked);
const asScripts = rows(Schema.Struct({ script: CallId }));
const asIds = rows(Schema.Struct({ id: Schema.String }));
const asInstructions = rows(Schema.Struct({ instructions: Schema.NullOr(InstructionsItem) }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asUnread = rows(Schema.Struct({ coming: Schema.Int, stopped: Schema.Int }));
const encodeInstructions = Schema.encodeSync(Schema.fromJsonString(InstructionsItem));
const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(MessageItem));

const idsOf = (found: ReadonlyArray<{ readonly id: string }>) => found.map(({ id }) => id);
const countOf = ([row]: ReadonlyArray<{ readonly count: number }>) => row?.count ?? 0;

/** Matches `thread_inbox_agent_task` for tasks sent by another agent without a `by` caller. */
export const isAgentTask = (sql: SqlClient.SqlClient, message: Statement.Fragment): Statement.Fragment =>
  sql`${message}->>'_tag' = 'User' AND ${message}->>'from' = 'agent' AND ${message}->'by' IS NULL`;

export const makeThreadInbox = Effect.fn("makeThreadInbox")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const hasOthers = sql`EXISTS (SELECT 1 FROM thread_inbox o WHERE o.with_id = thread_inbox.id)`;

  const waitingColumns = sql`
    id::text, ${millisOf(sql, "created_at")} AS at, message, held AND delivered_at IS NULL AS "isHeld",
    throttled AS "isThrottled", ${hasOthers} AS "hasOthers", instructions IS NOT NULL AS "hasInstructions", ceiling
  `;

  const deliveredPosition = Effect.fn("ThreadInbox.deliveredPosition")((id: ThreadId, messageId: string) =>
    sql`
      SELECT position::float8 AS position FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND id = ${uuid(messageId)} AND position IS NOT NULL
    `.pipe(
      rows(Schema.Struct({ position: Schema.Int })),
      Effect.map(([one]) => one?.position),
    ),
  );

  const all = sql`
    SELECT id::text, thread_id::text AS "threadId", key, message, held AS "isHeld",
      delivered_at IS NOT NULL AS "isDelivered", position::float8 AS position, ceiling
    FROM thread_inbox ORDER BY seq
  `.pipe(asMessages);

  const waiting = Effect.fn("ThreadInbox.waiting")((id: ThreadId) =>
    sql`
      SELECT ${waitingColumns} FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL AND with_id IS NULL ORDER BY seq
    `.pipe(waitingApart),
  );

  const untaken = Effect.fn("ThreadInbox.untaken")((id: ThreadId) =>
    sql`
      SELECT ${waitingColumns} FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND message IS NOT NULL AND position IS NULL AND (
        delivered_at IS NULL
        -- One that was handed over before another that was taken was lost on the way, as was one of an agent that is done.
        OR (EXISTS (SELECT 1 FROM threads WHERE threads.id = thread_inbox.thread_id AND state <> 'idle') AND NOT EXISTS (
          SELECT 1 FROM thread_inbox later WHERE later.thread_id = thread_inbox.thread_id
            AND later.position IS NOT NULL AND later.delivered_at > thread_inbox.delivered_at
        ))
      ) ORDER BY seq
    `.pipe(
      waitingApart,
      Effect.map(({ fitting }) => fitting),
    ),
  );

  const idsWaiting = Effect.fn("ThreadInbox.idsWaiting")((id: ThreadId) =>
    sql`SELECT id::text FROM thread_inbox WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL ORDER BY seq`.pipe(
      asIds,
      Effect.map(idsOf),
    ),
  );

  const countWaiting = Effect.fn("ThreadInbox.countWaiting")((id: ThreadId, keyStart: string) =>
    sql`
      SELECT count(*)::int AS count FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL AND starts_with(key, ${keyStart})
    `.pipe(asCounts, Effect.map(countOf)),
  );

  const countUnread = Effect.fn("ThreadInbox.countUnread")((id: ThreadId, keys: ReadonlyArray<string>) =>
    sql`
      SELECT count(*) FILTER (WHERE delivered_at IS NULL AND NOT held)::int AS coming,
        count(*) FILTER (WHERE message IS NULL OR (delivered_at IS NULL AND held))::int AS stopped
      FROM thread_inbox WHERE thread_id = ${uuid(id)} AND key = ANY(${keys}::text[])
    `.pipe(
      asUnread,
      Effect.map(([found]) => found ?? { coming: 0, stopped: 0 }),
    ),
  );

  const has = Effect.fn("ThreadInbox.has")(function* (id: ThreadId, key: string) {
    return (yield* sql`SELECT 1 FROM thread_inbox WHERE thread_id = ${uuid(id)} AND key = ${key}`).length > 0;
  });

  const takeBack = Effect.fn("ThreadInbox.takeBack")(function* (id: ThreadId, party: TokenId) {
    const taken = yield* sql`
      UPDATE thread_inbox SET delivered_at = ${yield* now}, message = NULL, throttled = false
      WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(ceiling) AS one WHERE one->>'id' = ${party})
      RETURNING id
    `;
    return taken.length;
  });

  const takeOut = Effect.fn("ThreadInbox.takeOut")(function* (id: ThreadId, messageId: string) {
    const taken = yield* sql`
      UPDATE thread_inbox SET delivered_at = ${yield* now}, message = NULL
      WHERE id = ${uuid(messageId)} AND thread_id = ${uuid(id)} AND held AND delivered_at IS NULL RETURNING id
    `;
    if (taken.length > 0) {
      yield* sql`
        UPDATE thread_inbox SET with_id = NULL, held = false
        WHERE with_id = ${uuid(messageId)} AND delivered_at IS NULL AND message->>'wake' = 'false'
      `;
      return "taken";
    }
    const there = yield* sql`
      SELECT 1 FROM thread_inbox
      WHERE id = ${uuid(messageId)} AND thread_id = ${uuid(id)} AND message IS NOT NULL
    `;
    return there.length > 0 ? "had" : undefined;
  });

  const reword = Effect.fn("ThreadInbox.reword")(function* (id: ThreadId, key: string, text: string) {
    const reworded = yield* sql`
      UPDATE thread_inbox SET message = jsonb_set(message, '{text}', ${storableJson(JsonText.of(text))}::text::jsonb)
      WHERE thread_id = ${uuid(id)} AND key = ${key} AND delivered_at IS NULL AND message->>'_tag' = 'User'
      RETURNING id
    `;
    return reworded.length > 0;
  });

  const withdraw = Effect.fn("ThreadInbox.withdraw")(function* (id: ThreadId, key: string) {
    const withdrawn = yield* sql`
      UPDATE thread_inbox SET delivered_at = ${yield* now}, message = NULL, throttled = false
      WHERE thread_id = ${uuid(id)} AND key = ${key} AND delivered_at IS NULL RETURNING id
    `;
    return withdrawn.length > 0;
  });

  const questions = Effect.fn("ThreadInbox.questions")((id: ThreadId) =>
    sql`
      SELECT id::text, asked_by::text AS "askedBy", delivered_at IS NOT NULL AS "isDelivered" FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND asked_by IS NOT NULL ORDER BY seq
    `.pipe(asQuestions),
  );

  const unanswered = Effect.fn("ThreadInbox.unanswered")(function* (id?: ThreadId) {
    const those = id === undefined ? sql`t.state <> 'running'` : sql`t.id = ${uuid(id)}`;
    return yield* sql`
      WITH latest_task AS (
        SELECT m.id, m.thread_id, coalesce(t.parent_id, t.started_by) AS asker,
          m.created_at, m.delivered_at, m.seq, m.script, r.created_at AS reported_at
        FROM threads t
        CROSS JOIN LATERAL (
          SELECT i.id, i.thread_id, i.created_at, i.delivered_at, i.seq, i.script
          FROM thread_inbox i
          WHERE i.thread_id = t.id AND ${isAgentTask(sql, sql`i.message`)}
          ORDER BY i.seq DESC LIMIT 1
        ) m
        LEFT JOIN thread_inbox r ON r.thread_id = coalesce(t.parent_id, t.started_by)
          AND r.key = ${reportKey("")}::text || m.id
        WHERE ${those} AND (t.parent_id IS NOT NULL OR (t.started_by IS NOT NULL AND t.is_awaited))
      )
      SELECT a.id::text, a.thread_id::text AS "threadId", a.asker::text AS "askedBy",
        ${millisOf(sql, "a.created_at")} AS at, a.is_task AS "isTask", a.delivered_at IS NOT NULL AS "isDelivered",
        EXISTS (SELECT 1 FROM scripts s WHERE s.thread_id = a.asker AND s.call_id = a.script) AS "isForScript"
      FROM (
        SELECT lt.id, lt.thread_id, lt.asker, first.created_at, lt.delivered_at, lt.seq, lt.script, true AS is_task
        FROM latest_task lt
        CROSS JOIN LATERAL (
          SELECT min(i.created_at) AS created_at FROM thread_inbox i
          WHERE i.thread_id = lt.thread_id AND ${isAgentTask(sql, sql`i.message`)} AND i.seq > coalesce((
            SELECT max(d.seq) FROM thread_inbox d
            JOIN thread_inbox r ON r.thread_id = lt.asker AND r.key = ${reportKey("")}::text || d.id
            WHERE d.thread_id = lt.thread_id
          ), 0)
        ) first
        WHERE lt.reported_at IS NULL
        UNION ALL
        SELECT l.id, l.thread_id, lt.asker, l.created_at, l.delivered_at, l.seq, l.script, true AS is_task
        FROM latest_task lt
        CROSS JOIN LATERAL (
          SELECT i.id, i.thread_id, i.created_at, i.delivered_at, i.seq, i.script
          FROM thread_inbox i
          WHERE i.thread_id = lt.thread_id AND starts_with(i.key, ${answeredKey("")})
            AND i.created_at > lt.reported_at
          ORDER BY i.seq DESC LIMIT 1
        ) l
        WHERE lt.reported_at IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM thread_inbox o
          WHERE o.thread_id = lt.asker AND o.key = ${reportKey("")}::text || l.id
        )
        UNION ALL
        SELECT m.id, m.thread_id, m.asked_by, m.created_at, m.delivered_at, m.seq, m.script, false AS is_task
        FROM threads t JOIN thread_inbox m ON m.thread_id = t.id
        WHERE ${those} AND m.asked_by IS NOT NULL
      ) a ORDER BY a.is_task DESC, a.seq
    `.pipe(asUnanswered);
  });

  const settle = Effect.fn("ThreadInbox.settle")(function* (messageId: string) {
    yield* sql`UPDATE thread_inbox SET asked_by = NULL WHERE id = ${uuid(messageId)}`;
  });

  const isAsking = Effect.fn("ThreadInbox.isAsking")(function* (id: ThreadId) {
    const open = yield* sql`
      SELECT 1 FROM thread_inbox WHERE asked_by = ${id} OR (
        thread_id = ${uuid(id)} AND delivered_at IS NULL AND NOT held AND message->>'_tag' = 'Report'
      ) LIMIT 1
    `;
    return open.length > 0;
  });

  const countBegunOutside = Effect.fn("ThreadInbox.countBegunOutside")((id: ProjectId) =>
    Effect.flatMap(now, (time) =>
      sql`
        SELECT count(*)::int AS count FROM projects p JOIN threads t ON t.project_id = p.id
        JOIN thread_inbox i ON i.thread_id = t.id
        WHERE (p.id = ${id} OR (p.parent_id = ${id} AND NOT EXISTS (
            SELECT 1 FROM threads o WHERE o.project_id = p.id AND o.created_at < t.created_at
          ))) AND i.message->>'from' = 'outside' AND i.created_at > ${time} - interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM thread_inbox e WHERE e.thread_id = t.id AND e.seq < i.seq)
      `.pipe(asCounts, Effect.map(countOf)),
    ),
  );

  const lastTask = Effect.fn("ThreadInbox.lastTask")((id: ThreadId) =>
    sql`
      SELECT id::text FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND ${isAgentTask(sql, sql`message`)}
      ORDER BY seq DESC LIMIT 1
    `.pipe(
      asIds,
      Effect.map(([task]) => task?.id),
    ),
  );

  const throttled = Effect.fn("ThreadInbox.throttled")((id: ThreadId) =>
    sql`
      SELECT id::text, ceiling, message->>'from' IS NOT DISTINCT FROM 'outside' AS "isFromOutside" FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL AND throttled AND NOT held AND message->>'wake' IS DISTINCT FROM 'false'
      ORDER BY seq
    `.pipe(asThrottled),
  );

  const part = Effect.fn("ThreadInbox.part")(function* (messageIds: ReadonlyArray<string>) {
    yield* sql`
      UPDATE thread_inbox SET held = false, throttled = true
      WHERE id = ANY(${uuids(messageIds)}::uuid[]) AND delivered_at IS NULL AND held
    `;
  });

  const release = Effect.fn("ThreadInbox.release")(function* (messageIds: ReadonlyArray<string>, at: number) {
    const [first] = messageIds;
    if (first !== undefined) {
      yield* sql`
        UPDATE thread_inbox SET throttled = false, with_id = CASE WHEN id IS DISTINCT FROM ${uuid(first)} THEN ${first}::uuid END,
          woke_at = CASE WHEN id = ${uuid(first)} THEN ${timeOf(at)} END
        WHERE id = ANY(${uuids(messageIds)}::uuid[])
      `;
    }
  });

  const attachNotes = Effect.fn("ThreadInbox.attachNotes")(function* (messageId: string, notes: ReadonlyArray<string>) {
    yield* sql`UPDATE thread_inbox SET with_id = ${uuid(messageId)} WHERE id = ANY(${uuids(notes)}::uuid[])`;
  });

  const toldWith = Effect.fn("ThreadInbox.toldWith")((messageId: string) =>
    sql`SELECT id::text, message, ceiling FROM thread_inbox WHERE with_id = ${uuid(messageId)} ORDER BY seq`.pipe(
      asTogether,
    ),
  );

  const setWoke = Effect.fn("ThreadInbox.setWoke")(function* (messageId: string, at: number) {
    yield* sql`
      UPDATE thread_inbox SET woke_at = ${timeOf(at)}
      WHERE id = ${uuid(messageId)} AND woke_at IS NULL
    `;
  });

  const wokeAt = Effect.fn("ThreadInbox.wokeAt")((id: ThreadId, after: number, most: number) =>
    sql`
      SELECT ${millisOf(sql, "woke_at")} AS at FROM thread_inbox
      WHERE thread_id = ${uuid(id)} AND woke_at > ${timeOf(after)}
      ORDER BY thread_inbox.woke_at DESC LIMIT ${most}
    `.pipe(
      asTimes,
      Effect.map((found) => found.map(({ at }) => at)),
    ),
  );

  const lastAsked = Effect.fn("ThreadInbox.lastAsked")((id: ThreadId, by: ThreadId, isTasked: boolean) =>
    sql`
      SELECT m.id::text, r.message AS report, r.ceiling,
        r.id IS NULL AND (m.asked_by IS NOT NULL OR m.message->'by' IS NULL) AS "isOpen"
      FROM thread_inbox m LEFT JOIN thread_inbox r ON r.thread_id = ${by} AND r.key = ${reportKey("")}::text || m.id
      WHERE m.thread_id = ${uuid(id)} AND (
        (${isTasked}::boolean AND ${isAgentTask(sql, sql`m.message`)})
        OR (
          (m.message->>'_tag' = 'Restart' OR m.message->>'from' = 'agent')
          AND m.message->'by'->>'threadId' = ${by} AND (m.message->'by'->>'isAwaited')::boolean
        )
      )
      ORDER BY m.seq DESC LIMIT 1
    `.pipe(
      asAsked,
      Effect.map(([asked]) => asked),
    ),
  );

  const answerTo = Effect.fn("ThreadInbox.answerTo")(function* (messageId: string, script: CallId) {
    yield* sql`UPDATE thread_inbox SET script = ${script} WHERE id = ${uuid(messageId)}`;
  });

  const scriptFor = Effect.fn("ThreadInbox.scriptFor")((messageId: string, asker: ThreadId) =>
    sql`
      SELECT m.script FROM thread_inbox m JOIN scripts s ON s.thread_id = ${asker} AND s.call_id = m.script
      WHERE m.id = ${uuid(messageId)}
    `.pipe(
      asScripts,
      Effect.map(([found]) => found?.script),
    ),
  );

  const keepFor = Effect.fn("ThreadInbox.keepFor")(function* (
    id: ThreadId,
    report: ReportItem,
    key: string,
    script: CallId,
    ceiling: Mark | null,
  ) {
    const time = yield* now;
    const json = storableJson(yield* Effect.orDie(encodeMessage(report)));
    const kept = yield* sql`
      INSERT INTO thread_inbox (thread_id, message, key, script, ceiling, delivered_at, created_at) VALUES (
        ${id}, ${json}::text::jsonb, ${key}, ${script}, ${yield* jsonOfMark(ceiling)}::text::jsonb, ${time}, ${time}
      )
      ON CONFLICT (thread_id, key) DO NOTHING RETURNING id
    `;
    return kept.length > 0;
  });

  const addHeld = Effect.fn("ThreadInbox.addHeld")(function* (
    id: ThreadId,
    message: MessageItem,
    key: string,
    ceiling: Mark | null,
  ) {
    const json = storableJson(yield* Effect.orDie(encodeMessage(message)));
    yield* sql`
      INSERT INTO thread_inbox (thread_id, message, key, held, ceiling, created_at)
      VALUES (
        ${id}, ${json}::text::jsonb, ${key}, true, ${yield* jsonOfMark(ceiling)}::text::jsonb, ${yield* now}
      )
      ON CONFLICT (thread_id, key) DO NOTHING
    `;
  });

  const takeKept = Effect.fn("ThreadInbox.takeKept")(function* (id: ThreadId, key: string) {
    const [kept] = yield* sql`
      UPDATE thread_inbox SET script = NULL, delivered_at = coalesce(delivered_at, ${yield* now})
      WHERE thread_id = ${id} AND key = ${key} RETURNING ceiling
    `.pipe(asMarks);
    return kept?.ceiling ?? null;
  });

  const letGoOf = Effect.fn("ThreadInbox.letGoOf")(function* (id: ThreadId, script: CallId, isStopped: boolean) {
    yield* sql`
      UPDATE thread_inbox SET script = NULL, delivered_at = NULL, held = ${isStopped}, throttled = ceiling IS NOT NULL
      WHERE thread_id = ${id} AND script = ${script} AND message->>'_tag' = 'Report'
    `;
  });

  const add = Effect.fn("ThreadInbox.add")(function* (
    id: ThreadId,
    message: MessageItem,
    key: string | null,
    more: { readonly ceiling: Mark | null; readonly script?: CallId | undefined; readonly isThrottled?: boolean },
  ) {
    const json = storableJson(yield* Effect.orDie(encodeMessage(message)));
    const asker =
      (message._tag === "User" || message._tag === "Restart") && message.by?.isAwaited === true
        ? message.by.threadId
        : null;
    const added = yield* sql`
      INSERT INTO thread_inbox (thread_id, message, key, asked_by, script, throttled, ceiling, created_at) VALUES (
        ${id}, ${json}::text::jsonb, ${key}, ${asker}::uuid, ${more.script ?? null}, ${more.isThrottled === true},
        ${yield* jsonOfMark(more.ceiling)}::text::jsonb, ${yield* now}
      )
      ON CONFLICT (thread_id, key) DO NOTHING RETURNING id::text
    `.pipe(asIds);
    if (asker !== null && added.length > 0) {
      yield* sql`
        UPDATE thread_inbox SET asked_by = NULL
        WHERE thread_id = ${id} AND asked_by = ${asker} AND NOT id = ANY(${uuids(idsOf(added))}::uuid[])
      `;
    }
    return added.length > 0;
  }, partOf(sql.withTransaction));

  const sendAgain = Effect.fn("ThreadInbox.sendAgain")(function* (messageId: string, key: string) {
    yield* sql`
      INSERT INTO thread_inbox (thread_id, message, key, ceiling, created_at)
      SELECT thread_id, message, ${key}, ceiling, ${yield* now} FROM thread_inbox WHERE id = ${uuid(messageId)}
      ON CONFLICT (thread_id, key) DO NOTHING
    `;
  });

  const withhold = Effect.fn("ThreadInbox.withhold")(function* (id: ThreadId, key: string) {
    const time = yield* now;
    const withheld = yield* sql`
      INSERT INTO thread_inbox (thread_id, key, delivered_at, created_at) VALUES (${id}, ${key}, ${time}, ${time})
      ON CONFLICT (thread_id, key) DO NOTHING RETURNING id
    `;
    return withheld.length > 0;
  });

  const hold = Effect.fn("ThreadInbox.hold")(function* (id: ThreadId) {
    yield* sql`UPDATE thread_inbox SET held = true WHERE thread_id = ${uuid(id)} AND delivered_at IS NULL`;
  });

  const setAside = Effect.fn("ThreadInbox.setAside")((messageIds: ReadonlyArray<string>) =>
    sql`
      -- Held alone would be a stop by the person, after which nothing wakes the thread.
      UPDATE thread_inbox SET held = true, throttled = true
      WHERE id = ANY(${uuids(messageIds)}::uuid[]) AND NOT (held AND throttled) RETURNING id::text
    `.pipe(asIds, Effect.map(idsOf)),
  );

  const letGo = Effect.fn("ThreadInbox.letGo")(function* (messageIds: ReadonlyArray<string>) {
    yield* sql`UPDATE thread_inbox SET held = false, throttled = false WHERE id = ANY(${uuids(messageIds)}::uuid[])`;
  });

  const putLast = Effect.fn("ThreadInbox.putLast")(function* (messageIds: ReadonlyArray<string>) {
    for (const id of messageIds) {
      yield* sql`UPDATE thread_inbox SET seq = DEFAULT WHERE id = ${uuid(id)}`;
    }
  }, sql.withTransaction);

  const setInstructions = Effect.fn("ThreadInbox.setInstructions")(function* (
    messageId: string,
    instructions: InstructionsItem | null,
  ) {
    const value = instructions === null ? null : storableJson(encodeInstructions(instructions));
    yield* sql`UPDATE thread_inbox SET instructions = ${value}::jsonb WHERE id = ${uuid(messageId)}`;
  });

  const instructionsWith = Effect.fn("ThreadInbox.instructionsWith")((messageId: string) =>
    sql`SELECT instructions FROM thread_inbox WHERE id = ${uuid(messageId)}`.pipe(
      asInstructions,
      Effect.map(([row]) => row?.instructions ?? undefined),
    ),
  );

  const setDelivered = Effect.fn("ThreadInbox.setDelivered")(function* (messageId: string) {
    yield* sql`
      UPDATE thread_inbox SET delivered_at = coalesce(delivered_at, ${yield* now})
      WHERE id = ${uuid(messageId)} OR with_id = ${uuid(messageId)}
    `;
  });

  const giveBack = Effect.fn("ThreadInbox.giveBack")(function* (id: ThreadId, messageId: string) {
    yield* sql`
      UPDATE thread_inbox SET delivered_at = NULL, held = true, instructions = NULL
      WHERE thread_id = ${uuid(id)} AND (id = ${uuid(messageId)} OR with_id = ${uuid(messageId)})
        AND position IS NULL AND message IS NOT NULL
    `;
  });

  const discard = Effect.fn("ThreadInbox.discard")(function* (messageId: string) {
    yield* sql`
      UPDATE thread_inbox SET delivered_at = ${yield* now}, message = NULL
      WHERE id = ${uuid(messageId)} AND position IS NULL
    `;
    yield* sql`
      UPDATE thread_inbox SET with_id = NULL, delivered_at = NULL, held = false
      WHERE with_id = ${uuid(messageId)} AND position IS NULL AND message IS NOT NULL
    `;
  });

  const retry = Effect.fn("ThreadInbox.retry")((id: ThreadId) =>
    sql`
      UPDATE thread_inbox SET delivered_at = NULL
      WHERE thread_id = ${uuid(id)} AND message->>'_tag' = 'Restart' AND position IS NULL AND EXISTS (
        SELECT 1 FROM thread_inbox tried
        WHERE tried.thread_id = thread_inbox.thread_id AND tried.key = ${triedKey("")} || thread_inbox.id::text
      )
      RETURNING id::text
    `.pipe(asIds, Effect.map(idsOf)),
  );

  const take = Effect.fn("ThreadInbox.take")((id: ThreadId, messageId: string, position: number) =>
    Effect.flatMap(now, (time) =>
      sql`
        UPDATE thread_inbox SET delivered_at = coalesce(delivered_at, ${time}), position = coalesce(position, ${position})
        WHERE id = ${uuid(messageId)} AND thread_id = ${id} AND message IS NOT NULL
        RETURNING message, instructions, ceiling, position = ${position} AS "isNew", ${hasOthers} AS "hasOthers"
      `.pipe(
        asTaken,
        Effect.map(([taken]) => taken),
      ),
    ),
  );

  const place = Effect.fn("ThreadInbox.place")(function* (messageId: string, position: number) {
    yield* sql`UPDATE thread_inbox SET position = ${position} WHERE id = ${uuid(messageId)}`;
  });

  return ThreadInbox.of({
    deliveredPosition,
    all,
    waiting,
    untaken,
    idsWaiting,
    countWaiting,
    countUnread,
    has,
    takeBack,
    takeOut,
    reword,
    withdraw,
    questions,
    unanswered,
    settle,
    isAsking,
    countBegunOutside,
    lastTask,
    throttled,
    part,
    release,
    attachNotes,
    toldWith,
    setWoke,
    wokeAt,
    lastAsked,
    answerTo,
    scriptFor,
    keepFor,
    addHeld,
    takeKept,
    letGoOf,
    add,
    sendAgain,
    withhold,
    hold,
    setAside,
    letGo,
    putLast,
    setInstructions,
    instructionsWith,
    setDelivered,
    giveBack,
    discard,
    retry,
    take,
    place,
  });
});

export const ThreadInboxLive = Layer.effect(ThreadInbox, makeThreadInbox());
