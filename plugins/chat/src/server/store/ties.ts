import { oncePerMoment } from "@loft/database/Moment";
import { now } from "@loft/database/time";
import { makeFitting, rows, uuid } from "@loft/database/Store";
import { inserted } from "@loft/database/statements";
import { ThreadId } from "@loft/domain/Thread";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ConnectionId } from "../../contract/Chat.ts";
import { asIds, saidAt } from "./columns.ts";

export const TieId = Schema.String.pipe(Schema.brand("TieId"));
export type TieId = typeof TieId.Type;

/** A place outside, and the thread that it goes to. */
export const Tie = Schema.Struct({
  id: TieId,
  connectionId: ConnectionId,
  /** As `ChatThread.toString` writes it. */
  place: Schema.String,
  /** The channel that it is in, or the place itself. */
  channel: Schema.String,
  threadId: ThreadId,
  /** What its agent calls it. No two of a thread have the same. */
  name: Schema.String,
  /** What people call it: `#harbour`. */
  called: Schema.String,
  /** `sentAs` of the last message from there that is not answered yet. */
  awaited: Schema.NullOr(Schema.String),
  /** The same of the last one that has come to its agent. */
  reached: Schema.NullOr(Schema.String),
  /** The same of those that have still to come to its agent. They come in any order. */
  unread: Schema.Array(Schema.String),
  /**
   * Set from the moment that a message has reached the agent until something of what it says goes there: whether it was
   * reminded, and the turn in which that was so.
   */
  owes: Schema.NullOr(Schema.Literals(["answer", "reminded"])),
  owesTurn: Schema.NullOr(Schema.Int),
  /** `sentAs` of the last message from there that its agent has answered, also by saying that it needs no answer. */
  paid: Schema.NullOr(Schema.String),
  /** Whether more of an answer may be there than its server could write down. */
  isWriting: Schema.Boolean,
  lastId: Schema.String,
  /**
   * Set where nobody has to have written: the thread may begin there itself. The place is the channel then, or the chat
   * with the owner, which may go to another thread, and several threads may have it so. Whether it holds is said by the rules.
   */
  isFirst: Schema.Boolean,
});
export type Tie = typeof Tie.Type;
/** Whether a message from there has not come to the agent yet, `besides` one that it is known to have. */
export const hasUnread = ({ awaited, unread }: Tie, besides?: string | null): boolean =>
  awaited !== null && unread.some((one) => one !== besides);
/** The place of a tie, as the service knows it. */
export const threadAt = (place: string): ChatThread.ChatThread => Option.getOrThrow(ChatThread.fromString(place));

type NewTie = Pick<Tie, "connectionId" | "place" | "channel" | "threadId" | "name" | "called">;

type NewFirst = Pick<Tie, "connectionId" | "channel" | "threadId" | "name" | "called">;

const asTies = rows(Tie);
const asHere = rows(Schema.Struct({ ties: Schema.Array(Tie), hasReport: Schema.Boolean }));

/** Which place goes to which thread, and what is awaited, owed and shown there. */
export const makeTies = Effect.fn("makeTies")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("ties", Tie);

  const tie = sql`
    t.id::text, t.connection_id AS "connectionId", t.place, coalesce(t.channel, t.place) AS channel,
    t.thread_id::text AS "threadId", coalesce(t.name, 'place-' || left(t.id::text, 4)) AS name,
    coalesce(t.called, 'a chat') AS called, t.awaited, t.reached, t.unread, t.owes, t.owes_turn AS "owesTurn", t.paid,
    t.is_writing AS "isWriting", t.last_id AS "lastId", t.is_first AS "isFirst"
  `;
  const tiesWhere = (condition: Statement.Fragment) =>
    sql`SELECT ${tie} FROM plugin_chat.ties t WHERE ${condition} ORDER BY t.last_at DESC, t.id`;
  const ties = (condition: Statement.Fragment) => asTies(tiesWhere(condition));
  /**
   * What the chat has to do with a thread. It is asked before each message of every thread, and most have nothing to do
   * with a chat: so all of it is one trip.
   */
  const here = oncePerMoment((id: ThreadId) =>
    sql`
      SELECT (SELECT coalesce(json_agg(one), '[]') FROM (${tiesWhere(sql`t.thread_id = ${uuid(id)}`)}) one) AS ties,
        EXISTS (SELECT 1 FROM plugin_chat.reports WHERE thread_id = ${uuid(id)}) AS "hasReport"
    `.pipe(asHere, inserted),
  );

  return {
    get: (id: TieId) => Effect.map(ties(sql`t.id = ${uuid(id)}`), ([found]) => found),
    at: (id: ConnectionId, place: string) =>
      Effect.map(ties(sql`t.connection_id = ${id} AND t.place = ${place} AND NOT t.is_first`), ([found]) => found),
    /** The one that was written in last comes first. */
    ofThread: (id: ThreadId) => Effect.map(here(id), (found) => found.ties),
    /** Whether it works on what people have reported in a chat. */
    hasReport: (id: ThreadId) => Effect.map(here(id), ({ hasReport }) => hasReport),
    /** Those that there still are, in the same order. */
    some: (ids: ReadonlyArray<string>) => ties(sql`t.id = ANY(${ids}::uuid[])`),
    /** Those where somebody wrote since then. */
    since: (id: ConnectionId, days: number) =>
      Effect.flatMap(now, (time) =>
        fitting(
          tiesWhere(
            sql`t.connection_id = ${id} AND NOT t.is_first AND t.last_at > ${time} - make_interval(days => ${days}::int)`,
          ),
        ),
      ),
    /** For one that is to be added in the same transaction. */
    newId: Effect.map(sql`SELECT gen_random_uuid()::text AS id`.pipe(asIds, inserted), ({ id }) => TieId.make(id)),
    add: Effect.fn("Ties.add")(function* (
      id: TieId,
      { connectionId, place, channel, threadId, name, called }: NewTie,
      message: ChatMessage,
    ) {
      yield* sql`
        INSERT INTO plugin_chat.ties (id, connection_id, place, channel, thread_id, name, called, last_id, last_at)
        VALUES (${id}, ${connectionId}, ${place}, ${channel}, ${threadId}, ${name}, ${called}, ${message.id}, ${saidAt(message)})
      `;
    }),
    /** A place where a thread may write first. Once for each, however often it comes. */
    addFirst: Effect.fn("Ties.addFirst")(function* ({ connectionId, channel, threadId, name, called }: NewFirst) {
      yield* sql`
        INSERT INTO plugin_chat.ties
          (connection_id, place, channel, thread_id, name, called, last_id, last_at, is_first)
        VALUES (${connectionId}, ${channel}, ${channel}, ${threadId}, ${name}, ${called}, '', ${yield* now}, true)
        ON CONFLICT DO NOTHING
      `;
    }),
    /** Up to where a place was read. */
    readUpTo: Effect.fn("Ties.readUpTo")(function* (id: TieId, message: ChatMessage) {
      const at = saidAt(message);
      yield* sql`
        UPDATE plugin_chat.ties SET last_id = ${message.id}, last_at = ${at} WHERE id = ${id} AND last_at <= ${at}
      `;
    }),
    /** From now on the place goes to another thread, whose agent owes it nothing yet. */
    move: Effect.fn("Ties.move")(function* (id: TieId, { threadId, name }: Pick<Tie, "threadId" | "name">) {
      yield* sql`
        UPDATE plugin_chat.ties SET thread_id = ${threadId}, name = ${name}, awaited = NULL, reached = NULL,
          unread = '{}', owes = NULL
        WHERE id = ${id}
      `;
    }),
    /** Nobody else changes where it goes until the transaction ends. */
    lock: (id: TieId) =>
      Effect.map(
        asTies(sql`SELECT ${tie} FROM plugin_chat.ties t WHERE t.id = ${uuid(id)} FOR UPDATE`),
        ([found]) => found,
      ),
    /** A message from there is in the thread now, and is to be answered there. */
    awaits: Effect.fn("Ties.awaits")(function* (id: TieId, sentAs: string, message: ChatMessage) {
      const at = saidAt(message);
      yield* sql`
        UPDATE plugin_chat.ties SET awaited = ${sentAs}, unread = array_append(array_remove(unread, ${sentAs}), ${sentAs}),
          last_id = CASE WHEN last_at <= ${at} THEN ${message.id} ELSE last_id END,
          last_at = greatest(last_at, ${at})
        WHERE id = ${id}
      `;
    }),
    /** The agent has it, and owes an answer from now on. */
    reached: Effect.fn("Ties.reached")(function* (id: TieId, sentAs: string, turn: number) {
      yield* sql`
        UPDATE plugin_chat.ties SET reached = ${sentAs}, unread = array_remove(unread, ${sentAs}),
          owes = 'answer', owes_turn = ${turn}
        WHERE id = ${id}
      `;
    }),
    /** Unless there is another message by now. Answers whether nothing waits any more. */
    answered: Effect.fn("Ties.answered")(function* (id: TieId, sentAs: string) {
      const done = yield* sql`
        UPDATE plugin_chat.ties SET awaited = NULL, unread = '{}'
        WHERE id = ${id} AND awaited = ${sentAs} RETURNING id::text
      `;
      return done.length > 0;
    }),
    /** The agent is not to have it any more. Others that it has not had are still awaited. */
    withdrawn: Effect.fn("Ties.withdrawn")(function* (id: TieId, sentAs: string) {
      yield* sql`
        UPDATE plugin_chat.ties t SET unread = o.others,
          awaited = CASE WHEN t.awaited = ${sentAs} THEN o.others[cardinality(o.others)] ELSE t.awaited END
        FROM (SELECT array_remove(unread, ${sentAs}) AS others FROM plugin_chat.ties WHERE id = ${id} FOR UPDATE) o
        WHERE t.id = ${id}
      `;
    }),
    /** Whether something is owed to a place by its agent, from a turn on. */
    owes: Effect.fn("Ties.owes")(function* (id: TieId, owes: Tie["owes"], turn: number) {
      yield* sql`UPDATE plugin_chat.ties SET owes = ${owes}, owes_turn = ${turn} WHERE id = ${id}`;
    }),
    /** What has reached the agent from there has its answer. */
    pays: Effect.fn("Ties.pays")(function* (id: TieId, turn: number) {
      yield* sql`UPDATE plugin_chat.ties SET owes = NULL, owes_turn = ${turn}, paid = reached WHERE id = ${id}`;
    }),
    /** To be said before something is written there. */
    writing: Effect.fn("Ties.writing")(function* (id: TieId) {
      yield* sql`UPDATE plugin_chat.ties SET is_writing = true WHERE id = ${id}`;
    }),
    /** What is there now is all known. */
    settled: Effect.fn("Ties.settled")(function* (id: TieId) {
      yield* sql`UPDATE plugin_chat.ties SET is_writing = false WHERE id = ${id} AND is_writing`;
    }),
  };
});
