// @module-tag database
import { now } from "@loft/database/time";
import { BranchId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { makeContextSize } from "../src/history/contextSize.ts";
import { makeLines } from "../src/history/lines.ts";
import { makeSessionStore } from "../src/history/SessionStoreLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

layer(MigratedDatabase)((it) => {
  it.effect("finds the last of a thread on what its branch shows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const thread = yield* threadRow(sql);
      const time = yield* now;
      const size = makeContextSize(sql)(thread);
      const [before, edited] = [crypto.randomUUID(), crypto.randomUUID()].map((id) => BranchId.make(id));
      const says = (branch: string | undefined, position: number, kind: string) =>
        sql`INSERT INTO items (branch_id, position, kind, head, created_at) VALUES (${branch}, ${position}, ${kind}, '{}', ${time})`;
      const turn = (branch: string | undefined, first: number, context: number | null) => sql`
        INSERT INTO turns (branch_id, ordinal, first_position, state, context, started_at)
        VALUES (${branch}, ${first}, ${first}, 'done', ${context}, ${time})
      `;
      const last = Effect.map((yield* makeSessionStore()).lastSaid(BranchId.make(edited ?? "")), (at) => at?.position);

      yield* sql`
        INSERT INTO branches (id, thread_id, is_current, parent_id, forked_at, created_at, shown_at) VALUES
          (${before}, ${thread}, false, NULL, NULL, ${time}, ${time}),
          (${edited}, ${thread}, true, ${before}, 2, ${time}, ${time})
      `;
      expect([yield* size, yield* last]).toEqual([null, undefined]);

      yield* turn(before, 1, 10);
      yield* says(before, 2, "Assistant");
      yield* turn(before, 3, 20);
      yield* says(before, 4, "Assistant");
      expect([yield* size, yield* last]).toEqual([10, 2]);

      yield* turn(edited, 5, 30);
      yield* says(edited, 6, "Assistant");
      expect([yield* size, yield* last]).toEqual([30, 6]);

      yield* says(edited, 7, "Compaction");
      expect(yield* size).toBeNull();

      yield* turn(edited, 8, null);
      yield* says(edited, 9, "Assistant");
      expect([yield* size, yield* last]).toEqual([30, 9]);
    }),
  );

  it.effect("has PostgreSQL expect few branches, or it reads all items there are", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { lineOf } = makeLines(sql);

      const [plan] = yield* sql`
        EXPLAIN WITH RECURSIVE ${lineOf({ branchId: BranchId.make(crypto.randomUUID()) })} SELECT * FROM line
      `;

      expect(Number(/rows=(\d+)/.exec(String(plan?.["QUERY PLAN"]))?.[1])).toBeLessThan(20);
    }),
  );
});
