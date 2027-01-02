import { rows, uuid, uuids } from "@loft/database/Store";
import type { Stored } from "@loft/database/Store";
import { inserted } from "@loft/database/statements";
import { mentionHref } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { LOFT } from "@loft/domain/Subscription";
import { ThreadId, ThreadState } from "@loft/domain/Thread";
import type { Split } from "@loft/plugin/server/ProjectSplits";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { wordsOfProject } from "./wordsWithin.ts";

/**
 * What becomes of the rows of a project as one of its threads becomes a project of its own: each table of the server with
 * a `project_id` says it here, and `docs/internals/projects.md` why.
 *
 * - `goes`: those of the thread are of the new project.
 * - `copied`: both have them, and each changes its own.
 * - `shared`: both have the same ones, which never change.
 * - `stays`: the new project begins with none.
 */
export const WHAT_BECOMES = {
  // The new project is inside the old one, and its threads have them wherever they are.
  agents: "stays",
  allow_offers_answered: "stays",
  answered_mcp_servers: "copied",
  attachments: "shared",
  attachments_also_in: "shared",
  called_skill_files: "copied",
  called_skills: "copied",
  // The new project is inside the old one, and so has them all the same.
  credentials: "stays",
  equipment_declined: "copied",
  machine_waits: "goes",
  machines: "stays",
  // What others may ask for in the old one holds in all inside it.
  may_ask: "stays",
  policy_places: "stays",
  profiles: "stays",
  project_environments: "copied",
  project_equipment: "copied",
  project_folders: "copied",
  said_by_hand: "stays",
  seen_checkouts: "copied",
  settings_preset_places: "stays",
  skills: "stays",
  terminals: "goes",
  threads: "goes",
  views: "goes",
  workspace_files: "copied",
  // The new project has one of its own.
  workspace_keys: "stays",
} as const satisfies Readonly<Record<string, "goes" | "copied" | "shared" | "stays">>;

/** Those that are copied as they are, each before what refers to it. Files are for their store, which encrypts them anew. */
const COPIED = [
  "project_environments",
  "project_equipment",
  "equipment_declined",
  "project_folders",
  "seen_checkouts",
  "answered_mcp_servers",
  "called_skills",
  "called_skill_files",
] as const satisfies ReadonlyArray<keyof typeof WHAT_BECOMES>;

const Moved = Schema.Struct({ id: ThreadId, state: ThreadState });
const asMoved = rows(Moved);
const asColumns = rows(Schema.Struct({ name: Schema.String }));
const Found = Schema.Struct({
  hasOthers: Schema.Boolean,
  hasGuests: Schema.Boolean,
  files: Schema.Int,
  sandboxes: Schema.Array(Schema.String),
});
const asFound = rows(Found);

export const makeSplitRows = Effect.fn("makeSplitRows")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const copy = Effect.fnUntraced(function* (table: (typeof COPIED)[number], { from, to }: Split) {
    const columns = yield* sql`
      SELECT column_name AS name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ${table} AND column_name NOT IN ('id', 'project_id')
      ORDER BY ordinal_position
    `.pipe(asColumns);
    const names = sql.csv(columns.map(({ name }) => sql`${sql(name)}`));
    yield* sql`
      INSERT INTO ${sql(table)} (project_id, ${names})
      SELECT ${to}::uuid, ${names} FROM ${sql(table)} WHERE project_id = ${uuid(from)}
    `;
  });

  /**
   * Environments go only to threads of the same project (`inheritedIn`). Of those that were begun from one another, some
   * leave and some stay, so each gets a word of its own for what it had from the other side. What is said for the project
   * is copied, and holds for both.
   */
  const sayEnvironments = ({ from, threadIds }: Split) => {
    const isLeaving = (id: Statement.Fragment) => sql`(${id} = ANY(${uuids(threadIds)}::uuid[]))`;
    return sql`
      INSERT INTO thread_equipment (thread_id, ref, is_here, by, zones)
      SELECT begun, ref, true, by, zones FROM (
        WITH RECURSIVE line AS (
          SELECT id AS begun, id, parent_id, started_by, 0 AS far, false AS is_parted
          FROM threads WHERE project_id = ${uuid(from)} AND parent_id IS NULL AND started_by IS NOT NULL
          UNION ALL
          SELECT l.begun, t.id, t.parent_id, t.started_by, l.far + 1,
            l.is_parted OR ${isLeaving(sql`t.id`)} <> ${isLeaving(sql`l.begun`)}
          FROM threads t JOIN line l ON t.id = coalesce(l.parent_id, l.started_by)
          WHERE t.project_id = ${uuid(from)}
        )
        SELECT DISTINCT ON (l.begun, a.ref) l.begun, l.is_parted, a.ref, a.is_here, a.by, a.zones
        FROM line l JOIN thread_equipment a ON a.thread_id = l.id
        WHERE starts_with(a.ref, 'env/') ORDER BY l.begun, a.ref, l.far
      ) nearest
      WHERE is_here AND is_parted AND ref NOT IN (SELECT w.ref FROM (${wordsOfProject(sql, sql`${uuid(from)}`)}) w)
    `;
  };

  return {
    /** The thread with its subagents. In a transaction nobody else writes in them until that ends. */
    hold: (id: ThreadId): Stored<ReadonlyArray<typeof Moved.Type>> =>
      sql`
        WITH RECURSIVE down AS (
          SELECT id FROM threads WHERE id = ${uuid(id)}
          UNION ALL SELECT t.id FROM threads t JOIN down ON t.parent_id = down.id
        )
        SELECT t.id::text, t.state FROM threads t
        WHERE t.id IN (SELECT id FROM down) ORDER BY t.created_at, t.id FOR UPDATE
      `.pipe(asMoved),
    /** What there is to know before a thread leaves its project. */
    about: (id: ThreadId, projectId: ProjectId): Stored<typeof Found.Type> =>
      sql`
        SELECT EXISTS (
          SELECT 1 FROM threads t WHERE t.project_id = ${uuid(projectId)} AND t.parent_id IS NULL AND t.id <> ${uuid(id)}
        ) AS "hasOthers", EXISTS (
          SELECT 1 FROM turns u JOIN branches b ON b.id = u.branch_id
          WHERE b.thread_id = ${uuid(id)} AND jsonb_path_exists(u.ceiling, '$[*].person')
        ) AS "hasGuests", (
          (SELECT count(*) FROM workspace_files f WHERE f.project_id = ${uuid(projectId)} AND f.kind = 'file')
          + (SELECT count(*) FROM attachments a WHERE a.project_id = ${uuid(projectId)} OR a.id IN (
            SELECT s.attachment_id FROM attachments_also_in s WHERE s.project_id = ${uuid(projectId)}
          ))
        )::int AS files, ARRAY(
          SELECT e.name FROM project_environments p JOIN environments e ON e.id = p.environment_id
          JOIN machines m ON m.environment_id = e.id
          WHERE p.project_id = ${uuid(projectId)} AND NOT m.kept AND m.state <> 'deleted' ORDER BY e.name
        ) AS sandboxes
      `.pipe(asFound, inserted),
    /** Within the transaction, after `hold`. */
    split: Effect.fn("SplitRows.split")(function* (split: Split) {
      const { from, to, threadIds } = split;
      const these = sql`ANY(${uuids(threadIds)}::uuid[])`;
      yield* sql`
        UPDATE projects n SET settles_only_by_hand = o.settles_only_by_hand, touched_at = o.touched_at,
          reopened_at = o.reopened_at
        FROM projects o WHERE n.id = ${uuid(to)} AND o.id = ${uuid(from)}
      `;
      yield* sayEnvironments(split);
      yield* Effect.forEach(COPIED, (table) => copy(table, split), { discard: true });
      yield* sql`UPDATE threads SET project_id = ${to} WHERE id = ${these}`;
      yield* sql`UPDATE terminals SET project_id = ${to} WHERE thread_id = ${these}`;
      // It keeps its place among those that wait for a sandbox, and gets a new one in the new project.
      yield* sql`UPDATE machine_waits SET project_id = ${to} WHERE thread_id = ${these}`;
      // What is half written there, and how far it was read.
      yield* sql`
        UPDATE views v SET project_id = ${to} WHERE v.project_id = ${uuid(from)} AND EXISTS (
          SELECT 1 FROM unnest(${threadIds}::text[]) AS its (id) WHERE strpos(v.key, its.id) + strpos(v.tab, its.id) > 0
        )
      `;
      // Without a place it is about the project of its thread, and that is another one now.
      yield* sql`
        UPDATE subscriptions SET arguments = arguments || jsonb_build_object(
          'project', ${mentionHref({ kind: "project", id: from })}::text
        ) WHERE thread_id = ${these} AND server = ${LOFT} AND NOT arguments ? 'thread' AND NOT arguments ? 'project'
      `;
    }),
  };
});
