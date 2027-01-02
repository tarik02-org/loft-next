import { makeFitting, rows, uuid } from "@loft/database/Store";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";
import type { MovedChannel } from "../../contract/Connections.ts";
import { AFTER } from "./bundles.ts";
import { asIds } from "./columns.ts";
import { encodeEvent, StoredEvent } from "./messages.ts";
import type { HeardMessage } from "./messages.ts";
import { threadAt } from "./ties.ts";

export interface Renaming extends MovedChannel {
  /**
   * Where the tie goes on that the new ID has already, as that of the old one takes its place. With none, the new one stays
   * what it is.
   */
  readonly aside: ChatThread.ChatThread | null;
}

/** The same with places as they are stored. */
export const inRows = ({ from, to, placeNow, messageNow, aside }: Renaming) => ({
  from: ChatThread.toString(from),
  to: ChatThread.toString(to),
  aside: aside === null ? null : ChatThread.toString(aside),
  placeNow: (place: string) => ChatThread.toString(placeNow(threadAt(place))),
  messageNow,
  firstNow: (id: string) => (id.startsWith(AFTER) ? `${AFTER}${messageNow(id.slice(AFTER.length))}` : messageNow(id)),
  eventNow: ({ message, ...event }: HeardMessage["event"]): HeardMessage["event"] => {
    const { replyTo } = message;
    return {
      ...event,
      thread: placeNow(event.thread),
      message: {
        ...message,
        id: messageNow(message.id),
        thread: placeNow(message.thread),
        ...(replyTo === undefined ? {} : { replyTo: { ...replyTo, messageId: messageNow(replyTo.messageId) } }),
      },
    };
  },
  isOf: ({ thread }: HeardMessage["event"]) => !ChatThread.equals(placeNow(thread), thread),
});

const asPlaces = rows(Schema.Struct({ place: Schema.String }));
const asTies = rows(
  Schema.Struct({ id: Schema.String, place: Schema.String, lastId: Schema.String, isFirst: Schema.Boolean }),
);
const asReplies = rows(
  Schema.Struct({ id: Schema.String, place: Schema.NullOr(Schema.String), posted: Schema.Array(Schema.String) }),
);
const asBundles = rows(Schema.Struct({ firstId: Schema.String }));
const asReported = rows(Schema.Struct({ id: Schema.String, place: Schema.String }));
const Waiting = Schema.Struct({ id: Schema.String, event: StoredEvent });
const encodeRows = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Channels as a whole, with all that hangs on what a service calls them. */
export const makeChannels = Effect.fn("makeChannels")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("messages", Waiting);
  return {
    /** Those that something is known of. */
    all: (id: ConnectionId) =>
      Effect.map(
        sql`
          SELECT coalesce(channel, place) AS place FROM plugin_chat.ties WHERE connection_id = ${id}
          UNION SELECT about ->> 'place' FROM plugin_chat.rules WHERE connection_id = ${id} AND about ? 'place'
          UNION SELECT about ->> 'place' FROM plugin_chat.known WHERE connection_id = ${id} AND about ? 'place'
        `.pipe(asPlaces),
        (found) => found.map(({ place }) => place),
      ),
    /** A channel has another ID, and all that is known of it is known of that. Its rules and its group are not here. */
    rename: Effect.fn("Channels.rename")(function* (id: ConnectionId, renaming: Renaming) {
      const { from, to, aside, placeNow, messageNow, firstNow, eventNow, isOf } = inRows(renaming);
      const its = yield* sql`
        SELECT id::text, place, last_id AS "lastId", is_first AS "isFirst" FROM plugin_chat.ties t
        WHERE connection_id = ${id} AND coalesce(channel, place) = ${from} AND NOT (
          is_first AND EXISTS (
            SELECT 1 FROM plugin_chat.ties o
            WHERE o.is_first AND o.thread_id = t.thread_id AND o.connection_id = ${id} AND o.place = ${to}
          )
        ) FOR UPDATE
      `.pipe(asTies);
      const whole = its.find(({ place, isFirst }) => place === from && !isFirst);
      const [newer] = yield* sql`
        SELECT id::text FROM plugin_chat.ties
        WHERE connection_id = ${id} AND place = ${to} AND NOT is_first FOR UPDATE
      `.pipe(asIds);
      const moved = newer !== undefined && aside === null ? its.filter((one) => one !== whole) : its;
      if (newer !== undefined && whole !== undefined && aside !== null) {
        // What was read by the new ID is behind the older one too.
        yield* sql`UPDATE plugin_chat.ties SET place = ${aside} WHERE id = ${uuid(newer.id)}`;
      }
      const ties = moved.map(({ id: tie, place, lastId }) => ({
        id: tie,
        place: placeNow(place),
        lastId: lastId === "" ? "" : messageNow(lastId),
      }));
      yield* sql`
        UPDATE plugin_chat.ties t SET place = o.place, channel = ${to}, last_id = o."lastId"
        FROM jsonb_to_recordset(${encodeRows(ties)}::text::jsonb) AS o(id uuid, place text, "lastId" text)
        WHERE t.id = o.id
      `;
      if (newer !== undefined && whole !== undefined && aside !== null) {
        yield* sql`
          UPDATE plugin_chat.ties t SET last_id = n.last_id, last_at = n.last_at FROM plugin_chat.ties n
          WHERE t.id = ${uuid(whole.id)} AND n.id = ${uuid(newer.id)}
        `;
      }
      const tieIds = moved.map((one) => one.id);
      const ofThese = sql`tie_id = ANY(${tieIds}::uuid[])`;

      const marked = yield* sql`SELECT DISTINCT message_id AS id FROM plugin_chat.marks WHERE ${ofThese}`.pipe(asIds);
      yield* sql`
        UPDATE plugin_chat.marks m SET message_id = o.now
        FROM jsonb_to_recordset(${encodeRows(marked.map((one) => ({ id: one.id, now: messageNow(one.id) })))}::text::jsonb)
          AS o(id text, now text)
        WHERE m.message_id = o.id AND ${ofThese}
      `;
      const replies = yield* sql`SELECT id::text, place, posted FROM plugin_chat.replies WHERE ${ofThese}`.pipe(
        asReplies,
      );
      const repliesNow = replies.map((one) => ({
        id: one.id,
        place: one.place === null ? null : placeNow(one.place),
        posted: one.posted.map(messageNow),
      }));
      yield* sql`
        UPDATE plugin_chat.replies r SET place = o.place, posted = o.posted
        FROM jsonb_to_recordset(${encodeRows(repliesNow)}::text::jsonb) AS o(id uuid, place text, posted jsonb)
        WHERE r.id = o.id
      `;

      const bundled = yield* sql`
        SELECT first_id AS "firstId" FROM plugin_chat.bundles WHERE connection_id = ${id} AND place = ${from}
      `.pipe(asBundles);
      for (const { firstId } of bundled) {
        yield* sql`
          INSERT INTO plugin_chat.bundles AS b (connection_id, place, first_id, first_at, due_at, tries)
          SELECT connection_id, ${to}, ${firstNow(firstId)}, first_at, due_at, tries FROM plugin_chat.bundles
          WHERE connection_id = ${id} AND place = ${from}
          ON CONFLICT (connection_id, place) DO UPDATE SET first_at = least(b.first_at, excluded.first_at)
        `;
      }
      yield* sql`DELETE FROM plugin_chat.bundles WHERE connection_id = ${id} AND place = ${from}`;

      yield* sql`
        INSERT INTO plugin_chat.openings (connection_id, place, thread_id)
        SELECT connection_id, ${to}, thread_id FROM plugin_chat.openings WHERE connection_id = ${id} AND place = ${from}
        ON CONFLICT DO NOTHING
      `;
      yield* sql`DELETE FROM plugin_chat.openings WHERE connection_id = ${id} AND place = ${from}`;

      const reported = yield* sql`
        SELECT message_id AS id, place FROM plugin_chat.reported WHERE connection_id = ${id} AND channel = ${from}
      `.pipe(asReported);
      const reportedNow = reported.map((one) => ({
        id: one.id,
        now: messageNow(one.id),
        place: placeNow(one.place),
      }));
      yield* sql`
        UPDATE plugin_chat.reported r SET channel = ${to}, message_id = o.now, place = o.place
        FROM jsonb_to_recordset(${encodeRows(reportedNow)}::text::jsonb) AS o(id text, now text, place text)
        WHERE r.connection_id = ${id} AND r.channel = ${from} AND r.message_id = o.id
      `;

      const waiting = yield* fitting(sql`
        SELECT id::text, content AS event FROM plugin_chat.messages
        WHERE connection_id = ${id} AND next_at IS NOT NULL FOR UPDATE
      `);
      for (const { id: message, event } of waiting.filter((one) => isOf(one.event))) {
        const json = yield* Effect.orDie(encodeEvent(eventNow(event)));
        yield* sql`
          UPDATE plugin_chat.messages SET content = ${json}::text::jsonb, version = version + 1 WHERE id = ${uuid(message)}
        `;
      }
      yield* sql`
        DELETE FROM plugin_chat.known WHERE connection_id = ${id} AND about ->> 'place' = ${from}
      `;
    }),
  };
});
