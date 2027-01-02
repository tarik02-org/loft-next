import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { apart, uuids } from "@loft/database/Store";
import { ApiToken, TokenId } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AccessLimits } from "./AccessLimits.ts";
import { isOffIn, makeAccesses } from "./accesses.ts";

const NOWHERE: Limits = [];

const heldApart = apart(Schema.Struct({ id: TokenId, limits: ApiToken.fields.limits }));

export const makeAccessLimits = Effect.fn("makeAccessLimits")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { all } = yield* makeAccesses();

  const of = Effect.fn("AccessLimits.of")(function* (ids: ReadonlyArray<TokenId>) {
    const { fitting } = yield* query(
      heldApart(sql`
        SELECT id::text, limits FROM ${all}
        WHERE id = ANY(${uuids(ids)}::uuid[]) AND (expires_at IS NULL OR expires_at > ${yield* now})
          AND NOT ${isOffIn(sql)}
      `),
    );
    const known = new Map(fitting.map(({ id, limits }) => [id, limits]));
    return ids.map((id) => known.get(id) ?? (known.has(id) ? null : NOWHERE));
  });

  return AccessLimits.of({ of });
});

export const AccessLimitsLive = Layer.effect(AccessLimits, makeAccessLimits());
