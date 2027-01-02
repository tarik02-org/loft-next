import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { ComputerRules, ComputerTicket } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ComputerRecord, ComputerStore } from "./ComputerStore.ts";

const asRecords = rows(ComputerRecord);
const asIds = rows(Schema.Struct({ id: EnvironmentId }));
const encodeRules = Schema.encodeEffect(Schema.fromJsonString(ComputerRules));
const encodeTickets = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(ComputerTicket)));

export const makeComputerStore = Effect.fn("makeComputerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("computers", ComputerRecord, "key");
  const records = (condition: Statement.Fragment) => sql`
    SELECT key, environment_id::text AS "environmentId", system, arch, ${millisOf(sql, "seen_at")} AS "seenAt",
      paused, trouble, rules, tickets, version, updates, ${millisOf(sql, "update_asked_at")} AS "updateAskedAt",
      update_problem AS "updateProblem", left_at IS NOT NULL AS "hasLeft"
    FROM computers WHERE ${condition} ORDER BY key
  `;
  const one = (condition: Statement.Fragment) => Effect.map(asRecords(records(condition)), ([record]) => record);

  const all = asRecords(records(sql`true`));
  const present = fitting(records(sql`environment_id IS NOT NULL`));
  const byKey = Effect.fn("ComputerStore.byKey")((key: string) => one(sql`key = ${key}`));
  const get = Effect.fn("ComputerStore.get")((id: EnvironmentId) => one(sql`environment_id = ${uuid(id)}`));

  const still = Effect.fnUntraced(function* (ids: ReadonlyArray<EnvironmentId>) {
    const found = yield* asIds(sql`
      SELECT environment_id::text AS id FROM computers WHERE environment_id = ANY(${uuids(ids)}::uuid[])
    `);
    return new Set(found.map(({ id }) => id));
  });

  const add: ComputerStore["Service"]["add"] = Effect.fn("ComputerStore.add")(({ key, environmentId, system, arch }) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        INSERT INTO computers (key, environment_id, system, arch, seen_at)
        VALUES (${key}, ${environmentId}, ${system}, ${arch}, ${time})
      `),
    ),
  );

  const renew = Effect.fnUntraced(function* (key: string, next: string) {
    yield* sql`
      UPDATE computers SET key = ${next}
      WHERE key = ${key} AND NOT EXISTS (SELECT 1 FROM computers WHERE key = ${next})
    `;
    return (yield* one(sql`key = ${next}`)) !== undefined;
  });

  const say: ComputerStore["Service"]["say"] = Effect.fnUntraced(function* (key, { paused, trouble, rules, tickets }) {
    const json = rules === null ? null : yield* Effect.orDie(encodeRules(rules));
    const given = yield* Effect.orDie(encodeTickets(tickets));
    yield* sql`
      UPDATE computers SET paused = ${paused}, trouble = ${trouble}, rules = ${json}::text::jsonb,
        tickets = ${given}::text::jsonb, seen_at = ${yield* now}
      WHERE key = ${key}
    `;
  });

  const runs: ComputerStore["Service"]["runs"] = Effect.fn("ComputerStore.runs")(
    (key, { version, updates, notUpdated = null }) =>
      Effect.asVoid(sql`
      UPDATE computers SET version = ${version}, updates = ${updates},
        update_asked_at = CASE WHEN version = ${version} AND ${notUpdated}::text IS NULL THEN update_asked_at END,
        update_problem = coalesce(${notUpdated}, CASE WHEN version = ${version} THEN update_problem END)
      WHERE key = ${key}
    `),
  );

  const askUpdate = Effect.fn("ComputerStore.askUpdate")((id: EnvironmentId) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        UPDATE computers SET update_asked_at = ${time}, update_problem = NULL WHERE environment_id = ${uuid(id)}
      `),
    ),
  );

  const notUpdated = Effect.fn("ComputerStore.notUpdated")((key: string, problem: string) =>
    Effect.asVoid(sql`UPDATE computers SET update_asked_at = NULL, update_problem = ${problem} WHERE key = ${key}`),
  );

  const seen = Effect.fn("ComputerStore.seen")((key: string) =>
    Effect.flatMap(now, (time) => Effect.asVoid(sql`UPDATE computers SET seen_at = ${time} WHERE key = ${key}`)),
  );

  const leave = Effect.fn("ComputerStore.leave")((key: string) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`UPDATE computers SET left_at = ${time}, seen_at = ${time} WHERE key = ${key}`),
    ),
  );

  return ComputerStore.of({
    all,
    present,
    byKey,
    get,
    still,
    add,
    renew,
    say,
    runs,
    askUpdate,
    notUpdated,
    seen,
    leave,
  });
});

export const ComputerStoreLive = Layer.effect(ComputerStore, makeComputerStore());
