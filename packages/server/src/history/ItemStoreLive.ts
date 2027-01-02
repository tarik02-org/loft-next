import { BranchId, ItemHead, MESSAGE_KINDS } from "@loft/domain/Thread";
import type { PluginId } from "@loft/domain/Plugin";
import type { CallId } from "@loft/domain/CallId";
import { millisOf, rows } from "@loft/database/Store";
import { timeOf } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { Place } from "./History.ts";
import { itemKey } from "./itemKey.ts";
import { Exchange, FileAt, ItemStore, OUTLINED, Outlined, Spoken } from "./ItemStore.ts";
import type { Wanted } from "./ItemStore.ts";
import { makeLines } from "./lines.ts";
import type { Shown } from "./lines.ts";
import { textOf, unfold } from "./parts.ts";
import { addSearchTexts } from "./searchTexts.ts";
import { storeItems } from "./store.ts";
import type { NewItem } from "./store.ts";

const MediaType = Schema.Literals(["text/plain", "application/json"]);
const place = { branchId: BranchId, position: Schema.Int };

const asIds = rows(Schema.Struct({ id: BranchId }));
// What an item is, is looked at once it is whole.
const asItems = rows(Schema.Struct({ ...place, createdAt: Schema.Finite, head: Schema.Unknown }));
const asParts = rows(Schema.Struct({ ...place, path: Schema.String, mediaType: MediaType, bytes: Schema.Uint8Array }));
const asPart = rows(Schema.Struct({ mediaType: MediaType, bytes: Schema.Uint8Array }));
const asHeads = rows(ItemHead);
const asBehind = rows(Schema.Struct({ position: Schema.Int, isBreak: Schema.Boolean, size: Schema.Int }));
/**
 * So many characters go along with each item: where it stands, and what its call was given. What that answered is not
 * sent at first: `brief.ts`.
 */
const AROUND_TEXT = 300;
const asPositions = rows(Schema.Struct({ position: Schema.Int }));
const asSpoken = rows(Spoken);
const asOutline = rows(Outlined);
const asExchanges = rows(Exchange);
const asFiles = rows(FileAt);

/** Among how many of the last things that an agent said the one is looked for that went to a service outside. */
const SAID_BEFORE = 5;

export const makeItemStore = Effect.fn("makeItemStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const shownItems = visible(sql`items`, sql`o.position`);

  const wantedAt = (places: ReadonlyArray<Place>) => sql`
    wanted AS (
      SELECT DISTINCT branch_id::uuid AS branch_id, position::bigint AS position FROM unnest(
        ${places.map(({ branchId }) => branchId)}::text[], ${places.map(({ position }) => position)}::float8[]
      ) AS p (branch_id, position)
    )
  `;
  /** Whole items, by the `branch_id` and `position` of what is `wanted`. */
  const whole = Effect.fnUntraced(function* (wanted: Statement.Fragment) {
    const items = yield* sql`
      WITH RECURSIVE ${wanted}
      SELECT i.branch_id::text AS "branchId", i.position::float8 AS position, i.head,
        ${millisOf(sql, "i.created_at")} AS "createdAt"
      FROM wanted o JOIN items i ON i.branch_id = o.branch_id AND i.position = o.position ORDER BY i.position
    `.pipe(asItems);
    if (items.length === 0) {
      return [];
    }
    // Of just these: what is wanted by its number from the end may be others by now, as more was written.
    const parts = yield* sql`
      WITH ${wantedAt(items)}
      SELECT p.branch_id::text AS "branchId", p.position::float8 AS position, p.path, p.media_type AS "mediaType", c.bytes
      FROM wanted o JOIN item_parts p ON p.branch_id = o.branch_id AND p.position = o.position
      JOIN contents c ON c.hash = p.hash
    `.pipe(asParts);
    const partsOf = Map.groupBy(parts, itemKey);
    return yield* Effect.forEach(items, ({ head, ...item }) => {
      const own = partsOf.get(itemKey(item)) ?? [];
      const texts = new Map(own.map(({ path, mediaType, bytes }) => [path, { mediaType, text: textOf(bytes) }]));
      return Effect.map(Effect.orDie(unfold(head, texts)), (content) => ({ ...item, content }));
    });
  });

  const read = Effect.fn("ItemStore.read")(function* (
    of: Shown | { readonly writtenOn: BranchId },
    { after, before, at, kinds, most }: Wanted,
  ) {
    const condition = sql.and([
      "writtenOn" in of ? sql`o.branch_id = ${of.writtenOn}` : sql`true`,
      ...(after === undefined ? [] : [sql`o.position > ${after}`]),
      ...(before === undefined ? [] : [sql`o.position < ${before}`]),
      ...(at === undefined ? [] : [sql`o.position = ANY(${at}::float8[]::bigint[])`]),
      // A plugin's have a name of their own.
      ...(kinds === undefined
        ? []
        : [sql`CASE WHEN strpos(o.kind, '/') > 0 THEN 'Plugin' ELSE o.kind END = ANY(${kinds}::text[])`]),
    ]);
    const limit =
      most === undefined
        ? sql``
        : most.from === "end"
          ? sql`ORDER BY o.position DESC LIMIT ${most.count}`
          : sql`ORDER BY o.position LIMIT ${most.count}`;
    const items = yield* whole(
      "writtenOn" in of
        ? sql`wanted AS (SELECT o.branch_id, o.position FROM items o WHERE ${condition} ${limit})`
        : sql`${lineOf(of)}, wanted AS (SELECT o.branch_id, o.position FROM ${shownItems} WHERE ${condition} ${limit})`,
    );
    return items.map(({ branchId: _branchId, ...item }) => item);
  });

  const headsWhere = (branchId: BranchId, condition: Statement.Fragment) =>
    sql`
      WITH RECURSIVE ${lineOf({ branchId })}
      SELECT o.position::float8 AS position, o.head AS content, ${millisOf(sql, "o.created_at")} AS "createdAt", (
        SELECT coalesce(json_agg(json_build_object('path', p.path, 'mediaType', p.media_type, 'size', c.size, 'count',
          CASE WHEN p.media_type = 'application/json'
            THEN json_array_length(convert_from(c.bytes, 'UTF8')::json) END) ORDER BY p.path), '[]')
        FROM item_parts p JOIN contents c ON c.hash = p.hash
        WHERE p.branch_id = o.branch_id AND p.position = o.position
      ) AS parts
      FROM ${shownItems} WHERE ${condition} ORDER BY o.position
    `.pipe(asHeads);

  const placesIn = (branchId: BranchId, which: Statement.Fragment) =>
    sql`
      WITH RECURSIVE ${lineOf({ branchId })}
      SELECT o.position::float8 AS position,
        o.kind = 'User' OR (o.kind = 'Assistant' AND o.head->>'text' <> '') AS "isBreak",
        ${AROUND_TEXT}::int + CASE o.kind WHEN 'ToolResult' THEN 0
          WHEN 'Assistant' THEN coalesce(length(o.head->>'text'), 0) ELSE length(o.head::text) END AS size
      FROM ${shownItems} WHERE ${which}
    `.pipe(asBehind);

  const all = Stream.fromIterableEffect(asIds(sql`SELECT id::text FROM branches ORDER BY created_at, id`)).pipe(
    Stream.mapEffect(({ id }) =>
      Effect.map(read({ writtenOn: id }, {}), (items) => items.map((item) => ({ branchId: id, ...item }))),
    ),
  );

  const add = Effect.fn("ItemStore.add")((items: ReadonlyArray<NewItem>) =>
    Effect.andThen(storeItems(items), addSearchTexts(items)).pipe(
      Effect.catchTag("SchemaError", Effect.die),
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
  );

  const forgetData = Effect.fn("ItemStore.forgetData")(function* (plugin: PluginId) {
    // As the kinds of its items begin.
    const own = `${plugin}/`;
    yield* sql`
      DELETE FROM item_parts p USING items i
      WHERE i.branch_id = p.branch_id AND i.position = p.position AND starts_with(i.kind, ${own})
        AND (p.path = '/data' OR starts_with(p.path, '/data/'))
    `;
    yield* sql`UPDATE items SET head = jsonb_set(head, '{data}', 'null') WHERE starts_with(kind, ${own})`;
  });

  const at = Effect.fn("ItemStore.at")((places: ReadonlyArray<Place>) =>
    places.length === 0 ? Effect.succeed([]) : whole(wantedAt(places)),
  );

  const heads = Effect.fn("ItemStore.heads")((branchId: BranchId, after: number, before: number) =>
    headsWhere(branchId, sql`o.position > ${after} AND o.position < ${before}`),
  );

  const headsAt = Effect.fn("ItemStore.headsAt")((branchId: BranchId, positions: ReadonlyArray<number>) =>
    headsWhere(branchId, sql`o.position = ANY(${positions}::float8[]::bigint[])`),
  );

  const behind = Effect.fn("ItemStore.behind")((branchId: BranchId, before: number, most: number) =>
    placesIn(branchId, sql`o.position < ${before} ORDER BY o.position DESC LIMIT ${most}`),
  );

  const ahead = Effect.fn("ItemStore.ahead")((branchId: BranchId, after: number, most: number) =>
    placesIn(branchId, sql`o.position > ${after} ORDER BY o.position LIMIT ${most}`),
  );

  const cameOf = Effect.fn("ItemStore.cameOf")((branchId: BranchId, calls: ReadonlyArray<CallId>, after: number) =>
    calls.length === 0
      ? Effect.succeed([])
      : headsWhere(
          branchId,
          sql`o.position > ${after} AND (
            (o.kind = 'Outcome' AND o.head->>'callId' = ANY(${calls}::text[])) OR
            (o.kind = 'Report' AND o.head->>'threadId' IN (
              SELECT t.id::text FROM threads t JOIN branches b ON b.thread_id = t.parent_id
              WHERE b.id = ${branchId} AND split_part(t.parent_call_id, '/', 1) = ANY(${calls}::text[])
            ))
          )`,
        ),
  );

  const partInStore: ItemStore["Service"]["part"] = Effect.fn("ItemStore.part")((id, position, path) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT o.media_type AS "mediaType", c.bytes
        FROM ${visible(sql`item_parts`, sql`o.position`)} JOIN contents c ON c.hash = o.hash
        WHERE o.position = ${position} AND o.path = ${path}
      `.pipe(asPart),
      ([part]) => part,
    ),
  );

  const callAt: ItemStore["Service"]["callAt"] = Effect.fn("ItemStore.callAt")((id, callId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT o.position::float8 AS position FROM ${shownItems}
        CROSS JOIN LATERAL jsonb_array_elements(o.head->'toolCalls') AS made
        WHERE o.kind = 'Assistant' AND (
          made->>'callId' = ${callId} OR starts_with(${callId}::text, (made->>'callId') || '/')
        ) ORDER BY o.position DESC LIMIT 1
      `.pipe(asPositions),
      ([found]) => found?.position,
    ),
  );

  const calledAt: ItemStore["Service"]["calledAt"] = Effect.fn("ItemStore.calledAt")((id, callId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT ${millisOf(sql, "o.created_at")} AS position FROM ${shownItems}
        CROSS JOIN LATERAL jsonb_array_elements(o.head->'toolCalls') AS made
        WHERE o.kind = 'Assistant' AND made->>'callId' = ${callId}
        ORDER BY o.position DESC LIMIT 1
      `.pipe(asPositions),
      ([found]) => found?.position,
    ),
  );

  const outline: ItemStore["Service"]["outline"] = Effect.fn("ItemStore.outline")((id, before, most) =>
    sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}, said AS (
        SELECT o.position, o.head FROM ${shownItems}
        WHERE o.kind = 'User' AND o.position < ${before} ORDER BY o.position DESC LIMIT ${most}
      ), spans AS (
        SELECT s.*, lead(s.position, 1, ${before}::bigint) OVER (ORDER BY s.position) AS next FROM said s
      )
      SELECT s.position::float8 AS position,
        jsonb_strip_nulls(jsonb_build_object('from', s.head->'from', 'note', s.head->'note')) AS who,
        s.position IN (
          SELECT o.first_position FROM ${visible(sql`turns`, sql`o.first_position`)}
        ) AS "beginsTurn",
        left(coalesce(
          nullif(btrim(s.head->>'text'), ''), s.head->'lineComments'->0->>'comment',
          s.head->'captures'->0->>'title', s.head->'attachments'->0->>'name', ''
        ), ${OUTLINED}::int) AS text,
        coalesce((
          SELECT left(o.head->>'text', ${OUTLINED}::int) FROM ${shownItems}
          WHERE o.kind = 'Assistant' AND o.head->>'text' <> '' AND o.position > s.position AND o.position < s.next
          ORDER BY o.position DESC LIMIT 1
        ), '') AS answer
      FROM spans s ORDER BY s.position DESC
    `.pipe(asOutline),
  );

  const files: ItemStore["Service"]["files"] = Effect.fn("ItemStore.files")((id) =>
    sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}, shown AS MATERIALIZED (
        SELECT o.position, o.head FROM ${shownItems} WHERE o.kind IN ('User', 'ToolResult', 'Outcome', 'Report')
      )
      SELECT o.position::float8 AS position, o.head->>'callId' AS "callId", f.file
      FROM shown o CROSS JOIN LATERAL (
        SELECT 1 AS part, a.nth, a.file FROM jsonb_path_query(o.head, '$.attachments[*]') WITH ORDINALITY AS a (file, nth)
        UNION ALL
        SELECT 2, a.nth, a.file FROM jsonb_path_query(o.head, '$.calls[*].images[*]') WITH ORDINALITY AS a (file, nth)
        UNION ALL
        SELECT 3, a.nth, a.file FROM jsonb_path_query(o.head, '$.images[*]') WITH ORDINALITY AS a (file, nth)
        UNION ALL
        SELECT 4, a.nth, a.file FROM jsonb_path_query(o.head, '$.along.attachments[*]') WITH ORDINALITY AS a (file, nth)
      ) f
      ORDER BY o.position, f.part, f.nth
    `.pipe(asFiles),
  );

  const exchanges: ItemStore["Service"]["exchanges"] = Effect.fn("ItemStore.exchanges")(
    (id, { most, isOfAgents = false, after, before, since }) =>
      sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}, said AS (
        SELECT o.position, o.kind, o.head, coalesce(m.created_at, o.created_at) AS sent_at, m.key
        FROM ${shownItems} LEFT JOIN LATERAL (
          SELECT m.created_at, m.key FROM thread_inbox m JOIN branches b ON b.thread_id = m.thread_id
          WHERE b.id = o.branch_id AND m.position = o.position ORDER BY m.created_at LIMIT 1
        ) m ON true
        WHERE ${sql.and([
          isOfAgents
            ? sql`o.kind = 'User' AND o.head->>'from' IN ('agent', 'automation') AND o.head->'isPersons' IS NULL
                AND o.head->'note' IS NULL`
            : sql`((o.kind = 'User' AND (o.head->'from' IS NULL OR o.head->'isPersons' IS NOT NULL))
                OR (o.kind IN ('ToolResult', 'Outcome') AND o.head->'byPerson' IS NOT NULL))`,
          ...(after === undefined ? [] : [sql`o.position > ${after}`]),
          ...(before === undefined ? [] : [sql`o.position < ${before}`]),
          // None is written down before it was sent.
          ...(since === undefined
            ? []
            : [sql`o.created_at >= ${timeOf(since)}`, sql`coalesce(m.created_at, o.created_at) >= ${timeOf(since)}`]),
        ])}
        ORDER BY o.position DESC LIMIT ${most}
      )
      SELECT s.position::float8 AS position, s.key, ${millisOf(sql, "s.sent_at")} AS "sentAt", coalesce((
        SELECT json_agg(a.position ORDER BY a.position) FROM (
          SELECT o.position::float8 AS position FROM ${shownItems}
          WHERE s.kind = 'User' AND o.kind = 'Assistant' AND o.head->>'text' <> '' AND o.position < s.position
            AND o.created_at < s.sent_at
          ORDER BY o.position DESC LIMIT CASE WHEN s.head->'via' IS NULL THEN 1 ELSE ${SAID_BEFORE}::int END
        ) a
      ), '[]') AS after, coalesce((
        SELECT EXISTS (
          SELECT 1 FROM jsonb_array_elements(t.ceiling) AS party WHERE NOT party ?| ARRAY['place', 'level', 'isReport']
        ) FROM (
          SELECT o.ceiling FROM ${visible(sql`turns`, sql`o.first_position`)}
          WHERE o.first_position < s.position ORDER BY o.first_position DESC LIMIT 1
        ) t
      ), false) AS "isAfterOthers"
      FROM said s ORDER BY s.position
    `.pipe(asExchanges),
  );

  const spokenAt: ItemStore["Service"]["spokenAt"] = Effect.fn("ItemStore.spokenAt")((id, position) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}, spoken AS (
          SELECT o.position, o.head FROM ${shownItems}
          WHERE o.position <= ${position} AND o.kind = ANY(${[...MESSAGE_KINDS, "Assistant"]}::text[])
          ORDER BY o.position DESC LIMIT 1
        ), calls AS (
          SELECT DISTINCT made->>'callId' AS id FROM spoken s CROSS JOIN LATERAL jsonb_array_elements(s.head->'toolCalls') AS made
        ), results AS (
          SELECT o.position FROM ${shownItems}
          WHERE o.kind = 'ToolResult' AND o.position > (SELECT s.position FROM spoken s)
            AND o.head->>'callId' IN (SELECT c.id FROM calls c)
        )
        SELECT s.position::float8 AS position,
          (SELECT coalesce(max(o.position), 0) FROM ${shownItems} WHERE o.position < s.position)::float8 AS before,
          (SELECT count(*) FROM calls)::int AS calls, (SELECT count(*) FROM results)::int AS results,
          (SELECT max(r.position) FROM results r)::float8 AS "lastResult"
        FROM spoken s
      `.pipe(asSpoken),
      ([spoken]) => spoken,
    ),
  );

  return ItemStore.of({
    all,
    add,
    forgetData,
    read,
    at,
    heads,
    headsAt,
    behind,
    ahead,
    cameOf,
    part: partInStore,
    callAt,
    calledAt,
    outline,
    files,
    exchanges,
    spokenAt,
  });
});

export const ItemStoreLive = Layer.effect(ItemStore, makeItemStore());
