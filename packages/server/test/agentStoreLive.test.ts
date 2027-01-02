// @module-tag database
import { ask } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { SaveAgent } from "@loft/domain/Agent";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeAgentStore } from "../src/agents/AgentStoreLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { projectRow } from "./support/loft/threadRow.ts";

const asZones = Schema.decodeUnknownEffect(Schema.Tuple([Schema.Struct({ id: ZoneId })]));
const zoneRow = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, name: string) {
  const [{ id }] = yield* sql`
    INSERT INTO zones (name, settings, created_at) VALUES (${name}, '{}', ${yield* now}) RETURNING id::text
  `.pipe(Effect.flatMap(asZones));
  return id;
});

layer(MigratedDatabase)("the table of agents", (it) => {
  it.effect("has each as it was saved last, and takes a name again where the other is not, or is no more", () =>
    Effect.gen(function* () {
      const { add, change, configure, get, remove } = yield* makeAgentStore();
      const sql = yield* SqlClient.SqlClient;
      const [near, far] = [yield* zoneRow(sql, "Near"), yield* zoneRow(sql, "Far")];
      const plain: SaveAgent = { name: "Reader", uses: ["thread"], settings: {}, zones: onlyIn(near) };
      const full: SaveAgent = {
        ...plain,
        description: "Reads, and changes nothing.",
        uses: ["thread", "subagent"],
        settings: { instructions: "Read.", level: "read", plugins: { radio: false } },
      };

      const id = yield* add(plain);
      yield* change(id, { description: full.description ?? null });
      yield* change(id, { uses: full.uses });
      yield* ask(configure(id, { instructions: "Read.", plugins: { radio: false } }));
      yield* ask(configure(id, { level: "read" }));
      expect(yield* ask(get(id))).toEqual({ ...full, id });
      yield* change(id, { description: null, uses: plain.uses });
      yield* ask(configure(id, { instructions: null, level: null, plugins: { radio: null } }));
      expect(yield* ask(get(id))).toEqual({ ...plain, id });

      expect(yield* Effect.flip(add({ ...plain, name: "reader" }))).toMatchObject({ _tag: "Rejected" });
      const other = yield* add({ ...plain, zones: onlyIn(far) });
      expect(yield* Effect.flip(change(other, { scope: { zones: onlyIn(near) } }))).toMatchObject({ _tag: "Rejected" });
      yield* ask(remove(id));
      expect(yield* ask(get(id))).toBeUndefined();
      expect(yield* change(id, { name: "Writer" })).toBe(false);
      expect(yield* ask(configure(id, { level: "read" }))).toBe(false);
      yield* add(plain);
    }),
  );

  it.effect("keeps what a later version says in its settings", () =>
    Effect.gen(function* () {
      const { add, change, configure, list } = yield* makeAgentStore();
      const sql = yield* SqlClient.SqlClient;
      const saved: SaveAgent = { name: "Later", uses: ["thread"], settings: { level: "read", instructions: "Read." } };
      const id = yield* add(saved);
      yield* sql`
        UPDATE agents SET settings = settings || '{"voice": "calm"}', uses = uses || '{chat}' WHERE id = ${id}::uuid
      `;
      expect((yield* ask(list)).find((one) => one.id === id)).toEqual({ ...saved, id });

      yield* ask(configure(id, { level: "ask", instructions: null }));
      yield* change(id, { description: "Comes later." });
      expect(yield* sql`SELECT settings, uses FROM agents WHERE id = ${id}::uuid`).toEqual([
        { settings: { level: "ask", voice: "calm" }, uses: ["thread", "chat"] },
      ]);

      yield* change(id, { uses: ["subagent"] });
      expect(yield* sql`SELECT uses FROM agents WHERE id = ${id}::uuid`).toEqual([{ uses: ["subagent", "chat"] }]);
    }),
  );

  it.effect("has one of a project only there", () =>
    Effect.gen(function* () {
      const { add, get } = yield* makeAgentStore();
      const projectId = yield* projectRow(yield* SqlClient.SqlClient);
      const saved: SaveAgent = { name: "Own", uses: ["thread"], settings: {}, projectId };
      const id = yield* add(saved);

      expect(yield* ask(get(id))).toEqual({ ...saved, id });
    }),
  );
});
