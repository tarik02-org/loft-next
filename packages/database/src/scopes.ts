import type { EntityScope } from "@loft/domain/EntityScope";
import { ProjectId } from "@loft/domain/ProjectId";
import { overlap } from "@loft/domain/scopesOverlap";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, Zones } from "@loft/domain/Zones";
import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { rows, uuid, uuids } from "./Store.ts";
import { setZones, zonesOf } from "./zones.ts";
import type { ZonedTable } from "./zones.ts";

/** Where a row is available, as `scopeColumns` reads it. */
export const Scope = Schema.Struct({ projectId: Schema.NullOr(ProjectId), zones: Zones });
const asScopes = rows(Scope);
const asProjects = rows(Schema.Struct({ id: ProjectId, zoneId: ZoneId, line: Schema.Array(ProjectId) }));

export const scopeOf = ({ projectId, zones }: typeof Scope.Type): EntityScope =>
  projectId !== null ? { projectId } : zones._tag === "All" && zones.except.length === 0 ? {} : { zones };

export const scopeColumns = (sql: SqlClient.SqlClient, places: ZonedTable): Statement.Fragment =>
  sql`project_id::text AS "projectId", ${zonesOf(sql, places, places.table)} AS zones`;

/** Of a table with a `project_id`, in which a name may be there again where the others are not. */
export const makeScopes = Effect.fn("makeScopes")(function* (
  places: ZonedTable,
  /** Which rows still have their names, and what is said where one is taken. */
  { named, taken }: { readonly named?: Statement.Fragment; readonly taken: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const { table } = places;

  return {
    checkName: Effect.fnUntraced(function* (input: EntityScope & { readonly name: string }, id?: string) {
      // Overlap includes zone exceptions and project ancestry, which a unique index cannot compare.
      yield* sql`LOCK TABLE ${sql(table)} IN SHARE ROW EXCLUSIVE MODE`;
      const others = yield* sql`
        SELECT ${scopeColumns(sql, places)} FROM ${sql(table)}
        WHERE lower(name) = lower(${input.name}) AND id IS DISTINCT FROM ${uuid(id ?? null)} AND ${named ?? sql`true`}
      `.pipe(asScopes);
      if (others.length === 0) {
        return;
      }

      const ids = [input, ...others].flatMap((one) => (one.projectId ? [one.projectId] : []));
      const projects =
        ids.length === 0
          ? []
          : yield* sql`
              WITH RECURSIVE line AS (
                SELECT id AS root, id, parent_id, zone_id FROM projects WHERE id = ANY(${uuids(ids)}::uuid[])
                UNION ALL SELECT l.root, p.id, p.parent_id, p.zone_id FROM projects p JOIN line l ON p.id = l.parent_id
              ) SELECT root::text AS id, zone_id::text AS "zoneId", array_agg(id::text) AS line FROM line GROUP BY root, zone_id
            `.pipe(asProjects);

      const known = new Map(projects.map((one) => [one.id, one]));
      if (others.some((other) => overlap(input, scopeOf(other), known))) {
        return yield* new Rejected({ reason: { _tag: "NameTaken" }, detail: taken });
      }
    }),
    saveZones: (id: string, input: EntityScope) =>
      setZones(places, id, input.projectId === undefined ? (input.zones ?? ALL_ZONES) : NO_ZONE).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catchTag("NotFound", () =>
          Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "Choose a zone that still exists." })),
        ),
      ),
  };
});
