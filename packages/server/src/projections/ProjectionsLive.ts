import { BranchId } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import { atomically, query, throughOutages } from "@loft/database/statements";
import { rows, uuids } from "@loft/database/Store";
import type { PluginId, PluginProblem } from "@loft/domain/Plugin";
import type { Batch, Projection } from "@loft/plugin/server/Projection";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { makeBoard } from "../changes/board.ts";
import { Changes } from "../changes/Changes.ts";
import { History } from "../history/History.ts";
import { itemKey } from "../history/itemKey.ts";
import { Projections } from "./Projections.ts";

/** How much is done in one transaction. PGlite has one connection, and a transaction keeps it from all others. */
const MOST_ITEMS = 50;
const MOST_BRANCHES = 50;
const MOST_DELETED = 500;
const LONGEST = Duration.seconds(5);
/** After each piece, so that others get their turn. */
const PAUSE = Duration.millis(20);
/** What agents write comes in quick succession. */
const SETTLE = Duration.millis(300);
/** Deletions tell nobody, and neither does another server that fills the same table and stops. */
const LOOK_AGAIN = Duration.minutes(5);
const ELSEWHERE = Duration.seconds(10);
/** Within a quarter of a minute. After that it is not the moment that is wrong. */
const AGAIN = { schedule: Schedule.exponential(Duration.millis(250), 3), times: 4 };

class ProjectionFailed extends Schema.TaggedError<ProjectionFailed>()("ProjectionFailed", { cause: Schema.Defect() }) {}

type Threads = ReadonlySet<ThreadId> | "all";
const BranchRow = Schema.Struct({
  id: BranchId,
  /** Up to where the projection knows it, and the last item there is. */
  after: Schema.Int,
  last: Schema.Int,
});
const asBranches = rows(BranchRow);
const asPlaces = rows(Schema.Struct({ branchId: BranchId, position: Schema.Int }));
const asVersions = rows(Schema.Struct({ version: Schema.Int }));

/** What was wrong at first: of a statement the outer ones only say that it failed. */
const messageOf = (failure: unknown): string => ErrorText.of(ErrorText.causesOf(failure).at(-1) ?? failure);

export const makeProjections = Effect.fn("makeProjections")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const history = yield* History;
  const changes = yield* Changes;
  const written = makeBoard<Threads>();
  const problems = yield* SubscriptionRef.make<ReadonlyMap<PluginId, ReadonlyArray<PluginProblem>>>(new Map());

  yield* changes.threads.pipe(Stream.runForEach(written.tell), Effect.forkScoped({ startImmediately: true }));

  /** Items that a projection has not seen, of a few branches at once, and up to where that brings each of these. */
  const unseen = Effect.fnUntraced(function* (plugin: PluginId, { name, kinds }: Projection, among: Threads) {
    const branches = yield* sql`
      SELECT b.id::text, coalesce(c.position, 0)::float8 AS after, l.last::float8 AS last
      FROM branches b
      LEFT JOIN projection_cursors c ON c.branch_id = b.id AND c.plugin = ${plugin} AND c.name = ${name}
      CROSS JOIN LATERAL (SELECT max(position) AS last FROM items i WHERE i.branch_id = b.id) l
      WHERE l.last > coalesce(c.position, 0)
        AND ${among === "all" ? sql`true` : sql`b.thread_id = ANY(${uuids(among)}::uuid[])`}
      ORDER BY b.created_at, b.id LIMIT ${MOST_BRANCHES}
    `.pipe(asBranches, query);
    const places = yield* sql`
      SELECT i.branch_id::text AS "branchId", i.position::float8 AS position
      FROM unnest(
        ${branches.map(({ id }) => id)}::text[], ${branches.map(({ after }) => after)}::float8[],
        ${branches.map(({ last }) => last)}::float8[]
      ) WITH ORDINALITY AS b (id, after, last, place)
      JOIN items i ON i.branch_id = b.id::uuid AND i.position > b.after::bigint AND i.position <= b.last::bigint
      WHERE i.kind = ANY(${kinds}) ORDER BY b.place, i.position LIMIT ${MOST_ITEMS}
    `.pipe(asPlaces, query);
    const found = new Map((yield* history.at(places)).map((item) => [itemKey(item), item] as const));
    const items = places.flatMap((place) => found.get(itemKey(place)) ?? []);
    const isCut = places.length === MOST_ITEMS;
    const end = places.at(-1);
    // Those after the one that the last item is of were not come to.
    const reached = isCut ? branches.slice(0, branches.findIndex(({ id }) => id === end?.branchId) + 1) : branches;
    const cursors = reached.map(({ id, last }) => ({
      branchId: id,
      position: isCut && end?.branchId === id ? end.position : last,
    }));
    return { items, cursors, isMore: isCut || branches.length === MOST_BRANCHES };
  });

  /**
   * One piece of what is to be done, or nothing if another server is at it: whoever has the projection's row does it.
   */
  const step = Effect.fnUntraced(function* (plugin: PluginId, projection: Projection, among: Threads) {
    const { name, version, kinds, clear, apply } = projection;
    const its = sql`plugin = ${plugin} AND name = ${name}`;
    const [kept] = yield* sql`
      SELECT version FROM projections WHERE ${its} FOR UPDATE SKIP LOCKED
    `.pipe(asVersions, query);
    if (kept === undefined) {
      return "elsewhere";
    }
    if (kept.version > version) {
      return yield* Effect.die(new Error("A newer version of the plugin has filled this, and it is left as it is"));
    }
    if (kept.version < version) {
      yield* clear;
      yield* query(sql`DELETE FROM projection_cursors WHERE ${its}`);
      yield* query(sql`DELETE FROM projection_gone WHERE ${its}`);
      yield* query(sql`UPDATE projections SET version = ${version}, kinds = ${kinds} WHERE ${its}`);
      return "more";
    }
    const deleted = yield* sql`
      DELETE FROM projection_gone WHERE ${its} AND (branch_id, position) IN (
        SELECT branch_id, position FROM projection_gone WHERE ${its} LIMIT ${MOST_DELETED}
      ) RETURNING branch_id::text AS "branchId", position::float8 AS position
    `.pipe(asPlaces, query);
    const { items, cursors, isMore } = yield* unseen(plugin, projection, among);
    if (items.length > 0 || deleted.length > 0) {
      const batch: Batch = { items, deleted };
      yield* apply(batch);
    }
    if (cursors.length > 0) {
      yield* query(sql`
        INSERT INTO projection_cursors (plugin, name, branch_id, position)
        SELECT ${plugin}, ${name}, branch_id::uuid, position FROM unnest(
          ${cursors.map(({ branchId }) => branchId)}::text[], ${cursors.map(({ position }) => position)}::float8[]
        ) AS c (branch_id, position)
        ON CONFLICT (branch_id, plugin, name) DO UPDATE SET position = excluded.position
      `);
    }
    return isMore || deleted.length === MOST_DELETED ? "more" : "done";
  });

  const stopped = (plugin: PluginId, about: string, detail: string) =>
    SubscriptionRef.update(
      problems,
      (all) => new Map([...all, [plugin, [...(all.get(plugin) ?? []), { about, detail }]]]),
    );
  const forget = (plugin: PluginId, about: string) =>
    SubscriptionRef.updateSome(problems, (all) => {
      const before = all.get(plugin) ?? [];
      const left = before.filter((one) => one.about !== about);
      return left.length === before.length ? Option.none() : Option.some(new Map([...all, [plugin, left]]));
    });

  const follow = Effect.fn("Projections.follow")(function* (plugin: PluginId, projection: Projection) {
    const { name, version, kinds } = projection;
    const { take } = yield* written.read<Threads>((piece, news) =>
      piece === "all" || news === "all" ? "all" : new Set([...(piece ?? []), ...news]),
    );
    const piece = (among: Threads) =>
      throughOutages(
        step(plugin, projection, among).pipe(
          Effect.timeoutOrElse({
            duration: LONGEST,
            orElse: () => Effect.die(new Error("One piece of it took too long")),
          }),
          atomically,
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      ).pipe(
        Effect.catchDefect((cause) => Effect.fail(new ProjectionFailed({ cause }))),
        Effect.retry(AGAIN),
      );

    yield* throughOutages(
      query(sql`
        INSERT INTO projections (plugin, name, version, kinds) VALUES (${plugin}, ${name}, ${version}, ${kinds})
        ON CONFLICT DO NOTHING
      `),
    );
    let among: Threads = "all";
    for (;;) {
      const state = yield* piece(among);
      if (state === "more") {
        yield* Effect.sleep(PAUSE);
      } else if (state === "elsewhere") {
        yield* Effect.sleep(ELSEWHERE);
        // What was told meanwhile the other may have done, or not.
        among = "all";
      } else {
        among = yield* Effect.timeoutOrElse(take, {
          duration: LOOK_AGAIN,
          orElse: () => Effect.succeed("all" as const),
        });
        yield* Effect.sleep(SETTLE);
      }
    }
  }, Effect.scoped);

  const problemsInProjections = SubscriptionRef.changes(problems);

  const forgetPlugin = Effect.fn("Projections.forgetPlugin")(function* (plugin: PluginId) {
    yield* query(sql`DELETE FROM projections WHERE plugin = ${plugin}`);
  });

  const register = Effect.fn("Projections.register")(function* (plugin: PluginId, projection: Projection) {
    const { name, topic } = projection;
    if (topic !== undefined) {
      yield* changes.turns.pipe(
        Stream.runForEach(() => changes.tellOf(plugin, topic)),
        Effect.forkScoped({ startImmediately: true }),
      );
    }
    yield* Effect.addFinalizer(() => forget(plugin, name));
    yield* follow(plugin, projection).pipe(
      Effect.catchTag("ProjectionFailed", (error) =>
        Effect.andThen(
          Effect.logError("A projection has stopped", { projection: name, error }),
          stopped(plugin, name, messageOf(error.cause)),
        ),
      ),
      Effect.annotateLogs({ plugin }),
      Effect.forkScoped,
    );
  });

  return Projections.of({ problems: problemsInProjections, forgetPlugin, register });
});

export const ProjectionsLive = Layer.effect(Projections, makeProjections());
