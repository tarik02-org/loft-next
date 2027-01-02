import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Agents that a person has set up, and which one does the work of a thread.
 *
 * - `agents.removed_at`: nobody can choose it any more, and its threads go on by what it says.
 * - `threads.agent_by_person`: a person has chosen it, and not the agent that began the thread.
 * - `threads.agent_name`: what it was called as it was given the work. A subagent goes on by that name.
 * - `threads.agent_takes`: what the agent has On there, though whoever gave it the work has it only on demand.
 * - `threads.held_level`: what `level` has where an agent holds the thread to less than its own, which is in `own_level`
 *   then. A server that knows no agents goes by `level` alone, so it goes no further either. Where the two are not the
 *   same, such a server has written `level` since, and that is the thread's own.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE agents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      all_zones boolean NOT NULL DEFAULT false,
      name text NOT NULL,
      description text,
      uses text[] NOT NULL,
      settings jsonb NOT NULL DEFAULT '{}',
      removed_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX agents_name ON agents (lower(name))`;
  yield* sql`CREATE INDEX agents_project ON agents (project_id)`;
  yield* sql`
    CREATE TABLE agent_zones (
      agent_id uuid REFERENCES agents ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (agent_id, zone_id)
    )
  `;
  yield* sql`
    ALTER TABLE threads
      ADD COLUMN agent_id uuid REFERENCES agents,
      ADD COLUMN agent_by_person boolean NOT NULL DEFAULT false,
      ADD COLUMN agent_name text,
      ADD COLUMN agent_takes text[] NOT NULL DEFAULT '{}',
      ADD COLUMN own_level text,
      ADD COLUMN held_level text
  `;
  yield* sql`CREATE INDEX threads_agent ON threads (agent_id) WHERE agent_id IS NOT NULL`;
});
