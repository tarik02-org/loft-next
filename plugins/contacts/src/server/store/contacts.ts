import { rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ContactId } from "../../Contact.ts";
import { LASTS_UNKEPT, roots } from "../statements.ts";
import { asIds } from "./ids.ts";

/** One that is a part of no other. */
export const ContactRow = Schema.Struct({
  id: ContactId,
  name: Schema.NullOr(Schema.String),
  note: Schema.String,
  isMe: Schema.Boolean,
  isBot: Schema.NullOr(Schema.Boolean),
  isKept: Schema.Boolean,
});
export type ContactRow = typeof ContactRow.Type;

const asContacts = rows(ContactRow);

/** Who there is, by the person's word, and who is a part of whom. */
export const makeContactRows = Effect.fn("makeContactRows")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const contacts = (condition: Statement.Fragment, locking: Statement.Fragment = sql``) =>
    sql`
      SELECT c.id::text, c.name, c.note, c.is_me AS "isMe", c.is_bot AS "isBot", c.is_kept AS "isKept"
      FROM plugin_contacts.contacts c WHERE c.joined_into IS NULL AND ${condition} ORDER BY c.id ${locking}
    `.pipe(asContacts);

  return {
    all: contacts(sql`true`),
    /** They stay as they are until the transaction ends. */
    lock: (contactIds: ReadonlyArray<ContactId>) =>
      contacts(sql`c.id = ANY(${uuids(contactIds)}::uuid[])`, sql`FOR UPDATE`),
    /** What those are a part of now; nothing for one that is gone. */
    rootOf: (contactId: ContactId) =>
      sql`WITH RECURSIVE ${roots(sql)} SELECT root::text AS id FROM roots WHERE id = ${uuid(contactId)}`.pipe(
        asIds,
        Effect.map(([one]) => one?.id),
      ),
    /** All that are a part of one. */
    partsOf: (contactId: ContactId) =>
      sql`WITH RECURSIVE ${roots(sql)} SELECT id::text FROM roots WHERE root = ${uuid(contactId)} AND id <> root`.pipe(
        asIds,
        Effect.map((found) => found.map((one) => one.id)),
      ),
    /** The contact of the person that Loft works for, which there is one of. */
    me: Effect.gen(function* () {
      yield* sql`
        INSERT INTO plugin_contacts.contacts (id, is_me, is_kept, created_at)
        VALUES (gen_random_uuid(), true, true, ${yield* now})
        ON CONFLICT (is_me) WHERE is_me DO NOTHING
      `;
      const [me] = yield* sql`SELECT id::text FROM plugin_contacts.contacts WHERE is_me`.pipe(asIds);
      return me?.id;
    }),
    make: Effect.gen(function* () {
      const [made] = yield* sql`
        INSERT INTO plugin_contacts.contacts (id, created_at) VALUES (gen_random_uuid(), ${yield* now}) RETURNING id::text
      `.pipe(asIds);
      return made?.id;
    }),
    keep: (contactId: ContactId) =>
      Effect.asVoid(
        sql`UPDATE plugin_contacts.contacts SET is_kept = true WHERE id = ${uuid(contactId)} AND NOT is_kept`,
      ),
    save: ({ id: contactId, name, note, isBot }: Pick<ContactRow, "id" | "name" | "note" | "isBot">) =>
      Effect.asVoid(sql`
        UPDATE plugin_contacts.contacts SET name = ${name}, note = ${note}, is_bot = ${isBot}, is_kept = true
        WHERE id = ${uuid(contactId)}
      `),
    setPartOf: (contactId: ContactId, into: ContactId | null) =>
      Effect.asVoid(sql`
        UPDATE plugin_contacts.contacts SET joined_into = ${uuid(into)} WHERE id = ${uuid(contactId)}
      `),
    /** With all that is a part of it. */
    remove: (contactId: ContactId) =>
      Effect.asVoid(sql`DELETE FROM plugin_contacts.contacts WHERE id = ${uuid(contactId)} AND NOT is_me`),
    /**
     * Whoever did no more than to be there, in one thread at the most, and long ago. That what they came up in is gone is
     * the same.
     */
    forgetUnkept: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM plugin_contacts.contacts c
        WHERE NOT c.is_kept AND NOT c.is_me AND c.name IS NULL AND c.note = '' AND c.joined_into IS NULL
          AND c.created_at < ${time} - ${LASTS_UNKEPT}::interval
          AND NOT EXISTS (SELECT 1 FROM plugin_contacts.contacts o WHERE o.joined_into = c.id)
          AND NOT EXISTS (SELECT 1 FROM plugin_contacts.appeared a WHERE a.contact_id = c.id)
          AND NOT EXISTS (
            SELECT 1 FROM plugin_contacts.proposals p WHERE p.state = 'open' AND c.id IN (p.contact_id, p.other_id)
          )
          AND NOT EXISTS (
            SELECT 1 FROM plugin_contacts.appeared a JOIN plugin_contacts.handles h ON h.id = a.handle_id
            WHERE h.contact_id = c.id
            HAVING bool_or(a.how <> 'seen') OR max(a.said_at) > ${time} - ${LASTS_UNKEPT}::interval
              OR count(DISTINCT a.branch_id) > 1
          )
      `),
    ),
  };
});
