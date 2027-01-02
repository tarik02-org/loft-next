import type { Stored } from "@loft/database/Store";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export const StoredBranch = Schema.Struct({
  id: BranchId,
  /** None once the thread is gone, and others show a part of it. */
  threadId: Schema.NullOr(ThreadId),
  isCurrent: Schema.Boolean,
  parentId: Schema.NullOr(BranchId),
  /** The last position that it shows of its parent. */
  forkedAt: Schema.NullOr(Schema.Int),
});
export type StoredBranch = typeof StoredBranch.Type;

export const OwnBranch = Schema.Struct({
  id: BranchId,
  isCurrent: Schema.Boolean,
  /** Where it left another branch of the thread; nothing for the thread's first. */
  after: Schema.NullOr(Schema.Int),
  /** The branch that said what is there. */
  saidOn: Schema.NullOr(BranchId),
  /** Whether what it left begins with a summary, and not with a message. */
  leftSummary: Schema.Boolean,
  /** Whether nothing was said or summed up in it, so that it ends where it left the other one. */
  isEmpty: Schema.Boolean,
  /** The one that is shown has 1, the one that was shown before it 2, and so on. */
  rank: Schema.Int,
});
export type OwnBranch = typeof OwnBranch.Type;

/** A branch that another one runs through, and the last position it shows there; nothing if it is itself. */
export const Step = Schema.Struct({
  from: BranchId,
  through: BranchId,
  upper: Schema.NullOr(Schema.Int),
});
export type Step = typeof Step.Type;

export const ShownOn = Schema.Struct({ branchId: BranchId, isCurrent: Schema.Boolean, saidOn: BranchId });
export type ShownOn = typeof ShownOn.Type;

/** The table `branches`: `docs/internals/history.md`. */
export class BranchStore extends Context.Service<
  BranchStore,
  {
    readonly all: Stored<ReadonlyArray<StoredBranch>>;
    readonly current: (id: ThreadId) => Stored<BranchId | undefined>;
    /** Adds the one that the thread shows. It shows none before that. */
    readonly add: (
      id: ThreadId,
      from: { readonly branchId: BranchId; readonly at: number } | undefined,
    ) => Stored<void>;
    /** Has the thread show none, until there is another one, and answers which it was. */
    readonly leave: (id: ThreadId) => Stored<BranchId | undefined>;
    /** Has the thread show this one. Answers whether it is one of its branches: if not, nothing changes. */
    readonly show: (id: ThreadId, branchId: BranchId) => Stored<boolean>;
    /** In the order in which they were made. */
    readonly ofThread: (id: ThreadId) => Stored<ReadonlyArray<OwnBranch>>;
    /** What each branch of a thread runs through, from itself up. */
    readonly steps: (id: ThreadId) => Stored<ReadonlyArray<Step>>;
    /** Which branch of the thread shows the item at a position, and which one said it; nothing if there is none. */
    readonly showing: (id: ThreadId, position: number) => Stored<ShownOn | undefined>;
    /**
     * The last position before a message that the thread shows: where its branch begins, if nothing was said there before
     * it. Updated instructions that came with the message are no such thing. Nothing if the thread shows no such message.
     */
    readonly beginningOf: (id: ThreadId, position: number) => Stored<number | undefined>;
    /** Deletes what no thread shows any more, with its items, turns and contents. Within a transaction. */
    readonly collect: Stored<void>;
  }
>()("@loft/server/history/BranchStore") {}
