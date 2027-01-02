import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { storableJson } from "@loft/database/storable";
import { CallId } from "@loft/domain/CallId";
import * as Request from "@loft/domain/Request";
import type { Answer, Ask, Ending, RequestId, Withdrawn } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { ThreadId } from "@loft/domain/Thread";
import { isThreadThere } from "../history/thatAreThere.ts";
import { workFrom } from "../history/workLine.ts";
import { OnCard, OpenLeave, RequestStore } from "./RequestStore.ts";
import type { RequestPlace, Unwanted } from "./RequestStore.ts";

const Row = Schema.Struct({
  ...Request.Request.fields,
  leftAt: Schema.NullOr(Schema.Finite),
  goesOnAt: Schema.NullOr(Schema.Finite),
  held: Schema.NullOr(Schema.Struct({ until: Schema.Finite, lasted: Schema.Finite })),
  programs: Schema.NullOr(Schema.Array(Schema.String)),
});
const requestOf = ({ leftAt, goesOnAt, held, programs, ...request }: typeof Row.Type): Request.Request => ({
  ...request,
  ...(leftAt === null ? {} : { leftAt }),
  ...(goesOnAt === null ? {} : { goesOnAt }),
  ...(held === null ? {} : { held }),
  ...(programs === null ? {} : { programs }),
});
const asRequests = rows(Row);
const LateRow = Schema.Struct({
  ...Row.fields,
  answeredAt: Schema.NullOr(Schema.Finite),
  usedBy: Schema.NullOr(CallId),
  mark: Schema.NullOr(Schema.String),
  behind: Schema.NullOr(Schema.Array(Schema.String)),
});
const lateOf = ({ answeredAt, usedBy, mark, behind, ...row }: typeof LateRow.Type) => ({
  request: requestOf(row),
  answeredAt,
  usedBy,
  mark,
  behind,
});
const asTold = rows(LateRow.mapFields(({ usedBy }) => ({ usedBy })));
const asOnCards = rows(OnCard);
const asOpenLeaves = rows(OpenLeave);
const encodePrograms = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeAsk = Schema.encodeEffect(Schema.fromJsonString(Request.Ask));
const encodeEnding = Schema.encodeEffect(Schema.fromJsonString(Request.Ending));
const askJson = (ask: Request.Ask) => Effect.map(Effect.orDie(encodeAsk(ask)), storableJson);
const endingJson = (ending: Request.Ending) => Effect.map(Effect.orDie(encodeEnding(ending)), storableJson);

export const makeRequestStore = Effect.fn("makeRequestStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("requests", Row);
  const lateFitting = (yield* makeFitting())("requests", LateRow);
  const columns = sql`
    o.id::text, o.thread_id::text AS "threadId", o.call_id AS "callId", o.ask, o.answer, o.programs,
    ${millisOf(sql, "o.created_at")} AS "createdAt", ${millisOf(sql, "o.left_at")} AS "leftAt",
    ${millisOf(sql, "o.goes_on_at")} AS "goesOnAt",
    CASE WHEN o.goes_on_at IS NOT NULL AND o.held_until IS NOT NULL THEN jsonb_build_object(
      'until', ${millisOf(sql, "o.held_until")}, 'lasted', extract(epoch FROM o.held_for) * 1000
    ) END AS held
  `;
  const found = (condition: Statement.Fragment) =>
    sql`SELECT ${columns} FROM requests o WHERE ${condition} ORDER BY o.created_at, o.id`;
  const late = (condition: Statement.Fragment) =>
    Effect.map(
      sql`
        SELECT ${columns}, ${millisOf(sql, "o.answered_at")} AS "answeredAt", o.used_by AS "usedBy",
          o.call_mark AS mark, o.behind
        FROM requests o WHERE o.left_at IS NOT NULL AND ${condition} ORDER BY o.created_at, o.id
      `.pipe(lateFitting),
      (all) => all.map(lateOf),
    );
  const one = (condition: Statement.Fragment) =>
    Effect.map(found(condition).pipe(asRequests), ([row]) => (row === undefined ? undefined : requestOf(row)));
  const shown = (condition: Statement.Fragment) =>
    Effect.map(found(condition).pipe(fitting), (all) => all.map(requestOf));

  const at = ({ threadId, callId, key }: RequestPlace) =>
    sql`thread_id = ${threadId} AND call_id = ${callId} AND key = ${key}`;
  const plain = (ask: Statement.Fragment) =>
    sql`${ask} #- '{asked,unsure}' #- '{asked,risk}' #- '{asked,isAnother}' #- '{asked,goesBy}' #- '{asked,chains}'`;
  const asksThis = (json: string) => sql`${plain(sql`ask`)} = ${plain(sql`${json}::text::jsonb`)}`;
  const isQuestions = sql`ask->>'_tag' = 'Questions'`;
  const conditionOf = (which: Unwanted) => {
    switch (which._tag) {
      case "Place":
        return at(which.place);
      case "Call":
        return sql`thread_id = ${which.threadId} AND left_at IS NULL
          AND (call_id = ${which.callId} OR starts_with(call_id, ${`${which.callId}/`}))`;
      case "Left":
        return sql`left_at IS NOT NULL AND thread_id IN (
          SELECT t.id FROM threads t WHERE t.id = ${uuid(which.threadId)} OR t.parent_id = ${uuid(which.threadId)}
        )`;
      case "One":
        return sql`id = ${uuid(which.id)}`;
      case "Settled":
        return sql`(left_at IS NOT NULL OR (${isQuestions} AND ask->>'isAwaited' = 'false')) AND thread_id IN (
          SELECT t.id FROM threads t JOIN projects p ON p.id = t.project_id WHERE p.settled
        )`;
    }
  };

  /** All of the work that a thread is of, as `whole`. */
  const wholeOf = (id: ThreadId) => sql`${workFrom(sql, id)}, whole AS (
    SELECT id FROM (SELECT w.id FROM work w ORDER BY w.far DESC LIMIT 1) AS root
    UNION
    SELECT t.id FROM threads t JOIN whole w ON t.parent_id = w.id OR t.started_by = w.id
  )`;

  const get = Effect.fn("RequestStore.get")((id: RequestId) => one(sql`o.id = ${uuid(id)}`));
  const atInStore = Effect.fn("RequestStore.at")((place: RequestPlace) => one(at(place)));

  const isSame = Effect.fn("RequestStore.isSame")(function* (place: RequestPlace, ask: Ask) {
    const same = yield* sql`SELECT 1 FROM requests WHERE ${at(place)} AND ${asksThis(yield* askJson(ask))}`;
    return same.length > 0;
  });

  const forgetOther = Effect.fn("RequestStore.forgetOther")(function* (place: RequestPlace, ask: Ask) {
    yield* sql`DELETE FROM requests WHERE ${at(place)} AND NOT ${asksThis(yield* askJson(ask))}`;
  });

  const add: RequestStore["Service"]["add"] = Effect.fn("RequestStore.add")(function* (
    { threadId, callId, key },
    { ask, programs, answer, mark, behind, goesOnAfter },
  ) {
    const time = yield* now;
    const given = answer === null ? null : yield* endingJson(answer);
    const by = programs === undefined ? null : yield* Effect.orDie(encodePrograms(programs));
    const added = yield* sql`
      INSERT INTO requests (thread_id, call_id, key, call_mark, behind, ask, programs, answer, answered_at, created_at, goes_on_at)
      VALUES (
        ${threadId}, ${callId}, ${key}, ${mark ?? null}, ${behind ?? null}::text[], ${yield* askJson(ask)}::text::jsonb, ${by}::text::jsonb,
        ${given}::text::jsonb, CASE WHEN ${given}::text IS NOT NULL THEN ${time} END, ${time},
        ${time} + make_interval(secs => ${goesOnAfter === undefined ? null : goesOnAfter / 1000}::float8)
      )
      ON CONFLICT (thread_id, call_id, key) DO NOTHING RETURNING id
    `;
    if (added.length === 0 && mark !== undefined) {
      yield* sql`
        UPDATE requests SET call_mark = ${mark}, behind = ${behind ?? null}::text[]
        WHERE ${at({ threadId, callId, key })} AND answer IS NULL AND call_mark IS NULL
      `;
    }
    return added.length > 0;
  });

  const move = Effect.fn("RequestStore.move")(function* (place: RequestPlace, callId: CallId) {
    const moved = yield* sql`
      UPDATE requests SET call_id = ${callId} WHERE ${at(place)} AND answer IS NULL RETURNING id
    `;
    return moved.length > 0;
  });

  const setGoesOnAfter = Effect.fn("RequestStore.setGoesOnAfter")(function* (
    place: RequestPlace,
    after: number | undefined,
  ) {
    yield* sql`
      UPDATE requests SET goes_on_at =
        created_at + make_interval(secs => ${after === undefined ? null : after / 1000}::float8) + held_for
      WHERE ${at(place)} AND answer IS NULL AND left_at IS NULL
    `;
  });

  const hold = Effect.fn("RequestStore.hold")(function* (id: RequestId, lasts: number) {
    const time = yield* now;
    const until = sql`${time} + make_interval(secs => ${lasts / 1000}::float8)`;
    const more = sql`(${until} - greatest(${time}, held_until))`;
    yield* sql`
      UPDATE requests SET goes_on_at = goes_on_at + ${more}, held_for = held_for + ${more}, held_until = ${until}
      WHERE id = ${uuid(id)} AND answer IS NULL AND left_at IS NULL AND goes_on_at IS NOT NULL
        AND (held_until IS NULL OR held_until < ${until})
    `;
  });

  const leave = Effect.fn("RequestStore.leave")(function* (place: RequestPlace) {
    const time = yield* now;
    // Who waits has the time in milliseconds, and here it is finer.
    const left = yield* sql`
      UPDATE requests SET left_at = ${time}, goes_on_at = NULL
      WHERE ${at(place)} AND answer IS NULL AND left_at IS NULL
        AND (goes_on_at IS NULL OR goes_on_at <= ${time} + interval '2 milliseconds') RETURNING id
    `;
    return left.length > 0;
  });

  const leftIn = Effect.fn("RequestStore.leftIn")((id: ThreadId) =>
    late(sql`o.thread_id = ${uuid(id)} AND (o.answer IS NULL OR o.answer->>'_tag' = 'Approved')`),
  );

  const use = Effect.fn("RequestStore.use")(function* (id: RequestId, callId: CallId) {
    const used = yield* sql`
      UPDATE requests SET used_by = ${callId}
      WHERE id = ${uuid(id)} AND left_at IS NOT NULL AND answer->>'_tag' = 'Approved'
        AND (used_by IS NULL OR used_by = ${callId}) RETURNING id
    `;
    return used.length > 0;
  });

  const answerLeft = Effect.fn("RequestStore.answerLeft")(function* (id: RequestId, answer: Answer, callId: CallId) {
    const time = yield* now;
    const answered = yield* sql`
      UPDATE requests SET answer = ${yield* endingJson(answer)}::text::jsonb, answered_at = ${time}, told_at = ${time},
        used_by = ${callId}
      WHERE id = ${uuid(id)} AND left_at IS NOT NULL AND answer IS NULL RETURNING id
    `;
    return answered.length > 0;
  });

  const untold = Effect.map(
    late(sql`o.answer IS NOT NULL AND o.told_at IS NULL AND ${isThreadThere(sql, sql`o.thread_id`)}`),
    (all) => all.flatMap(({ request, answeredAt }) => (answeredAt === null ? [] : [{ request, answeredAt }])),
  );

  const setTold = Effect.fn("RequestStore.setTold")(function* (id: RequestId) {
    const told = yield* sql`
      UPDATE requests SET told_at = ${yield* now} WHERE id = ${uuid(id)} AND told_at IS NULL AND answer IS NOT NULL
      RETURNING used_by AS "usedBy"
    `.pipe(asTold);
    return told.some(({ usedBy }) => usedBy === null);
  });

  const answerInStore = Effect.fn("RequestStore.answer")(function* (id: RequestId, answer: Ending) {
    const json = yield* endingJson(answer);
    const taken = yield* sql`
      UPDATE requests SET answer = ${json}::text::jsonb, answered_at = ${yield* now}
      WHERE answer IS NULL AND id = ${uuid(id)} RETURNING id
    `;
    if (taken.length > 0) {
      return "first";
    }
    const same = yield* sql`SELECT 1 FROM requests WHERE id = ${uuid(id)} AND answer = ${json}::text::jsonb`;
    return same.length > 0 ? "same" : "late";
  });

  const amend = Effect.fn("RequestStore.amend")(function* (id: RequestId, answer: Ending) {
    yield* sql`
      UPDATE requests SET answer = ${yield* endingJson(answer)}::text::jsonb
      WHERE id = ${uuid(id)} AND answer IS NOT NULL
    `;
  });

  const withdraw = Effect.fn("RequestStore.withdraw")(function* (which: Unwanted, by: Withdrawn["by"]) {
    const condition = conditionOf(which);
    yield* sql`
      UPDATE requests SET answer = ${yield* endingJson({ _tag: "Withdrawn", by })}::text::jsonb, answered_at = ${yield* now}
      WHERE answer IS NULL AND ${isQuestions} AND ${condition}
    `;
    yield* sql`DELETE FROM requests WHERE answer IS NULL AND ${condition}`;
    // Last, as an answer may come in between.
    yield* sql`
      UPDATE requests SET told_at = coalesce(told_at, ${yield* now}), used_by = coalesce(used_by, call_id)
      WHERE left_at IS NOT NULL AND answer IS NOT NULL AND (told_at IS NULL OR used_by IS NULL) AND ${condition}
    `;
  });

  const credentialsAsked = Effect.map(
    shown(sql`o.answer IS NOT NULL AND o.ask->>'_tag' = 'Credential' AND ${isThreadThere(sql, sql`o.thread_id`)}`),
    (all) => all.toReversed(),
  );

  const open = shown(sql`o.answer IS NULL AND ${isThreadThere(sql, sql`o.thread_id`)}`);

  const ofThread = Effect.fn("RequestStore.ofThread")((id: ThreadId) =>
    shown(sql`o.thread_id IN (SELECT t.id FROM threads t WHERE t.id = ${uuid(id)} OR t.parent_id = ${uuid(id)})`),
  );

  const openInWork = Effect.fn("RequestStore.openInWork")((id: ThreadId) =>
    sql`
      WITH RECURSIVE ${wholeOf(id)}
      SELECT o.thread_id::text AS "threadId", o.ask->'action' AS action, o.ask->>'about' AS about,
        ${millisOf(sql, "o.created_at")} AS "createdAt", o.left_at IS NOT NULL AS "isLeft"
      FROM requests o JOIN whole w ON w.id = o.thread_id
      WHERE o.ask->>'_tag' = 'Approval' AND o.answer IS NULL ORDER BY o.created_at, o.id
    `.pipe(asOpenLeaves),
  );

  const declined = Effect.fn("RequestStore.declined")((id: ThreadId) =>
    sql`
      WITH RECURSIVE ${wholeOf(id)}, last AS (
        SELECT DISTINCT ON (o.ask->'action') o.ask, o.answer, o.answered_at
        FROM requests o JOIN whole w ON w.id = o.thread_id
        WHERE o.ask->>'_tag' = 'Approval' AND o.answer IS NOT NULL AND o.answer->'access' IS NULL
        ORDER BY o.ask->'action', o.answered_at DESC
      )
      SELECT l.ask->'action' AS action, l.ask->>'about' AS about, l.answer,
        ${millisOf(sql, "l.answered_at")} AS "answeredAt"
      FROM last l WHERE l.answer->>'_tag' = 'Declined' ORDER BY l.answered_at
    `.pipe(asOnCards),
  );

  const allowedOnce = Effect.fn("RequestStore.allowedOnce")(
    (ids: ReadonlyArray<ThreadId>, since: number, most: number) =>
      Effect.map(
        sql`
        SELECT o.ask->'action' AS action, o.ask->>'about' AS about, o.answer,
          ${millisOf(sql, "o.answered_at")} AS "answeredAt"
        FROM requests o
        WHERE o.thread_id = ANY(${uuids(ids)}::uuid[]) AND o.answered_at >= ${timeOf(since)}
          AND o.ask->>'_tag' = 'Approval' AND o.answer->>'_tag' = 'Approved'
          AND NOT o.answer ?| ARRAY['access', 'approver', 'longer']
        ORDER BY o.answered_at DESC LIMIT ${most}
      `.pipe(asOnCards),
        (all) => all.toReversed(),
      ),
  );

  return RequestStore.of({
    get,
    at: atInStore,
    isSame,
    forgetOther,
    add,
    move,
    setGoesOnAfter,
    hold,
    leave,
    leftIn,
    use,
    answerLeft,
    untold,
    setTold,
    answer: answerInStore,
    amend,
    withdraw,
    credentialsAsked,
    open,
    ofThread,
    openInWork,
    declined,
    allowedOnce,
  });
});

export const RequestStoreLive = Layer.effect(RequestStore, makeRequestStore());
