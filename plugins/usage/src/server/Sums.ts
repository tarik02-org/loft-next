import { atomically, query } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { rows, uuids } from "@loft/database/Store";
import { UsageByModel } from "@loft/domain/Engine";
import type { ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { Projects } from "@loft/plugin/server/Projects";
import { Spending } from "@loft/plugin/server/Spending";
import type { FollowsSpending } from "@loft/plugin/server/Spending";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { DaySpent } from "../SpentRpcs.ts";

const asDays = rows(DaySpent);
const encodeUsed = Schema.encodeEffect(Schema.fromJsonString(UsageByModel));

/** What was spent, by time, project and model. */
export class Sums extends Context.Service<
  Sums,
  FollowsSpending & {
    /** Adds what threads have used while nobody counted. */
    readonly catchUp: Effect.Effect<void>;
    /** Of the last so many days, as they are in the time zone. Those of UTC if nobody knows its name. */
    readonly days: (days: number, timeZone: string) => Effect.Effect<ReadonlyArray<DaySpent>>;
  }
>()("@loft/plugin-usage/server/Sums") {}

/** The last so many days there, the first one first. */
const lastDays = Effect.fnUntraced(function* (days: number, timeZone: string) {
  const zone = Option.getOrElse(DateTime.zoneMakeNamed(timeZone), () => DateTime.zoneMakeNamedUnsafe("UTC"));
  const today = DateTime.startOf(DateTime.setZone(yield* DateTime.now, zone), "day");
  // Where the clocks change at midnight, a day begins at one.
  return Arr.makeBy(days, (index) => DateTime.startOf(DateTime.subtract(today, { days: days - 1 - index }), "day"));
});

export const makeSums = Effect.fn("makeSums")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* Projects;
  const { ofThreads } = yield* Spending;

  /** Each model of a `UsageByModel` as a row. */
  const eachModel = (used: Statement.Fragment) => sql`
    SELECT m.key AS model, input, output, "cacheRead" AS cache_read, "cacheWrite" AS cache_write, cost,
      input + output + "cacheRead" + "cacheWrite" AS tokens
    FROM jsonb_each(${used}) m CROSS JOIN LATERAL jsonb_to_record(m.value) AS u(
      input float8, output float8, "cacheRead" float8, "cacheWrite" float8, cost float8
    )
  `;
  /** Adds rows of what was spent, of which there is one for each quarter, project and model. */
  const add = (spent: Statement.Fragment) => sql`
    INSERT INTO plugin_usage.by_quarter AS q (
      quarter, project_id, model, input, output, cache_read, cache_write, cost, unpriced
    ) ${spent}
    ON CONFLICT (quarter, project_id, model) DO UPDATE SET
      input = q.input + excluded.input, output = q.output + excluded.output,
      cache_read = q.cache_read + excluded.cache_read, cache_write = q.cache_write + excluded.cache_write,
      cost = CASE WHEN q.cost IS NULL THEN excluded.cost ELSE q.cost + coalesce(excluded.cost, 0) END,
      unpriced = q.unpriced + excluded.unpriced
  `;
  /** Adds rows with a `thread_id` and `tokens`, one for each thread. */
  const remember = (tokens: Statement.Fragment) => sql`
    INSERT INTO plugin_usage.counted AS c (thread_id, tokens) ${tokens}
    ON CONFLICT (thread_id) DO UPDATE SET tokens = c.tokens + excluded.tokens
  `;

  const used: Sums["Service"]["used"] = Effect.fn("Sums.used")(function* ({ threadId, projectId, models }) {
    const json = yield* Effect.orDie(encodeUsed(models));
    // In one order, so that two threads do not wait for each other.
    yield* query(sql`
      WITH used AS (${eachModel(sql`${json}::text::jsonb`)}), counted AS (${remember(sql`
        SELECT ${threadId}::uuid, sum(tokens) FROM used WHERE ${threadId}::uuid IS NOT NULL HAVING count(*) > 0
      `)})
      ${add(sql`
        SELECT date_bin('15 minutes', ${yield* now}, 'epoch'), ${projectId}::uuid, model, input, output, cache_read,
          cache_write, cost, CASE WHEN cost IS NULL THEN tokens ELSE 0 END
        FROM used ORDER BY model
      `)}
    `);
  });

  const passedOn: Sums["Service"]["passedOn"] = Effect.fn("Sums.passedOn")(function* (from, to) {
    yield* query(sql`
      WITH gone AS (
        DELETE FROM plugin_usage.by_quarter WHERE project_id = ANY(${uuids(from)}::uuid[]) RETURNING *
      )
      ${add(sql`
        SELECT quarter, ${to}::uuid, model, sum(input), sum(output), sum(cache_read), sum(cache_write), sum(cost),
          sum(unpriced)
        FROM gone GROUP BY quarter, model ORDER BY quarter, model
      `)}
    `);
  });

  const catchUp = Effect.gen(function* () {
    // Another server may be about to do the same.
    yield* query(sql`LOCK TABLE plugin_usage.counted IN SHARE ROW EXCLUSIVE MODE`);
    // What is missing of a thread is what it used last. Of a turn that began before that, it is a share.
    yield* query(sql`
      WITH used AS (
        SELECT t.thread_id, t.project_id, coalesce(t.at, ${yield* now}) AS at, u.* FROM ${ofThreads} t CROSS JOIN LATERAL (${eachModel(sql`t.used`)}) u
        WHERE u.tokens > 0
      ), missing AS (
        SELECT u.thread_id, sum(u.tokens) - coalesce(max(c.tokens), 0) AS tokens
        FROM used u LEFT JOIN plugin_usage.counted c ON c.thread_id = u.thread_id
        GROUP BY u.thread_id HAVING sum(u.tokens) > coalesce(max(c.tokens), 0)
      ), later AS (
        SELECT u.*, m.tokens AS missing, coalesce(sum(u.tokens) OVER (
          PARTITION BY u.thread_id ORDER BY u.at DESC, u.model ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ), 0) AS after
        FROM used u JOIN missing m ON m.thread_id = u.thread_id
      ), uncounted AS (
        SELECT *, least(1, (missing - after) / tokens) AS share FROM later WHERE after < missing
      ), counted AS (${remember(sql`SELECT thread_id, tokens FROM missing`)})
      ${add(sql`
        SELECT date_bin('15 minutes', at, 'epoch') AS quarter, project_id, model, round(sum(input * share)),
          round(sum(output * share)), round(sum(cache_read * share)), round(sum(cache_write * share)),
          sum(cost * share), round(coalesce(sum(tokens * share) FILTER (WHERE cost IS NULL), 0))
        FROM uncounted GROUP BY 1, 2, 3
      `)}
    `);
  }).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql), Effect.withSpan("Sums.catchUp"));

  const daysInSums = Effect.fn("Sums.days")(function* (days: number, timeZone: string) {
    const all = yield* projects.list;
    const known = byId(all);
    const parents = new Set(all.map(({ parentId }) => parentId));
    const topOf = (id: ProjectId) => lineTo(known, id)[0]?.id ?? null;
    // One by itself is a single piece of work, of which there are too many to be told apart.
    const shared = all.flatMap(({ id }) => (parents.has(topOf(id)) ? [id] : []));
    // The database may not know the name of the zone: it lacks the old ones, which browsers still say.
    const last = yield* lastDays(days, timeZone);
    return yield* sql`
      SELECT (${last.map(DateTime.formatIsoDate)}::text[])[nth] AS day, "projectId", model, input, output, "cacheRead",
        "cacheWrite", cost, unpriced
      FROM (
        SELECT width_bucket(quarter, ${last.map(DateTime.formatIso)}::timestamptz[]) AS nth,
          CASE WHEN project_id = ANY(${uuids(shared)}::uuid[]) THEN project_id::text END AS "projectId", model,
          sum(input)::float8 AS input, sum(output)::float8 AS output, sum(cache_read)::float8 AS "cacheRead",
          sum(cache_write)::float8 AS "cacheWrite", sum(cost) AS cost, sum(unpriced)::float8 AS unpriced
        FROM plugin_usage.by_quarter WHERE quarter >= ${timeOf(DateTime.toEpochMillis(last[0]))}
        GROUP BY 1, 2, 3
      ) AS spent ORDER BY 1, 2, 3
    `.pipe(asDays, query);
  });

  return Sums.of({ used, passedOn, catchUp, days: daysInSums });
});

export const SumsLive = Layer.effect(Sums, makeSums());
