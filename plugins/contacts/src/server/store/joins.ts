import { millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ContactId, HandleId, JoinId, JoinedBy } from "../../Contact.ts";
import { roots } from "../statements.ts";

export const JoinRow = Schema.Struct({
  id: JoinId,
  /** What it is a part of now, and what it was joined to then. */
  contactId: ContactId,
  intoId: ContactId,
  joinedId: ContactId,
  handleIds: Schema.Array(HandleId),
  nameBefore: Schema.NullOr(Schema.String),
  nameAfter: Schema.NullOr(Schema.String),
  noteBefore: Schema.String,
  noteAfter: Schema.String,
  by: JoinedBy,
  at: Schema.Finite,
});
export type JoinRow = typeof JoinRow.Type;
/** What is written of a join, before it has an ID. */
type NewJoin = Omit<JoinRow, "id" | "contactId" | "at">;

const asJoins = rows(JoinRow);

/** Who was made one with whom, with all that it takes to undo that. */
export const makeJoinRows = Effect.fn("makeJoinRows")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    /** Those that were not undone, of one contact or all. */
    all: (contactId?: ContactId) =>
      sql`
        WITH RECURSIVE ${roots(sql)}
        SELECT j.id::text, r.root::text AS "contactId", j.contact_id::text AS "intoId", j.joined_id::text AS "joinedId",
          array_to_json(j.handle_ids::text[]) AS "handleIds", j.name_before AS "nameBefore", j.name_after AS "nameAfter",
          j.note_before AS "noteBefore", j.note_after AS "noteAfter", j.joined_by AS by,
          ${millisOf(sql, "j.made_at")} AS at
        FROM plugin_contacts.joins j JOIN roots r ON r.id = j.contact_id
        WHERE j.undone_at IS NULL AND ${contactId === undefined ? sql`true` : sql`r.root = ${uuid(contactId)}`}
        ORDER BY j.made_at DESC, j.id
      `.pipe(asJoins),
    add: ({ intoId, joinedId, handleIds, nameBefore, nameAfter, noteBefore, noteAfter, by }: NewJoin) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO plugin_contacts.joins
            (contact_id, joined_id, handle_ids, name_before, name_after, note_before, note_after, joined_by, made_at)
          VALUES (${intoId}, ${joinedId}, ${uuids(handleIds)}::uuid[], ${nameBefore}, ${nameAfter},
            ${noteBefore}, ${noteAfter}, ${by}, ${time})
        `),
      ),
    /** Whether these were one before, also if that was undone. */
    wereOne: (joinedId: ContactId, intoId: ContactId) =>
      Effect.map(
        sql`
          SELECT 1 FROM plugin_contacts.joins WHERE joined_id = ${uuid(joinedId)} AND contact_id = ${uuid(intoId)} LIMIT 1
        `,
        (found) => found.length > 0,
      ),
    end: (joinId: JoinId) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          sql`UPDATE plugin_contacts.joins SET undone_at = ${time} WHERE id = ${uuid(joinId)} AND undone_at IS NULL`,
        ),
      ),
  };
});
