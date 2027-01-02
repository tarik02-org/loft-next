import { castOnce, typedRows, wholeIds } from "./statements.ts";
import { holds } from "./testing/holds.ts";

const STORE = "packages/server/src/threads/ThreadStoreLive.ts";
const MIGRATION = "packages/server/src/database/migrations/0090_A.ts";

holds("typed-rows", typedRows, {
  taken: [
    [STORE, "sql`SELECT 1`;"],
    [MIGRATION, "sql<{ readonly id: string }>`SELECT id FROM threads`;"],
  ],
  refused: [
    [STORE, "sql<{ readonly id: string }>`SELECT id FROM threads`;"],
    [STORE, 'sql.unsafe<Row>("SELECT 1");'],
    ["plugins/chat/src/server/a.ts", "type A = Statement.Statement<{ readonly id: string }>;"],
  ],
});

holds("whole-ids", wholeIds, {
  taken: [
    [STORE, "sql`SELECT id::text FROM threads WHERE id = ${uuid(id)}`;"],
    [MIGRATION, "sql`DELETE FROM threads WHERE id::text = ${id}`;"],
  ],
  refused: [
    [STORE, "sql`DELETE FROM threads WHERE id::text = ${id}`;"],
    [STORE, "sql`DELETE FROM threads WHERE id::text = ANY(${ids})`;"],
  ],
});

holds("cast-once", castOnce, {
  taken: [
    [STORE, "sql`SELECT 1 FROM threads WHERE id = ANY(${uuids(ids)}::uuid[])`;"],
    [STORE, "sql`SELECT 1 FROM items WHERE kind = ANY(${kinds}::text[])`;"],
    [MIGRATION, "sql`DELETE FROM threads WHERE id = ANY(${ids}::text[]::uuid[])`;"],
  ],
  refused: [[STORE, "sql`SELECT 1 FROM threads WHERE id = ANY(${uuids(ids)}::text[]::uuid[])`;"]],
});
