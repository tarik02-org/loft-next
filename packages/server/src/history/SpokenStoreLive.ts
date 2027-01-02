import { storableJson } from "@loft/database/storable";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { Chosen } from "@loft/domain/Profile";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { jsonOfMark } from "./Mark.ts";
import type { Mark } from "./Mark.ts";
import { SpokenItem, SpokenMessage, SpokenState, SpokenStore } from "./SpokenStore.ts";

const asSpoken = rows(SpokenMessage);
const asThreads = rows(Schema.Struct({ id: ThreadId }));
const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(SpokenItem));
const encodeState = Schema.encodeEffect(Schema.fromJsonString(SpokenState));

export const makeSpokenStore = Effect.fn("makeSpokenStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const those = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text, thread_id::text AS "threadId", key, message, ceiling, state, ${millisOf(sql, "created_at")} AS at
      FROM spoken_messages WHERE ${condition} ORDER BY seq
    `.pipe(asSpoken);

  const all = those(sql`true`);

  const ofThread = Effect.fn("SpokenStore.of")((id: ThreadId) => those(sql`thread_id = ${uuid(id)}`));

  const threads = sql`
    SELECT DISTINCT thread_id::text AS id FROM spoken_messages WHERE state->>'_tag' <> 'Failed'
  `.pipe(
    asThreads,
    Effect.map((found) => found.map(({ id }) => id)),
  );

  const has = Effect.fn("SpokenStore.has")(function* (id: ThreadId, key: string) {
    return (yield* sql`SELECT 1 FROM spoken_messages WHERE thread_id = ${uuid(id)} AND key = ${key}`).length > 0;
  });

  const add = Effect.fn("SpokenStore.add")(function* (
    id: ThreadId,
    message: SpokenItem,
    key: string | null,
    ceiling: Mark | null,
    model?: Chosen,
  ) {
    const json = storableJson(yield* Effect.orDie(encodeMessage(message)));
    const state = yield* Effect.orDie(encodeState({ _tag: "Writing", ...(model === undefined ? {} : { model }) }));
    yield* sql`
      INSERT INTO spoken_messages (thread_id, key, message, ceiling, state, created_at) VALUES (
        ${id}, ${key}, ${json}::text::jsonb, ${yield* jsonOfMark(ceiling)}::text::jsonb, ${state}::text::jsonb,
        ${yield* now}
      )
      ON CONFLICT (thread_id, key) DO NOTHING
    `;
  });

  const set = Effect.fn("SpokenStore.set")(function* (messageId: string, state: SpokenState) {
    const json = storableJson(yield* Effect.orDie(encodeState(state)));
    yield* sql`UPDATE spoken_messages SET state = ${json}::text::jsonb WHERE id = ${uuid(messageId)}`;
  });

  const remove = Effect.fn("SpokenStore.remove")(function* (messageId: string) {
    yield* sql`DELETE FROM spoken_messages WHERE id = ${uuid(messageId)}`;
  });

  return SpokenStore.of({ all, of: ofThread, threads, has, add, set, remove });
});

export const SpokenStoreLive = Layer.effect(SpokenStore, makeSpokenStore());
