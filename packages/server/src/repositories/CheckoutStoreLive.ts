import { rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ProjectId } from "@loft/domain/Project";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { RepositoryId } from "@loft/domain/Repository";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";

import { isThere } from "../history/thatAreThere.ts";
import { environmentsWithin } from "../projects/environmentsWithin.ts";
import { CheckoutStore, KnownRemote, PlacedCheckout, StoredCheckout } from "./CheckoutStore.ts";

const asCheckouts = rows(StoredCheckout);
const asRemotes = rows(KnownRemote);
const asPlaced = rows(PlacedCheckout);
const asPlaces = rows(StoredCheckout.mapFields(Struct.omit(["remote"])));

export const makeCheckoutStore = Effect.fn("makeCheckoutStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  /**
   * The checkouts that projects have to do with, as rows with `project_id`, `environment_id`, `path`, `remote` and
   * `created_at`: their folders, and those that agents have been in without a word. Not what a person has taken away.
   */
  const checkouts = sql`(
    SELECT project_id, environment_id, path, remote, created_at FROM project_folders WHERE is_repository AND NOT hidden
    UNION ALL
    SELECT s.project_id, s.environment_id, s.path, s.remote, s.created_at FROM seen_checkouts s
    WHERE NOT EXISTS (
      SELECT 1 FROM project_folders f
      WHERE f.project_id = s.project_id AND f.environment_id = s.environment_id AND f.path = s.path
        AND (f.is_repository OR f.hidden)
    )
  )`;

  const all =
    sql`SELECT environment_id::text AS "environmentId", path, remote FROM seen_checkouts WHERE ${isThere(sql, sql`project_id`)}`.pipe(
      asCheckouts,
    );

  const ofProject = Effect.fn("CheckoutStore.ofProject")((id: ProjectId) =>
    sql`
      SELECT environment_id::text AS "environmentId", path, remote FROM ${checkouts} c
      WHERE project_id = ${uuid(id)} AND environment_id IN (${environmentsWithin(sql, id)})
      ORDER BY created_at, path
    `.pipe(asCheckouts),
  );

  const at = Effect.fn("CheckoutStore.at")((ids: ReadonlyArray<EnvironmentId>) =>
    sql`
      SELECT project_id::text AS "projectId", environment_id::text AS "environmentId", path, coalesce((
        SELECT bool_or(c.path = f.path OR starts_with(c.path, f.path || '/')) FROM project_folders f
        WHERE f.project_id = c.project_id AND f.environment_id = c.environment_id AND NOT f.hidden
      ), true) AS "isFolder" FROM ${checkouts} c
      WHERE environment_id = ANY(${uuids(ids)}::uuid[]) AND ${isThere(sql, sql`project_id`)}
      ORDER BY created_at, path
    `.pipe(asPlaced),
  );

  const remotes = Effect.fn("CheckoutStore.remotes")((within?: ReadonlyArray<ProjectId>) =>
    sql`
      SELECT DISTINCT p.zone_id::text AS "zoneId", c.remote
      FROM ${checkouts} c JOIN projects p ON p.id = c.project_id
      WHERE c.remote IS NOT NULL AND p.deleted_at IS NULL AND ${
        within === undefined
          ? sql`true`
          : sql`(p.id = ANY(${uuids(within)}::uuid[]) OR p.parent_id = ANY(${uuids(within)}::uuid[]))`
      }
      ORDER BY c.remote
    `.pipe(asRemotes),
  );

  const placeOf = Effect.fn("CheckoutStore.placeOf")((id: RepositoryId) =>
    sql`SELECT environment_id::text AS "environmentId", path FROM project_folders WHERE id = ${uuid(id)}`.pipe(
      asPlaces,
      Effect.map(([place]) => place),
    ),
  );

  const see = Effect.fn("CheckoutStore.see")(function* (
    id: ProjectId,
    { environmentId, path, remote }: StoredCheckout,
  ) {
    yield* sql`
      INSERT INTO seen_checkouts (project_id, environment_id, path, remote, created_at)
      VALUES (${id}, ${environmentId}, ${path}, ${remote}, ${yield* now})
      ON CONFLICT (project_id, environment_id, path) DO UPDATE SET remote = excluded.remote
    `;
  });

  const forget = Effect.fn("CheckoutStore.forget")(function* (
    id: ProjectId,
    { environmentId, path }: Pick<StoredCheckout, "environmentId" | "path">,
  ) {
    yield* sql`
      DELETE FROM seen_checkouts WHERE project_id = ${id} AND environment_id = ${environmentId} AND path = ${path}
    `;
  });

  return CheckoutStore.of({ all, ofProject, at, remotes, placeOf, see, forget });
});

export const CheckoutStoreLive = Layer.effect(CheckoutStore, makeCheckoutStore());
