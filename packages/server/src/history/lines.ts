import { uuid } from "@loft/database/Store";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** What is read: what a branch shows, or the current one of a thread. */
export type Shown = { readonly branchId: BranchId } | { readonly threadId: ThreadId };

/**
 * What recursive queries need to read what branches show. `line` has for each `thread_id` of theirs the `branch_id` of
 * all that it runs through, and `upper`, the last position there, or none; its condition is on `b`. Whoever joins it by
 * themselves asks `isShown` too, or finds what an edit has replaced, and what was said after a fork.
 */
export const makeLines = (sql: SqlClient.SqlClient) => {
  /**
   * The range is there for the planner, as each fork has a position. Without it, PostgreSQL takes a line for a hundred
   * branches where it has one or two, and reads all of `items` in place of an index.
   */
  const line = (branch: Statement.Fragment) => sql`
    line AS (
      SELECT b.thread_id, b.id AS branch_id, b.parent_id, b.forked_at, NULL::bigint AS upper
      FROM branches b WHERE ${branch}
      UNION ALL
      SELECT l.thread_id, b.id, b.parent_id, b.forked_at, least(l.forked_at, l.upper)
      FROM line l JOIN branches b ON b.id = l.parent_id
      WHERE l.forked_at BETWEEN 0 AND 9223372036854775807
    )
  `;
  /** Whether a branch still shows a position that it runs through. What is after it was said once it was left. */
  const isShown = (position: Statement.Fragment, through: Statement.Fragment = sql`l`) =>
    sql`(${through}.upper IS NULL OR ${position} <= ${through}.upper)`;
  return {
    line,
    isShown,
    lineOf: (shown: Shown) =>
      line(
        "branchId" in shown
          ? sql`b.id = ${shown.branchId}`
          : sql`b.thread_id = ${uuid(shown.threadId)} AND b.is_current`,
      ),
    /** What the line shows of a table with `branch_id`, as `o`. */
    visible: (table: Statement.Fragment, position: Statement.Fragment) =>
      sql`line l JOIN ${table} o ON o.branch_id = l.branch_id AND ${isShown(position)}`,
    /**
     * The last row of that which is `wanted`, as a query of its own. It reads each branch from its end and stops there,
     * where `ORDER BY … LIMIT 1` over `visible` reads all of a long thread.
     */
    lastOf: (table: Statement.Fragment, position: Statement.Fragment, wanted: Statement.Fragment) => sql`
      SELECT o.* FROM line l CROSS JOIN LATERAL (
        SELECT * FROM ${table} o WHERE o.branch_id = l.branch_id AND ${isShown(position)} AND ${wanted}
        ORDER BY ${position} DESC LIMIT 1
      ) o ORDER BY ${position} DESC LIMIT 1
    `,
  };
};
