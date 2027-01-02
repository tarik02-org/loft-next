import { makeFitting, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ContactId, Handle } from "../../Contact.ts";
import type { HandleId } from "../../Contact.ts";
import { contactIdOf, roots } from "../statements.ts";
import { asIds } from "./ids.ts";

const { serviceName: _serviceName, ...ofHandle } = Handle.fields;
export const HandleRow = Schema.Struct({ ...ofHandle, contactId: ContactId });
export type HandleRow = typeof HandleRow.Type;

const asHandles = rows(HandleRow);

/** As whom each is known in services, and in which zones. */
export const makeHandleRows = Effect.fn("makeHandleRows")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { zones } = yield* Threads;
  const fitting = (yield* makeFitting())("handles", HandleRow);
  const handlesWhere = (condition: Statement.Fragment) =>
    sql`
      WITH chosen AS (SELECT * FROM plugin_contacts.handles h WHERE ${condition}),
      met AS (
        SELECT z.handle_id, z.zone_id FROM plugin_contacts.handle_zones z JOIN chosen h ON h.id = z.handle_id
        UNION
        -- A project may have entered its zone since then.
        SELECT a.handle_id, z.zone_id FROM plugin_contacts.appeared a JOIN chosen h ON h.id = a.handle_id
        JOIN ${zones} z ON z.branch_id = a.branch_id
      )
      SELECT h.id::text, h.contact_id::text AS "contactId",
        json_strip_nulls(json_build_object('service', h.service, 'place', h.place, 'id', h.person_id, 'handle', h.handle,
          'name', h.name, 'placeName', h.place_name, 'isBot', h.is_bot)) AS who,
        coalesce((SELECT json_agg(m.zone_id::text ORDER BY m.zone_id) FROM met m WHERE m.handle_id = h.id), '[]') AS "zoneIds"
      FROM chosen h ORDER BY h.seen_at DESC, h.id
    `;
  const handles = (condition: Statement.Fragment) => asHandles(handlesWhere(condition));

  return {
    all: handles(sql`true`),
    of: (contactId: ContactId) => handles(sql`h.contact_id = ${uuid(contactId)}`),
    get: (handleId: HandleId) => Effect.map(handles(sql`h.id = ${uuid(handleId)}`), ([one]) => one),
    /** Who these are in contacts, or would be, in the same order. */
    idsOf: (people: ReadonlyArray<Known>) =>
      sql`
        WITH RECURSIVE ${roots(sql)}
        SELECT coalesce(h.contact_id, r.root, ${contactIdOf(sql, "p")})::text AS id
        FROM unnest(
          ${people.map(({ service }) => service)}::text[], ${people.map(({ place }) => place)}::text[],
          ${people.map((person) => person.id)}::text[]
        ) WITH ORDINALITY AS p (service, place, person_id, n)
        LEFT JOIN plugin_contacts.handles h USING (service, place, person_id)
        LEFT JOIN roots r ON r.id = ${contactIdOf(sql, "p")}
        ORDER BY p.n
      `.pipe(
        asIds,
        Effect.map((found) => found.map((one) => one.id)),
      ),
    /** Writes down who has a handle, as they are called now: with a contact if there is none that has it. */
    know: Effect.fnUntraced(function* (person: Known, contactId: ContactId, zoneIds: ReadonlyArray<ZoneId>) {
      const time = yield* now;
      const { service, place, id: personId, handle = null, name = null, placeName = null, isBot = null } = person;
      yield* sql`
        INSERT INTO plugin_contacts.contacts (id, created_at) VALUES (${contactId}, ${time}) ON CONFLICT (id) DO NOTHING
      `;
      yield* sql`
        INSERT INTO plugin_contacts.handles AS h
          (contact_id, service, place, person_id, handle, name, place_name, is_bot, seen_at)
        VALUES (${contactId}, ${service}, ${place}, ${personId}, ${handle}, ${name}, ${placeName}, ${isBot}, ${time})
        ON CONFLICT (service, place, person_id) DO UPDATE SET
          handle = coalesce(excluded.handle, h.handle), name = coalesce(excluded.name, h.name),
          place_name = coalesce(excluded.place_name, h.place_name), is_bot = coalesce(excluded.is_bot, h.is_bot),
          seen_at = excluded.seen_at
      `;
      yield* sql`
        INSERT INTO plugin_contacts.handle_zones (handle_id, zone_id)
        SELECT h.id, z.id::uuid FROM plugin_contacts.handles h
        CROSS JOIN unnest(${uuids(zoneIds)}::text[]) AS z (id)
        WHERE (h.service, h.place, h.person_id) = (${service}, ${place}, ${personId})
        ON CONFLICT DO NOTHING
      `;
    }),
    move: (handleIds: ReadonlyArray<HandleId>, to: ContactId) =>
      Effect.asVoid(sql`
        UPDATE plugin_contacts.handles SET contact_id = ${uuid(to)} WHERE id = ANY(${uuids(handleIds)}::uuid[])
      `),
    /** Those of these services who matter to somebody and whose address was never asked for. */
    unaskedAddresses: (most: number) =>
      handlesWhere(sql`
        h.address_asked_at IS NULL AND h.is_bot IS NOT TRUE AND EXISTS (
          SELECT 1 FROM plugin_contacts.contacts c WHERE c.id = h.contact_id AND (c.is_kept OR EXISTS (
            SELECT 1 FROM plugin_contacts.appeared a WHERE a.handle_id = h.id AND a.how <> 'seen'
          ))
        )
      `).pipe(
        fitting,
        Effect.map((found) => found.slice(0, most)),
      ),
    noteAddress: (handleId: HandleId, mark: string | undefined) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          UPDATE plugin_contacts.handles SET address_mark = ${mark ?? null}, address_asked_at = ${time}
          WHERE id = ${uuid(handleId)}
        `),
      ),
    /** Who else has the address of a handle, in another service or place. */
    sameAddress: (handleId: HandleId) =>
      sql`
        SELECT DISTINCT o.contact_id::text AS id FROM plugin_contacts.handles h
        JOIN plugin_contacts.handles o ON o.address_mark = h.address_mark AND o.contact_id <> h.contact_id
          AND (o.service, o.place) <> (h.service, h.place)
        WHERE h.id = ${uuid(handleId)}
      `.pipe(
        asIds,
        Effect.map((found) => found.map((one) => one.id)),
      ),
  };
});
