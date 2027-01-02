import type * as Thread from "@loft/domain/Thread";

/** What the agent of a thread is there for. It has tools by that, and is told of them by the same. */
export interface Role {
  /** Whether another agent gave it a part of its own work. */
  readonly isSubagent: boolean;
  /** Whether it can start projects, and threads beside itself. One that was started so is asked for one thing. */
  readonly canStart: boolean;
  /** Whether another agent started its project and is told what comes of it. */
  readonly isAwaited: boolean;
}

/** Whether another agent began it, for work that it says the end of: `status`. */
export const isTasked = ({ parent, startedBy }: Pick<Thread.Thread, "parent" | "startedBy">): boolean =>
  parent !== null || startedBy !== null;

export const roleOf = (thread: Pick<Thread.Thread, "parent" | "startedBy">): Role => ({
  isSubagent: thread.parent !== null,
  canStart: !isTasked(thread),
  isAwaited: thread.startedBy?.isAwaited === true,
});
