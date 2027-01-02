import type { AgentId } from "@loft/domain/AgentId";
import { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import { ModelId, Effort } from "@loft/domain/Model";
import { EngineId, UsageByModel } from "@loft/domain/Engine";
import type { EntityScope } from "@loft/domain/EntityScope";
import type { HandoverChoice } from "@loft/domain/Handover";
import { ProfileId, Setup } from "@loft/domain/Profile";
import { ProjectId } from "@loft/domain/Project";
import type { LevelId } from "@loft/domain/LevelId";
import type { HealthKey } from "@loft/domain/ProviderHealth";
import type { Lasting } from "@loft/domain/Settings";
import { PendingFailover, ThreadId } from "@loft/domain/Thread";
import type { OlderInProject, Thread, ThreadState } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { StoredSpeed } from "./StoredSpeed.ts";
import type { ThreadMeta } from "./shownThread.ts";

export type { ThreadMeta } from "./shownThread.ts";

/** What works in a thread, and how. */
export const ThreadChoice = Schema.Struct({
  model: ModelId,
  engine: Schema.NullOr(EngineId),
  effort: Schema.NullOr(Effort),
  speed: StoredSpeed,
  context: Schema.NullOr(Schema.Int),
  cache: Schema.NullOr(Schema.Int),
  profileId: Schema.NullOr(ProfileId),
  setup: Schema.NullOr(Setup),
});
export type ThreadChoice = typeof ThreadChoice.Type;
/** What it was given, while something else runs it. */
export const KeptInstead = Schema.Struct({ choice: ThreadChoice, why: Schema.String, until: Schema.Finite });
export type KeptInstead = typeof KeptInstead.Type;

/** What a run goes by as it begins. */
export const WorkOfThread = Schema.Struct({
  /** Whether there is something left to do for its agent. */
  isUnfinished: Schema.Boolean,
  /** Whether the thread shows that its agent works, with nothing else that it waits for. */
  isShown: Schema.Boolean,
  /** Whether something else runs it for a while. */
  standsIn: Schema.Boolean,
  model: Schema.optionalKey(ModelId),
  pendingFailover: Schema.optionalKey(PendingFailover),
  /** Whether a turn of its own is done. */
  hasAnswered: Schema.Boolean,
  /** Whether a limit of turns at once may count for it. */
  mayWait: Schema.Boolean,
});
export type WorkOfThread = typeof WorkOfThread.Type;

/** The agent that does the work of a thread, and whether the person has chosen it for that. */
export interface ChosenAgent {
  readonly id: AgentId;
  readonly isByPerson: boolean;
  /** Refs of what it has On there beside what whoever gave it the work has: see `AgentsOver`. */
  readonly takes?: ReadonlyArray<string> | undefined;
}

/** Of one agent, in these projects and those inside, or one thread; each with its subagents. */
export type HeldThreads =
  | { readonly _tag: "All" }
  | { readonly _tag: "Agent"; readonly id: AgentId }
  | { readonly _tag: "Projects"; readonly ids: ReadonlyArray<ProjectId> }
  | { readonly _tag: "Thread"; readonly id: ThreadId };

export interface AddThread extends ThreadChoice {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly startedBy: Thread["startedBy"];
  readonly agent?: ChosenAgent | undefined;
  readonly newId?: string | undefined;
}

export interface AddChild {
  readonly parentId: ThreadId;
  readonly callId: CallId;
  readonly title: string;
  /** As its parent works without it. */
  readonly choice: ThreadChoice | undefined;
  readonly agent?: ChosenAgent | undefined;
}

/** What an agent does as it starts one, and what a policy says of that. */
export const Starting = Schema.Literals(["project.start", "thread.start"]);
export type Starting = typeof Starting.Type;

/** A thread that waits for its turn to begin. */
export const QueuedThread = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  /** Whose agent started it, by which call; nothing once that thread is gone. */
  askedBy: Schema.NullOr(ThreadId),
  callId: CallId,
  by: Starting,
});
export type QueuedThread = typeof QueuedThread.Type;

/** What is set of a thread that is not shown in lists. */
export const ThreadSetup = Schema.Struct({
  /** How its profile has it work. */
  setup: Schema.NullOr(Setup),
  /** The way that a person chose for the next time that it is handed over. */
  handover: Schema.NullOr(Schema.String),
  handoverOptions: Schema.NullOr(Schema.Json),
});
export type ThreadSetup = typeof ThreadSetup.Type;

/** What nobody is shown of a thread. */
export const KeptOfThread = Schema.Struct({
  id: ThreadId,
  ...ThreadSetup.fields,
  lastPosition: Schema.Int,
  /** What models were asked beside the conversation. */
  sideUsed: UsageByModel,
});
export type KeptOfThread = typeof KeptOfThread.Type;

/**
 * What gives an agent work: a word of the `person`, a `message` of somebody else who is told how that ends, one by which the
 * agent of another thread `asked`, something that only `woke` it, a `result` that it waited for, or `goingOn` with what it
 * had. The last two leave it as woken as it was, and so do the two before where it was at work already: a person need not
 * hear how that ends. A message opens a thread that was closed, also where it was asked, and so does a result where the
 * agent was not only woken. One that waits for its turn begins only for the person.
 */
export type Stirring = "person" | "message" | "asked" | "woke" | "result" | "goingOn";

/**
 * The table `threads`. It is here as the history is the lowest that needs it. Lists are in the order in which threads
 * began, and leave out what is broken unless they say otherwise.
 */
export class ThreadStore extends Context.Service<
  ThreadStore,
  {
    /** Every row, with those that are broken. */
    readonly all: Stored<{ readonly shown: ReadonlyArray<Thread>; readonly kept: ReadonlyArray<KeptOfThread> }>;
    readonly list: Stored<ReadonlyArray<Thread>>;
    readonly some: (ids: ReadonlyArray<ThreadId>) => Stored<ReadonlyArray<Thread>>;
    /**
     * Those that people look at: with something in them after `since`, that work, wait or have something new, and the open
     * ones of projects that are pinned, snoozed or as new. A subagent is among them while it works or waits, with all that
     * it works for.
     */
    readonly atHand: (since: number) => Stored<ReadonlyArray<Thread>>;
    /** Each project that has others, but for subagents. */
    readonly older: (since: number) => Stored<ReadonlyArray<OlderInProject>>;
    /** All of it but subagents. */
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<ThreadId>>;
    /**
     * Those that a thread has to do with: what it works for, was forked from or begun by, its forks, all subagents below
     * it, and what these have begun.
     */
    readonly around: (id: ThreadId) => Stored<ReadonlyArray<ThreadId>>;
    readonly get: (id: ThreadId) => Stored<Thread | undefined>;
    /** Single-row metadata on `threads`, without the five subquery-derived fields of `get`. */
    readonly meta: (id: ThreadId) => Stored<ThreadMeta | undefined>;
    /** Subagents. */
    readonly children: (id: ThreadId) => Stored<ReadonlyArray<Thread>>;
    /** The subagent that a call started. */
    readonly childOf: (id: ThreadId, callId: CallId) => Stored<Thread | undefined>;
    /** The first threads of projects that its agent began. None is left out: a call is to begin only one. */
    readonly startedBy: (id: ThreadId) => Stored<ReadonlyArray<Thread>>;
    /**
     * Of those that its agent started, but for `except`, how many are at work, and how many wait for their turn. One is at
     * work for as long as a subagent of it is.
     */
    readonly countStarted: (
      id: ThreadId,
      except?: ThreadId,
    ) => Stored<{ readonly atWork: number; readonly queued: number }>;
    /** All that wait for their turn, the one first that has waited the longest. */
    readonly queued: Stored<ReadonlyArray<QueuedThread>>;
    /** Has one that has work wait for its turn. */
    readonly queue: (id: ThreadId, by: Starting) => Stored<void>;
    /** It does not wait for its turn any more: it is at work, or rests. Answers whether it did. */
    readonly leaveQueue: (id: ThreadId, state: Exclude<ThreadState, "failed">) => Stored<boolean>;
    readonly projectsOf: (ids: ReadonlyArray<string>) => Stored<ReadonlyArray<ProjectId>>;
    readonly titles: (id: ProjectId) => Stored<ReadonlyArray<string>>;
    readonly setup: (id: ThreadId) => Stored<ThreadSetup | undefined>;
    /** Those with work left: a message to take or a run to finish. */
    readonly unfinished: Stored<ReadonlyArray<ThreadId>>;
    readonly workOf: (id: ThreadId) => Stored<WorkOfThread>;
    /** Those with work or calls left that no other server has. `epoch` is another one each time that one took it. */
    readonly leftBehind: (server: string) => Stored<
      ReadonlyArray<{
        readonly id: ThreadId;
        readonly epoch: string;
        readonly newest: string;
        readonly isUnfinished: boolean;
      }>
    >;
    /**
     * How these are: at work; at rest, so that something may wake them; or stopped by a person, with messages that wait for
     * the next one of theirs.
     */
    readonly standing: (
      ids: ReadonlyArray<ThreadId>,
    ) => Stored<ReadonlyArray<{ readonly id: ThreadId; readonly is: "working" | "resting" | "stopped" }>>;
    /** Shows when it is woken next, and how much waits for that. */
    readonly setWakesAt: (id: ThreadId, at: number, count: number) => Stored<void>;
    /** For all others than these nothing waits any more, whatever was said before. */
    readonly forgetWakesAt: (but: ReadonlyArray<ThreadId>) => Stored<void>;
    /** What it says itself of how it works. A fork and a subagent begin without. */
    readonly setSettings: (id: ThreadId, settings: Lasting | null) => Stored<void>;
    /**
     * The one that a person has chosen; a fork and a subagent have it too. `isChosen` is for what the person says by hand.
     * `holdLevel` has to follow where an agent holds the thread.
     */
    readonly setLevel: (id: ThreadId, level: LevelId | null, isChosen?: boolean) => Stored<void>;
    /**
     * What servers go by that know no agents, in place of the thread's own level, which stays what it is. Nothing where no
     * agent holds it to less than that.
     */
    readonly holdLevel: (id: ThreadId, level: LevelId | null) => Stored<void>;
    readonly setAgent: (id: ThreadId, agent: ChosenAgent | null) => Stored<void>;
    /** Threads that agents hold, each after the one that it was begun from, and those that were and have not been let go yet. */
    readonly heldBy: (held: HeldThreads) => Stored<ReadonlyArray<ThreadId>>;
    /**
     * It is at work with what it has, and what waited for it to be at rest comes with that. Open again if it was closed,
     * unless it was only woken.
     */
    readonly stirIfWorking: (id: ThreadId) => Stored<void>;

    /**
     * Gives out the next so many positions of a thread, and answers with the first of them; nothing if the thread is
     * gone. Nobody else writes in the thread from then on until the transaction ends. With 0 it is only that: a wait for
     * one's turn, which answers what position is the next.
     */
    readonly takePositions: (id: ThreadId, count: number) => Stored<number | undefined>;
    /** Whether a person has stopped its agent, and no session of it has heard that yet: `agent/leftStops.ts`. */
    readonly hasLeftStop: (id: ThreadId) => Stored<boolean>;

    readonly add: (thread: AddThread) => Stored<ThreadId>;
    /** Another one beside it that works as it does. Nothing if it is gone. */
    readonly addBeside: (id: ThreadId, title: string, newId?: string) => Stored<ThreadId | undefined>;
    /** A subagent at work, in its parent's project. Nothing if the call has one, or the parent is gone. */
    readonly addChild: (child: AddChild) => Stored<ThreadId | undefined>;

    readonly setTitle: (id: ThreadId, title: string) => Stored<void>;
    readonly setUnread: (id: ThreadId, unread: boolean) => Stored<void>;
    readonly setQuiet: (id: ThreadId, isQuiet: boolean) => Stored<void>;
    /** What runs it, and what that stands for. */
    readonly choiceOf: (
      id: ThreadId,
    ) => Stored<{ readonly choice: ThreadChoice; readonly insteadOf: KeptInstead | null } | undefined>;
    /** Before taking a thread: a reset must see newly published failovers, not only existing rows. */
    readonly lockFailovers: (provider: string) => Stored<void>;
    readonly setPendingFailover: (id: ThreadId, pending: PendingFailover | null) => Stored<void>;
    /** Lets the original model be tried again without changing when the countdown ends. */
    readonly resetFailovers: (key: HealthKey, now: number) => Stored<void>;
    /** Has something else run it for a while. */
    readonly standIn: (id: ThreadId, choice: ThreadChoice, insteadOf: KeptInstead) => Stored<void>;
    /** Another model does not wait for the limit of the one before, and what was chosen for a handover is over. */
    readonly choose: (id: ThreadId, choice: ThreadChoice) => Stored<void>;
    /** Threads outside the new scope keep the last setup they could use. */
    readonly followProfile: (
      id: ProfileId,
      choice: Pick<ThreadChoice, "model" | "engine" | "effort" | "speed"> & { readonly setup: Setup },
      scope: EntityScope,
    ) => Stored<void>;
    readonly setHandover: (id: ThreadId, handover: HandoverChoice | null) => Stored<void>;
    /** Says that something happened in it, to all who look at threads. */
    readonly touch: (id: ThreadId) => Stored<void>;
    /** That a person is done with it, since the first time they said so, or that it stays open until they write there. */
    readonly settle: (id: ThreadId, isSettled: boolean) => Stored<void>;
    /** Opens it, and the thread that started it. */
    readonly openWithParent: (id: ThreadId) => Stored<void>;
    /**
     * That its agent works, or how it ended, which nobody has looked at then. One that was only woken is open again with
     * its end.
     */
    readonly setState: (id: ThreadId, state: ThreadState, result?: Thread["result"]) => Stored<void>;
    /** Its state as another branch has it, which is no news. */
    readonly showState: (id: ThreadId, state: Exclude<ThreadState, "running">) => Stored<void>;
    /** That its agent, which was only woken, ended with nothing to tell: all is as it was before. */
    readonly endQuietly: (id: ThreadId) => Stored<void>;
    /**
     * Has nobody else write in the thread until the transaction ends, as `takePositions` does. Answers with how it
     * is: whether it came to rest already, and its project if its agent was only woken.
     */
    readonly hold: (id: ThreadId) => Stored<{ readonly isAtRest: boolean; readonly woken: ProjectId | undefined }>;
    /** That its agent has work. */
    readonly stir: (id: ThreadId, by: Stirring) => Stored<void>;
    /** Counts what a model was asked beside the conversation. Answers with its project; nothing if it is gone. */
    readonly addSideUse: (id: ThreadId, used: UsageByModel) => Stored<ProjectId | undefined>;

    /** Has it go on by itself at a time, in milliseconds since the epoch. */
    readonly setResume: (id: ThreadId, at: number) => Stored<void>;
    readonly cancelResume: (id: ThreadId) => Stored<void>;
    readonly cancelResumesIn: (ids: ReadonlyArray<ProjectId>) => Stored<void>;
    /** That it did not go on, which nobody expects. */
    readonly failResume: (id: ThreadId) => Stored<void>;
    /** Those that are to go on by then, the earliest first. */
    readonly due: (now: number) => Stored<ReadonlyArray<ThreadId>>;
    /** When it was to go on, if that is by then. Nobody else writes in the thread until the transaction ends. */
    readonly dueSince: (id: ThreadId, now: number) => Stored<number | undefined>;
    /** When the next one is to go on, after a time. */
    readonly nextResume: (time: number) => Stored<number | undefined>;
  }
>()("@loft/server/history/ThreadStore") {}
