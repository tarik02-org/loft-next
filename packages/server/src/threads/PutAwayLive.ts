import type { PutAwayBy } from "@loft/domain/Thread";
import { ask, rows, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import type { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import type { PluginRegistry } from "../registry/PluginRegistry.ts";
import type { Projects } from "../projects/Projects.ts";
import { needsPerson } from "./needsPerson.ts";
import type { OldThreadStore } from "./OldThreadStore.ts";
import { OldThreadStoreLive } from "./OldThreadStoreLive.ts";
import { PutAway } from "./PutAway.ts";
import { settledNow } from "./settledNow.ts";
import { ThreadEvents } from "./ThreadEvents.ts";
import type { Waiting } from "./Waiting.ts";

const asResting = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId, isClosed: Schema.Boolean }));
const asSaid = rows(
  Schema.Struct({
    id: ProjectId,
    /** Whether a person has said it of all that is inside, too. */
    isWhole: Schema.Boolean,
    needsPerson: Schema.Boolean,
  }),
);

/** All that is known of every thread is not looked at more often, however many ask. */
const LOOK_AGAIN = Duration.toMillis("10 seconds");

export const makePutAway = Effect.fn("makePutAway")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { topics } = yield* Changes;
  const { putAways } = yield* ThreadEvents;
  const services = yield* Effect.context<Catalog | OldThreadStore | PluginRegistry | Projects | Waiting>();

  /** Of these projects, those that a person said they were done with, and what is inside of them, as `settledProjects` has it. */
  const said = Effect.fnUntraced(function* (ids: ReadonlyArray<ProjectId>) {
    const time = yield* now;
    return yield* asSaid(sql`
      WITH RECURSIVE inside (top, id) AS (
        SELECT p.id, p.id FROM projects p
        WHERE p.id = ANY(${uuids(ids)}::uuid[]) AND p.settled AND p.deleted_at IS NULL
          AND coalesce(p.snoozed_until <= ${time}, true)
        UNION ALL
        SELECT i.top, c.id FROM inside i JOIN projects c ON c.parent_id = i.id
        WHERE c.deleted_at IS NULL AND c.pin IS NULL AND coalesce(c.snoozed_until <= ${time}, true)
      )
      SELECT i.top::text AS id, bool_and(coalesce(p.settled, false)) AS "isWhole", bool_or(EXISTS (
        SELECT 1 FROM threads t WHERE t.project_id = p.id AND ${needsPerson(sql, sql`t.id`)}
      )) AS "needsPerson"
      FROM inside i JOIN projects p ON p.id = i.id GROUP BY i.top
    `);
  });

  let last: { readonly at: number; readonly settled: ReadonlySet<ProjectId> } | undefined;
  /** By themselves too, as that is written nowhere. */
  const allSettled = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    if (last === undefined || at - last.at >= LOOK_AGAIN) {
      last = { at, settled: (yield* Effect.provideContext(settledNow, services)).settled };
    }
    return last.settled;
  });

  const settled = Effect.fn("PutAway.settled")(function* (ids: ReadonlyArray<ProjectId>) {
    const byHand = ids.length === 0 ? [] : (yield* ask(said(ids))).filter((one) => !one.needsPerson);
    const whole = byHand.filter(({ isWhole }) => isWhole).map(({ id }) => id);
    if (whole.length === byHand.length) {
      return new Set(whole);
    }
    // What is inside may have settled by itself.
    const all = yield* allSettled;
    return new Set(byHand.map(({ id }) => id).filter((id) => all.has(id)));
  });

  const among = Effect.fn("PutAway.among")(function* (ids: ReadonlyArray<ThreadId>) {
    if (ids.length === 0) {
      return new Map<ThreadId, PutAwayBy>();
    }
    const resting = yield* sql`
      SELECT t.id::text, t.project_id::text AS "projectId", t.closed_at IS NOT NULL AS "isClosed" FROM threads t
      WHERE t.id = ANY(${uuids(ids)}::uuid[]) AND t.state <> 'running'
    `.pipe(asResting, ask);
    const open = new Set(resting.flatMap(({ projectId, isClosed }) => (isClosed ? [] : [projectId])));
    const done = yield* settled([...open]);
    return new Map(
      resting.flatMap(({ id, projectId, isClosed }): ReadonlyArray<readonly [ThreadId, PutAwayBy]> =>
        isClosed ? [[id, "thread"]] : done.has(projectId) ? [[id, "project"]] : [],
      ),
    );
  });

  const changes = Stream.merge(
    putAways,
    topics.pipe(
      Stream.filter((news) => news.some((one) => (typeof one === "string" ? one : one.topic) === "projects")),
      Stream.map(() => undefined),
    ),
  );

  return PutAway.of({ settled, among, changes });
});

export const PutAwayLive = Layer.effect(PutAway, makePutAway()).pipe(Layer.provide(OldThreadStoreLive));
