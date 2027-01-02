import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { inserted } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { together } from "@loft/database/together";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Glance } from "../Link.ts";
import type { LinkId } from "../Link.ts";
import type { ItemRef, AccountId } from "../contract/Forge.ts";
import { LinkStore, PullOfProject, SeenChange, StoredLink, WatchedLink } from "./LinkStore.ts";
import type { Meant, LinkedBy } from "./LinkStore.ts";
import { Seen } from "./news.ts";
import type { WatchEvents } from "./news.ts";

const encodeGlance = Schema.encodeSync(Schema.fromJsonString(Glance));
const encodeSeen = Schema.encodeSync(Schema.fromJsonString(Seen));
const encodeSeenChange = Schema.encodeSync(Schema.fromJsonString(SeenChange));
const asLinks = rows(StoredLink);
const asWatched = rows(WatchedLink);
const asPulls = rows(PullOfProject);
const asThreads = rows(Schema.Struct({ id: ThreadId }));
const asHeard = rows(Schema.Struct({ watching: Schema.Int, streams: Schema.Int }));
const asKeys = rows(Schema.Struct({ key: Schema.String }));

export const makeLinkStore = Effect.fn("makeLinkStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("plugin_coding.links", StoredLink);

  const isOpen = sql`coalesce(glance->>'state', 'open') NOT IN ('merged', 'closed')`;
  const inProject = (id: ProjectId) => sql`thread_id IN (SELECT id FROM threads WHERE project_id = ${uuid(id)})`;
  /** Is the same, whichever account sees it. */
  const isSame = ({ accountId, repository, kind, number }: ItemRef) => sql`
    address = (SELECT address FROM plugin_coding.accounts WHERE id = ${uuid(accountId)})
    AND lower(repository) = lower(${repository}) AND kind = ${kind} AND number = ${number}
  `;
  const isOf = (ref: ItemRef) => sql`account_id = ${uuid(ref.accountId)} AND ${isSame(ref)}`;
  const isMeant = ({ threadId, ref }: Meant) =>
    sql.and([
      ...(threadId === undefined ? [] : [sql`thread_id = ${uuid(threadId)}`]),
      ...(ref === undefined ? [] : [isSame(ref)]),
    ]);

  const refOf = sql`json_build_object(
    'accountId', account_id, 'repository', repository, 'kind', kind, 'number', number
  )`;
  const found = (condition: Statement.Fragment) => sql`
    SELECT id::text, thread_id::text AS "threadId", by, address, note, passive, watched AS "isWatched", glance, seen, mark, problem,
      is_own AS "isOwn", watch_events AS "on",
      ${millisOf(sql, "looked_at")} AS "lookedAt", ${millisOf(sql, "ended_at")} AS "endedAt",
      ${refOf} AS ref
    FROM plugin_coding.links WHERE ${condition} ORDER BY created_at, number
  `;
  const shown = (condition: Statement.Fragment) => found(sql`NOT hidden AND ${condition}`).pipe(fitting);

  const allInStore = found(sql`true`).pipe(asLinks);
  const list = Effect.fn("LinkStore.list")((of?: Meant) => shown(of === undefined ? sql`true` : isMeant(of)));

  const around: LinkStore["Service"]["around"] = Effect.fn("LinkStore.around")((id, { started, spoken }) =>
    shown(sql`(
      thread_id = ${uuid(id)} OR (is_own AND thread_id = ANY(${uuids(started)}::uuid[]))
      OR (address, lower(repository), kind, number) IN (
        SELECT s.address, lower(s.repository), s.kind, s.number
        FROM json_to_recordset(${JsonText.of(spoken)}::text::json) AS s(address text, repository text, kind text, number integer)
      )
    )`),
  );

  // Asked for each message, with what other plugins have.
  const watchedInStore = Effect.fn("LinkStore.watched")(
    (threads: ReadonlyArray<ThreadId> | undefined, scripts: ReadonlyArray<LinkId> = []) =>
      together(
        sql,
        sql`
      SELECT id::text, thread_id::text AS "threadId", ${refOf} AS ref, passive,
        ${millisOf(sql, sql`coalesce(watched_at, created_at)`)} AS since
      FROM plugin_coding.links
      WHERE (watched OR id = ANY(${uuids(scripts)}::uuid[])) AND NOT hidden
        AND ${threads === undefined ? sql`true` : sql`thread_id = ANY(${uuids(threads)}::uuid[])`}
      ORDER BY created_at, number
    `,
      ).pipe(asWatched),
  );

  const threads =
    sql`SELECT DISTINCT thread_id::text AS id FROM plugin_coding.links WHERE NOT hidden AND (watched OR ${isOpen})`.pipe(
      asThreads,
      Effect.map((all) => all.map(({ id }) => id)),
    );

  const ofProject = Effect.fn("LinkStore.ofProject")((id: ProjectId) => shown(inProject(id)));

  const pulls = sql`
    SELECT t.project_id::text AS "projectId", l.thread_id::text AS "threadId", ${refOf} AS ref, l.address, l.glance->>'state' AS state,
      l.seen->>'commit' AS commit, l.is_own AS "isOwn", ${millisOf(sql, "l.ended_at")} AS "endedAt"
    FROM plugin_coding.links l JOIN threads t ON t.id = l.thread_id
    WHERE l.kind = 'pull' AND NOT l.hidden ORDER BY l.created_at, l.number
  `.pipe(asPulls);

  const withAccount = Effect.fn("LinkStore.withAccount")((ref: ItemRef) => shown(isOf(ref)));

  const due: LinkStore["Service"]["due"] = Effect.fn("LinkStore.due")(function* ({
    at,
    isShown,
    scripts = [],
    resting,
    putAway,
    pace: { watched, heard, confirmed, shown: others, quiet },
  }) {
    const [rarely, less] = quiet;
    const isAmong = (ids: Iterable<ThreadId>) => sql`thread_id = ANY(${uuids([...ids])}::uuid[])`;
    const settled = [...putAway].flatMap(([id, by]) => (by === "project" ? [id] : []));
    const isWaited = sql`((watched OR id = ANY(${uuids(scripts)}::uuid[])) AND NOT ${isAmong(putAway.keys())})`;
    const isUnconfirmed = sql`(seen->>'isPassing' = 'true' AND seen->>'checked' IS DISTINCT FROM 'passing')`;
    return yield* shown(sql`
      (${isWaited} OR (
        ${isOpen} AND ${isShown}::boolean AND (NOT ${isAmong(settled)} OR looked_at IS NULL OR looked_at < stirred_at)
      )) AND NOT account_id = ANY(${uuids(resting)}::uuid[])
      AND (looked_at IS NULL OR looked_at < ${timeOf(at)} - CASE
        WHEN ${isWaited} AND heard_until > ${timeOf(at)} AND problem IS NULL
          THEN (CASE WHEN ${isUnconfirmed} THEN ${confirmed} ELSE ${heard} END)::interval
        ELSE greatest(
          (CASE WHEN ${isWaited} THEN ${watched} ELSE ${others} END)::interval,
          CASE WHEN seen->>'isRunning' = 'true' THEN NULL
            WHEN stirred_at < ${timeOf(at)} - ${rarely.after}::interval THEN ${rarely.every}::interval
            WHEN stirred_at < ${timeOf(at)} - ${less.after}::interval THEN ${less.every}::interval END
        ) END)
    `);
  });

  const isKnown = Effect.fn("LinkStore.isKnown")(function* (id: ProjectId, ref: ItemRef) {
    const known = yield* sql`SELECT 1 FROM plugin_coding.links WHERE ${isSame(ref)} AND ${inProject(id)} LIMIT 1`;
    return known.length > 0;
  });

  const issuesOf = Effect.fn("LinkStore.issuesOf")((id: ProjectId) =>
    sql`
      SELECT repository || '-' || number AS key FROM plugin_coding.links WHERE kind = 'issue' AND ${inProject(id)}
    `.pipe(
      asKeys,
      Effect.map((keys) => new Set(keys.map(({ key }) => key))),
    ),
  );

  const add = Effect.fn("LinkStore.add")(function* (threadId: ThreadId, ref: ItemRef, by: LinkedBy) {
    const { accountId, repository, kind, number } = ref;
    const time = yield* now;
    yield* sql`
      INSERT INTO plugin_coding.links AS existing (
        thread_id, account_id, address, repository, kind, number, by, is_own, created_at, stirred_at
      )
      SELECT ${threadId}, id, address, ${repository}, ${kind}, ${number}, ${by === "watch" ? "agent" : by},
        ${by !== "watch"}, ${time}, ${time}
      FROM plugin_coding.accounts WHERE id = ${uuid(accountId)}
      ON CONFLICT (thread_id, address, lower(repository), kind, number) DO UPDATE SET
        hidden = existing.hidden AND excluded.by = 'branch',
        is_own = excluded.is_own OR (existing.is_own AND NOT existing.hidden),
        account_id = CASE WHEN existing.hidden AND excluded.by <> 'branch' THEN excluded.account_id ELSE existing.account_id END
    `;
  });

  const see: LinkStore["Service"]["see"] = Effect.fn("LinkStore.see")(function* (
    id,
    { glance, seen, mark, isOver, at, endedAt = at },
  ) {
    const next = { glance: sql`${encodeGlance(glance)}::text::jsonb`, seen: sql`${encodeSeen(seen)}::text::jsonb` };
    yield* sql`
      UPDATE plugin_coding.links SET glance = ${next.glance}, seen = ${next.seen}, mark = ${mark}, problem = NULL,
        looked_at = ${timeOf(at)},
        stirred_at = CASE WHEN (glance, seen) IS DISTINCT FROM (${next.glance}, ${next.seen}) THEN ${timeOf(at)}
          ELSE stirred_at END,
        watched = watched AND NOT ${isOver}::boolean,
        ended_at = CASE WHEN NOT ${isOver}::boolean THEN NULL
          WHEN glance IS NOT NULL AND ${isOpen} THEN ${timeOf(endedAt)} ELSE ended_at END
      WHERE id = ${uuid(id)}
    `;
  });

  const glimpse: LinkStore["Service"]["glimpse"] = Effect.fn("LinkStore.glimpse")(function* (
    id,
    { glance, isOver, at },
  ) {
    yield* sql`
      UPDATE plugin_coding.links SET glance = ${encodeGlance(glance)}::text::jsonb, problem = NULL,
        looked_at = ${timeOf(at)},
        ended_at = CASE WHEN NOT ${isOver}::boolean THEN NULL
          WHEN glance IS NOT NULL AND ${isOpen} THEN ${timeOf(at)} ELSE ended_at END
      WHERE id = ${uuid(id)}
    `;
  });

  const hear = Effect.fn("LinkStore.hear")(function* (refs: ReadonlyArray<ItemRef>, until: number | null) {
    yield* sql`
      UPDATE plugin_coding.links l SET heard_until = ${until === null ? null : timeOf(until)}
      FROM json_to_recordset(${JsonText.of(refs)}::text::json) AS r("accountId" uuid, repository text, number integer)
      WHERE l.account_id = r."accountId" AND lower(l.repository) = lower(r.repository) AND l.kind = 'pull'
        AND l.number = r.number
    `;
  });

  const heard = Effect.fn("LinkStore.heard")((id: AccountId, at: number) =>
    sql`
      SELECT count(*)::integer AS watching, (count(*) FILTER (WHERE until > ${timeOf(at)}))::integer AS streams
      FROM (
        SELECT max(heard_until) AS until FROM plugin_coding.links
        WHERE account_id = ${uuid(id)} AND kind = 'pull' AND watched AND NOT hidden GROUP BY lower(repository), number
      ) AS pulls
    `.pipe(asHeard, inserted),
  );

  const still = Effect.fn("LinkStore.still")(function* (ref: ItemRef, at: number) {
    yield* sql`UPDATE plugin_coding.links SET looked_at = ${timeOf(at)} WHERE ${isOf(ref)}`;
  });

  const fail = Effect.fn("LinkStore.fail")(function* (ref: ItemRef, problem: string, at: number) {
    yield* sql`UPDATE plugin_coding.links SET problem = ${problem}, looked_at = ${timeOf(at)} WHERE ${isOf(ref)}`;
  });

  const pass = Effect.fn("LinkStore.pass")(function* (id: LinkId, problem: string, at: number) {
    yield* sql`UPDATE plugin_coding.links SET problem = ${problem}, looked_at = ${timeOf(at)} WHERE id = ${uuid(id)}`;
  });

  const rest = Effect.fn("LinkStore.rest")(function* (id: AccountId, problem: string) {
    yield* sql`
      UPDATE plugin_coding.links SET problem = ${problem}
      WHERE account_id = ${uuid(id)} AND ${isOpen} AND problem IS DISTINCT FROM ${problem}::text
    `;
  });

  const stir: LinkStore["Service"]["stir"] = Effect.fn("LinkStore.stir")(function* (of, at) {
    const isIt = "id" in of ? sql`id = ${uuid(of.id)}` : isMeant(of);
    yield* sql`UPDATE plugin_coding.links SET stirred_at = ${timeOf(at)} WHERE ${isIt}`;
  });

  const noteInStore = Effect.fn("LinkStore.note")(function* (of: Meant, done: SeenChange) {
    yield* sql`
      UPDATE plugin_coding.links SET seen = seen || ${encodeSeenChange(done)}::text::jsonb, mark = NULL
      WHERE seen IS NOT NULL AND ${isMeant(of)}
    `;
  });

  const noteComment = Effect.fn("LinkStore.noteComment")(function* (ref: ItemRef, commentId: string) {
    yield* sql`
      UPDATE plugin_coding.links SET
        seen = jsonb_set(seen, '{comments}', (seen->'comments') || to_jsonb(${commentId}::text)),
        mark = NULL
      WHERE seen IS NOT NULL AND ${isSame(ref)}
    `;
  });

  const forgetSeen = Effect.fn("LinkStore.forgetSeen")(function* (of: Meant) {
    yield* sql`UPDATE plugin_coding.links SET glance = NULL, seen = NULL, mark = NULL WHERE ${isMeant(of)}`;
  });

  const hide = Effect.fn("LinkStore.hide")(function* (id: LinkId) {
    yield* sql`UPDATE plugin_coding.links SET hidden = true, watched = false, seen = seen - 'passive' WHERE id = ${uuid(id)}`;
  });

  const watch = Effect.fn("LinkStore.watch")(function* (
    id: LinkId,
    isWatched: boolean,
    note: string | undefined,
    on?: WatchEvents,
    passive = false,
  ) {
    yield* sql`
      UPDATE plugin_coding.links SET watched = ${isWatched}::boolean AND ${isOpen}, note = ${note ?? null},
        passive = ${passive}, watch_events = ${on === undefined ? null : JsonText.of(on)}::text::jsonb, watched_at = ${yield* now}
      WHERE id = ${uuid(id)}
    `;
  });

  return LinkStore.of({
    all: allInStore,
    list,
    around,
    watched: watchedInStore,
    threads,
    ofProject,
    pulls,
    withAccount,
    due,
    isKnown,
    issuesOf,
    add,
    see,
    glimpse,
    hear,
    heard,
    still,
    fail,
    pass,
    rest,
    stir,
    note: noteInStore,
    noteComment,
    forgetSeen,
    hide,
    watch,
  });
});

export const LinkStoreLive = Layer.effect(LinkStore, makeLinkStore());
