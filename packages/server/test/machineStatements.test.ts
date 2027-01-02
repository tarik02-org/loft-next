// @module-tag database
import { now } from "@loft/database/time";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { expect, layer } from "@effect/vitest";

import { Machines } from "../src/machines/Machines.ts";
import { bringProvider, endMachines, folders } from "./support/kits/machinery.ts";
import { environment, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { projectIn } from "./support/threads.ts";

endMachines();

const spans: Array<Tracer.NativeSpan> = [];
const tracer = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options);
    spans.push(span);
    return span;
  },
});
const rootOf = (span: Tracer.AnySpan): string =>
  span._tag === "ExternalSpan" ? "elsewhere" : Option.match(span.parent, { onNone: () => span.name, onSome: rootOf });

/** How often it goes to the database. What the server does beside it has other roots. */
const tripsOf = <A, E, R>(effect: Effect.Effect<A, E, R>, asking = /./) =>
  Effect.gen(function* () {
    spans.length = 0;
    yield* Effect.withSpan(effect, "counted", { root: true });
    return spans.filter((span) => {
      const statement = span.attributes.get("db.query.text");
      return typeof statement === "string" && asking.test(statement) && rootOf(span) === "counted";
    }).length;
  });

const GB = 1024 ** 3;
const SPEC = { image: "none", cpus: 1, memoryMb: 512, setup: "", folders: ["~/work"], retention: {} };

const SETTINGS = /FROM (projects|zones|global_settings)\b/;

const nested = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const outer = yield* projectIn(zoneId);
  return yield* projectIn(zoneId, { parentId: outer.id });
});

/** One that sleeps, in a project of its own within another if it is given none. */
const sleeping = Effect.fnUntraced(function* (provider: string, inside?: Project) {
  const sql = yield* SqlClient.SqlClient;
  const { id: projectId, zoneId } = inside ?? (yield* nested);
  const { id } = yield* environment(zoneId);
  const time = yield* now;
  yield* sql`
    INSERT INTO machines (environment_id, project_id, spec, from_template, kept, state, wanted, since, last_active_at, created_at)
    SELECT ${id}, ${projectId}, spec, spec, false, 'cold', 'cold', ${time}, ${time}, ${time}
    FROM (SELECT ${JSON.stringify({ ...SPEC, provider })}::text::jsonb AS spec) one
  `;
  return id;
});

layer(LoftTest({ tracer }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks as often for many sandboxes as for a few, also where the disk is full", () =>
    Effect.gen(function* () {
      const machines = yield* Machines;
      const full = yield* folders();
      const there: Array<EnvironmentId> = [];
      yield* bringProvider(full, (provider) => ({
        ...provider,
        keepsFree: { belowGb: 50, untilGb: 70 },
        measure: Effect.succeed({
          system: "Debian 14",
          startedAt: null,
          processor: { used: 0, threads: 8 },
          load: null,
          memory: { used: 0, size: GB },
          disks: [{ folder: "/srv", free: GB, size: 1000 * GB }],
        }),
        list: Effect.sync(() => there.map((label) => ({ ref: label, label, state: "cold" as const, takes: GB }))),
      }));
      const gone = yield* nested;
      yield* (yield* SqlClient.SqlClient)`UPDATE projects SET deleted_at = ${yield* now} WHERE id = ${gone.id}`;
      const some = Effect.gen(function* () {
        yield* sleeping("nobody/here");
        yield* sleeping("nobody/here", gone);
        there.push(yield* sleeping(full.id));
      });
      // The first look says that the disk is full.
      const trips = Effect.andThen(
        machines.look,
        Effect.all([tripsOf(machines.list), tripsOf(machines.look, SETTINGS)]),
      );
      yield* some;
      const ofFew = yield* trips;
      yield* Effect.repeat(some, { times: 3 });
      const ofMany = yield* trips;
      expect(yield* machines.list).toHaveLength(15);
      expect(ofMany).toEqual(ofFew);
    }),
  );
});
