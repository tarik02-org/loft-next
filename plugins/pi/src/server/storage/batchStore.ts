import type { DocumentRecord, Seq } from "@earendil-works/pi-durable";
import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { Batch, StoredState } from "./batch.ts";
import type { BatchRows } from "./batchRows.ts";
import { brandSeq } from "./brands.ts";
import { entryPartsOf } from "./reading.ts";
import { addressColumns, addressKey, encodeRecord, parseRecord, RecordType } from "./records.ts";

// A batch takes two trips to the database: one brings all that it is checked against, and one stores it. The pictures of a
// commit take one more. A session may be far from its database, and commits several times for each message.

/** What a batch is checked against, and the number it is stored at. */
interface StateBefore extends StoredState {
  readonly seq: Seq;
}

const asState = rows(
  Schema.Struct({
    next: Schema.FiniteFromString,
    seen: Schema.FiniteFromString,
    taken: Schema.Array(Schema.Struct({ id: Schema.Finite, type: RecordType })),
    documents: Schema.Array(
      Schema.Struct({ id: Schema.Finite, record: Schema.String, version: Schema.NullOr(Schema.Int) }),
    ),
  }),
);

/** Of one session, within the transaction of a commit. */
export const makeBatchStore = (sql: SqlClient.SqlClient, session: string) => {
  /** Rows as one value, however many there are: a statement takes only so many. */
  const given = (values: ReadonlyArray<unknown>) => sql`json_to_recordset(${encodeRecord(values)}::text::json)`;
  const entryParts = entryPartsOf(sql);
  const idsOf = (ids: ReadonlyArray<number>) => sql`${ids.map(String)}::bigint[]`;

  /** Nobody else commits to the session from then on, until the transaction ends. */
  const stateBefore = (batch: Batch): Effect.Effect<StateBefore, SqlError.SqlError> =>
    Effect.gen(function* () {
      const { claims, documents: wanted } = batch;
      const created = [...wanted.values()].flatMap(({ what }) =>
        "record" in what ? [addressColumns(what.record)] : [],
      );
      const [state] = yield* asState(sql`
        SELECT s.next_seq::text AS next, (SELECT b.next_seq::text FROM plugin_pi.sessions b WHERE b.id = s.id) AS seen, (
          SELECT coalesce(json_agg(json_build_object('id', i.id, 'type', i.record_type)), '[]')
          FROM plugin_pi.record_ids i
          WHERE i.session_id = s.id AND i.id = ANY(${idsOf(claims.map(({ id }) => id))})
        ) AS taken, (
          SELECT coalesce(json_agg(json_build_object('id', d.id, 'record', d.record::text, 'version', (
            SELECT r.version FROM plugin_pi.document_revisions r
            WHERE r.session_id = d.session_id AND r.document_id = d.id ORDER BY r.seq DESC LIMIT 1
          ))), '[]')
          FROM plugin_pi.documents d WHERE d.session_id = s.id AND d.id IN (
            SELECT unnest(${idsOf([...wanted.keys()])})
            UNION ALL
            SELECT c.id FROM ${given(created)}
              AS a(scope_kind text, owner_id bigint, kind text, family smallint, key_value text)
            JOIN plugin_pi.documents c USING (scope_kind, owner_id, kind, family, key_value)
            WHERE c.session_id = s.id AND c.retired_at IS NULL
          )
        ) AS documents
        FROM plugin_pi.sessions s WHERE s.id = ${session} FOR UPDATE OF s
      `);
      if (state === undefined) {
        return yield* Effect.die(new Error("The session was removed while it was open"));
      }
      // Somebody had the row until now, so all but its own columns is from before what they stored.
      if (state.next !== state.seen) {
        return yield* stateBefore(batch);
      }
      const documents = new Map(state.documents.map(({ id, record }) => [id, parseRecord<DocumentRecord>(record)]));
      return {
        seq: brandSeq(state.next),
        recordTypes: new Map(state.taken.map(({ id, type }) => [id, type])),
        documents,
        versions: new Map(state.documents.flatMap(({ id, version }) => (version === null ? [] : [[id, version]]))),
        occupied: new Set(
          [...documents.values()].flatMap((record) => (record.retiredAt === undefined ? [addressKey(record)] : [])),
        ),
      };
    });

  /** All of it with one statement, whose parts see nothing of each other: no row is in two of them. */
  const store = (batch: BatchRows, seq: Seq, highestId: number) => {
    const parts = [
      batch.recordIds.length > 0 &&
        sql`
          INSERT INTO plugin_pi.record_ids (session_id, id, record_type)
          SELECT ${session}::text, r.id, r.record_type FROM ${given(batch.recordIds)} AS r(id bigint, record_type text)
          ON CONFLICT DO NOTHING
        `,
      batch.conversations.length > 0 &&
        sql`
          INSERT INTO plugin_pi.conversations (session_id, id, owner_conversation_id, owner_task_id, record)
          SELECT ${session}::text, r.id, r.owner_conversation_id, r.owner_task_id, r.record::json
          FROM ${given(batch.conversations)}
            AS r(id bigint, owner_conversation_id bigint, owner_task_id bigint, record text)
        `,
      batch.entries.length > 0 &&
        sql`
          INSERT INTO plugin_pi.entries (session_id, id, conversation_id, head, commit_seq, record)
          SELECT ${session}::text, r.id, r.conversation_id, r.head, ${seq}::bigint, r.record::json
          FROM ${given(batch.entries)} AS r(id bigint, conversation_id bigint, head bigint, record text)
        `,
      batch.tasks.length > 0 &&
        sql`
          INSERT INTO plugin_pi.tasks (session_id, id, conversation_id, kind, status, abort_requested, background, record)
          SELECT ${session}::text, r.id, r.conversation_id, r.kind, r.status, r.abort_requested, r.background, r.record::json
          FROM ${given(batch.tasks)} AS r(
            id bigint, conversation_id bigint, kind text, status text, abort_requested boolean, background boolean, record text
          )
          ON CONFLICT (session_id, id) DO UPDATE SET
            conversation_id = excluded.conversation_id, kind = excluded.kind, status = excluded.status,
            abort_requested = excluded.abort_requested, background = excluded.background, record = excluded.record
        `,
      batch.submissions.length > 0 &&
        sql`
          INSERT INTO plugin_pi.submissions (session_id, id, conversation_id, request_id, status, record)
          SELECT ${session}::text, r.id, r.conversation_id, r.request_id, r.status, r.record::json
          FROM ${given(batch.submissions)}
            AS r(id bigint, conversation_id bigint, request_id text, status text, record text)
          ON CONFLICT (session_id, id) DO UPDATE SET
            conversation_id = excluded.conversation_id, request_id = excluded.request_id, status = excluded.status,
            record = excluded.record
        `,
      batch.documents.length > 0 &&
        sql`
          INSERT INTO plugin_pi.documents (
            session_id, id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record
          )
          SELECT ${session}::text, r.id, r.kind, r.family, r.key_value, r.scope_kind, r.owner_id, r.created_at,
            r.retired_at, r.record::json
          FROM ${given(batch.documents)} AS r(
            id bigint, kind text, family smallint, key_value text, scope_kind text, owner_id bigint, created_at bigint,
            retired_at bigint, record text
          )
          ON CONFLICT (session_id, id) DO UPDATE SET retired_at = excluded.retired_at, record = excluded.record
        `,
      batch.replaced.length > 0 &&
        sql`
          DELETE FROM plugin_pi.document_revisions
          WHERE session_id = ${session} AND document_id = ANY(${idsOf(batch.replaced)})
        `,
      // Its number is new with each batch, so none of those that go is in the way.
      batch.revisions.length > 0 &&
        sql`
          INSERT INTO plugin_pi.document_revisions (session_id, document_id, seq, kind, version, content)
          SELECT ${session}::text, r.document_id, ${seq}::bigint, r.kind, r.version, r.content::json
          FROM ${given(batch.revisions)} AS r(document_id bigint, kind text, version integer, content text)
        `,
    ].filter((part) => part !== false);
    return Effect.asVoid(sql`
      ${sql.csv(
        "WITH",
        parts.map((part, index) => sql`${sql.literal(`part_${index}`)} AS (${part})`),
      )}
      UPDATE plugin_pi.sessions SET next_seq = ${seq + 1}::bigint, next_id = greatest(next_id, ${highestId + 1}::bigint)
      WHERE id = ${session}
    `);
  };

  /**
   * The pictures of all batches of a commit at once, which takes them in one order: batch by batch, two sessions with the
   * same ones could wait for each other.
   */
  const storePictures = (pictures: BatchRows["parts"]) =>
    pictures.length === 0
      ? Effect.void
      : Effect.asVoid(sql`WITH ${entryParts.write(session, pictures, sql`line`)} SELECT 1`);

  return { stateBefore, store, storePictures };
};
