import type { TokenId } from "@loft/domain/Auth";
import type { CallId } from "@loft/domain/CallId";
import type { BranchId } from "@loft/domain/Thread";
import type { Effort, ModelId } from "@loft/domain/Model";
import type { EngineId } from "@loft/domain/Engine";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Attachment from "@loft/domain/Attachment";
import type { Along } from "@loft/domain/Citation";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { HealthKey, ProviderIssue } from "@loft/domain/ProviderHealth";
import type { Chosen, Setup } from "@loft/domain/Profile";
import type * as Thread from "@loft/domain/Thread";
import type { ToolFacts } from "@loft/domain/ToolFacts";
import type { Forwarded, Known } from "@loft/domain/Who";
import type { ProjectId } from "@loft/domain/Project";
import type { Reported as ReportMessage } from "@loft/plugin/server/Work";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { SeenFolder } from "../folders/Folders.ts";
import type { Mark, Party } from "../history/Mark.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import type { SpokenState } from "../history/SpokenStore.ts";
import type { ChosenAgent, HeldThreads, QueuedThread, ThreadMeta } from "../history/ThreadStore.ts";
import type { Reservation } from "../providers/ProviderHealth.ts";
import type { BegunWork } from "./begunWork.ts";
import type { HandedOn } from "./Forwards.ts";

export interface Waiting {
  readonly _tag: "Waiting";
  readonly pending: Thread.PendingFailover;
  readonly issue: ProviderIssue | undefined;
}

export interface NextAttempt {
  readonly _tag: "Next";
  readonly model: ModelId;
  readonly trace: ReadonlyArray<string>;
  /** How often it has waited for this model since that last answered. */
  readonly waits: number;
}

/** What somebody wrote, now or before. */
interface Written {
  readonly text: string;
  readonly attachmentIds?: ReadonlyArray<Attachment.AttachmentId>;
}
interface HandingOn {
  /** What was said elsewhere and goes along. */
  readonly handed?: HandedOn | undefined;
}
/** What came of work that somebody asked for, with what it hands on. */
export type Reported = Omit<Thread.ReportItem, "_tag" | keyof Along> & HandingOn;
/** A person's message, with what it hands on. */
export type SentMessage = Omit<Thread.SendMessage, "folders"> & {
  readonly folders?: ReadonlyArray<MeantFolder>;
} & HandingOn & {
    readonly key?: string;
    /** Set where a program sent it, with a token that may do all that a person can. */
    readonly through?: Party | undefined;
    /** Set where the person wrote it somewhere else than in the app. */
    readonly via?: Thread.Via | undefined;
    readonly before?: Before | undefined;
    readonly forwarded?: Forwarded | undefined;
    readonly place?: Thread.MessagePlace | undefined;
  };
/** What others had written above it, in a service outside. */
type Before = NonNullable<Thread.UserItem["before"]>;
/** What an automation sends, for a request if it was for one. */
interface AutomationMessage extends Written {
  readonly request?: Thread.OutsideRequest;
  /** Whether a person had written it. */
  readonly isPersons?: true;
  /** Who wrote it in a service outside, if it is no automation's at all. */
  readonly writer?: Known;
  readonly sentAs?: string;
  readonly before?: Before;
  readonly forwarded?: Forwarded;
  readonly via?: Thread.Via;
  readonly note?: string;
  /** The place that it is from. A thread answers messages of one place at a time. */
  readonly place?: Thread.MessagePlace;
  /** Whose word from outside stands behind the automation. */
  readonly ceiling: Mark | null;
}
/** What a program outside wrote. It has nothing but its text, as all else would be a person's to give. */
interface OutsideMessage extends Pick<Thread.UserItem, "wake"> {
  readonly text: string;
  /** That it came by. */
  readonly access: Party;
}
/** A folder that a message is about, with what was seen of it; nothing where its environment did not say. */
export interface MeantFolder extends Thread.MessageFolder {
  readonly seen?: SeenFolder;
}
export type NewMessage = (
  | (Omit<SentMessage, "attachmentIds"> & Written & { readonly source: "user" })
  | (Written &
      HandingOn & {
        readonly source: "agent";
        readonly wake?: false;
        readonly by?: Thread.Teller;
        /** The call that writes it: whose word stands behind that stands behind the message too. */
        readonly sender: MarkedPlace;
      })
  | (AutomationMessage & { readonly source: "automation" })
  | (OutsideMessage & { readonly source: "outside" })
  | (ReportMessage & { readonly source: "report" })
  | { readonly source: "subagent"; readonly report: Reported }
  | { readonly source: "call"; readonly outcome: Omit<Thread.OutcomeItem, "_tag"> }
  | {
      readonly source: "event";
      readonly happenings: ReadonlyArray<Thread.Happening>;
      readonly ceiling: Mark | null;
    }
  | { readonly source: "restart"; readonly restart: Omit<Thread.RestartItem, "_tag"> }
  /** The person has answered what its agent had gone on without: in words of Loft, and in a line for people. */
  | { readonly source: "answer"; readonly text: string; readonly note: string; readonly ceiling: Mark | null }
  /** Loft itself has something to say of the agent's work. */
  | { readonly source: "loft"; readonly text: string; readonly note: string }
) & {
  /** Of messages with the same one, a thread gets the first. */
  readonly key?: string;
  /** The script that sends it for its agent, and gets the answer in its place for as long as it runs. */
  readonly script?: CallId | undefined;
  /** It is what its thread is there for, and so begins it, whoever it is from. */
  readonly begins?: true;
  /** Its agent is only woken by it: nobody hears of the thread before that has something to tell. */
  readonly isQuiet?: boolean | undefined;
};

/** What an agent asks for as it starts another one. What it leaves out is as settings say. */
export interface AskedWork {
  readonly model?: Chosen;
  /** Only with a model by its ID. */
  readonly engine?: EngineId;
  readonly effort?: Effort;
  readonly level?: LevelId;
  readonly agent?: Omit<ChosenAgent, "isByPerson">;
}

export interface CreateChild extends HandingOn {
  readonly parentId: Thread.ThreadId;
  /** The call that starts it: the same call gets the same thread. */
  readonly callId: CallId;
  readonly title: string;
  readonly task: string;
  /** Without a model, what the settings say for subagents, or the parent's. */
  readonly work?: AskedWork | undefined;
  /** Whether it begins with what the parent shows before the call. */
  readonly knowsConversation?: boolean;
  readonly script?: NewMessage["script"];
}

/** What the agent of a thread writes to that of another one, or a program outside. */
export interface Told extends HandingOn {
  readonly wake?: boolean;
  readonly by: (Omit<Thread.Teller, "title"> & { readonly callId: CallId }) | Pick<OutsideMessage, "access">;
  readonly text: string;
  /** Of messages with the same one, the thread gets the first. */
  readonly key?: string;
  readonly script?: NewMessage["script"];
}

export type Prepare = (id: ProjectId) => Effect.Effect<void, Rejected>;

type Choice<Message, Place = Thread.StartThread["place"]> = Omit<Thread.StartThread, "message" | "place"> & {
  readonly place: Place;
  readonly message: Message;
};

type InProject = { readonly projectId: ProjectId };
type Inside = {
  readonly parentId: ProjectId;
  readonly name: string;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
};
type Named = { readonly title?: string | undefined; readonly newId?: string | undefined };
type FromAgent = Pick<CreateChild, "title" | "task" | "handed" | "work" | "script"> & {
  readonly by: NonNullable<Thread.Thread["startedBy"]>;
};

type UserStart = Choice<SentMessage> & Named & { readonly prepare?: Prepare };
type AutomaticStart = Choice<AutomationMessage> & { readonly title: string; readonly isQuiet?: boolean | undefined };
type ProjectStart = FromAgent & Pick<Inside, "environmentIds"> & { readonly prepare: Prepare };

export type Start =
  | [origin: "user", input: UserStart]
  | [origin: "automation", input: AutomaticStart]
  | [origin: "project", input: ProjectStart]
  | [origin: "beside", input: FromAgent & InProject];

/** Outside programs and reports count against the same hourly limit. */
export type LimitedStart =
  | [origin: "outside", input: Choice<OutsideMessage, InProject | Inside> & Named & { readonly most: number }]
  | [origin: "report", input: Choice<ReportMessage, InProject> & { readonly title: string; readonly most: number }];

export type Started = Effect.Effect<Thread.Thread, NotFound | Rejected>;
export type LimitedResult = Effect.Effect<Thread.Thread | "tooOften", NotFound | Rejected>;

export class Threads extends Context.Service<
  Threads,
  {
    /** Writes down for servers that know no agents how far these go. It has to follow all that decides of their levels. */
    readonly holdLevels: (held: HeldThreads) => Effect.Effect<void>;
    /** Gives the message with this key other words, or without any takes it away, if its agent has not had it. Answers whether it was so. */
    readonly change: (id: Thread.ThreadId, key: string, text: string | undefined) => Effect.Effect<boolean>;
    readonly get: (id: Thread.ThreadId) => Effect.Effect<Thread.Thread, NotFound>;
    /** Single-row metadata on `threads`, without the five subquery-derived fields of `get`. */
    readonly meta: (id: Thread.ThreadId) => Effect.Effect<ThreadMeta, NotFound>;
    /**
     * The thread, then all that its work was begun from, the nearest first: the one that a subagent works for, or whose
     * agent has started it, up to the one that a person began.
     */
    readonly workFrom: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<ThreadMeta>, NotFound>;
    /** Creates a thread with its first message, and a project for it unless it goes beside other threads. */
    readonly start: {
      (...args: Start): Started;
      (...args: LimitedStart): LimitedResult;
    };
    /** Only the last run continues the turn. A blocked model hasn't taken the message yet. */
    readonly fallBack: (
      id: Thread.ThreadId,
      status: () => "working" | "stopped" | "ready",
      attempt: {
        readonly model: ModelId;
        readonly reservation: Reservation;
        readonly retried: boolean;
        readonly trace: ReadonlyArray<string>;
        readonly waits: number;
      },
    ) => Effect.Effect<"gone" | "end" | "retry" | Waiting | NextAttempt, NotFound>;
    readonly resumeFailover: (id: Thread.ThreadId) => Effect.Effect<Waiting | undefined, NotFound>;
    readonly decideFailover: (
      id: Thread.ThreadId,
      pendingId: string,
      decision: "switch" | "wait" | "stop",
    ) => Effect.Effect<void, NotFound | Rejected>;
    readonly finishFailover: (
      id: Thread.ThreadId,
      pendingId: string,
    ) => Effect.Effect<"gone" | "pending" | "failed" | "stopped" | NextAttempt, NotFound>;
    readonly cancelFailover: (id: Thread.ThreadId) => Effect.Effect<boolean>;
    readonly resetHealth: (key: HealthKey) => Effect.Effect<void>;
    /** Has what the thread was given run it again, if it is time for that and no turn goes on. */
    readonly goBack: (id: Thread.ThreadId) => Effect.Effect<void, NotFound>;
    /** Calls it something better, unless it is called something else than it was by then. */
    readonly retitle: (
      id: Thread.ThreadId,
      title: { readonly was: string; readonly is: string },
    ) => Effect.Effect<void, NotFound>;
    readonly update: (
      id: Thread.ThreadId,
      change: Thread.UpdateThread,
      /** Said only where it is the person who has signed in: a level that they choose counts for more. */
      by?: "person",
    ) => Effect.Effect<Thread.Thread, NotFound | Rejected>;
    /** What would stand behind a message that a call writes there now. */
    readonly markSent: (sender: MarkedPlace, to: Thread.ThreadId) => Effect.Effect<Mark | null>;
    /**
     * Another thread beside this one, which shows the same up to a position, with the results of the calls that are open
     * there. Without a position it is all that is done. Each goes on by itself from there.
     */
    readonly fork: (
      id: Thread.ThreadId,
      position?: number,
      newId?: string,
    ) => Effect.Effect<Thread.Thread, NotFound | Rejected>;
    /**
     * Sends a message in the place of one that the person wrote. What came of that stays in a branch that is not shown. Refused with `InUse` while the agent works. Answers with the subagents that are to be stopped,
     * as they work on what is not shown any more.
     */
    readonly edit: (
      id: Thread.ThreadId,
      edited: Omit<Thread.EditMessage, "message"> & { readonly message: SentMessage },
      key?: string,
    ) => Effect.Effect<ReadonlyArray<Thread.ThreadId>, NotFound | Rejected>;
    /** Shows another branch, as `edit` does. Nothing is sent. */
    readonly choose: (
      id: Thread.ThreadId,
      branchId: BranchId,
    ) => Effect.Effect<ReadonlyArray<Thread.ThreadId>, NotFound | Rejected>;
    /**
     * Goes on in another branch, which ends before the summaries that were made since somebody said something: so the
     * next message goes to a session that knows the whole. The one that is left stays, and can be shown again. Nothing
     * if there is no such summary. Refused with `InUse` while the agent works.
     */
    readonly goOnFromWhole: (id: Thread.ThreadId) => Effect.Effect<void, NotFound | Rejected>;
    readonly versions: (id: Thread.ThreadId) => Effect.Effect<Thread.ThreadVersions, NotFound>;
    /** Starts a subagent's thread with its task, in the parent's project. */
    readonly createChild: (input: CreateChild) => Effect.Effect<Thread.Thread, NotFound | Rejected>;
    /** The work its agent began, with what became of it, also if that was deleted. Nothing of what is in another zone by now. */
    readonly begunWork: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<BegunWork>>;
    /** How many of these are at work, how many wait for their turn, and how many may be at work at once. */
    readonly placesOf: (
      id: Thread.ThreadId,
    ) => Effect.Effect<{ readonly atWork: number; readonly queued: number; readonly most: number }, NotFound>;
    /** Threads that wait for their turn to begin, the one first that has waited the longest. */
    readonly queued: Effect.Effect<ReadonlyArray<QueuedThread>>;
    /**
     * Has one of them begin, if fewer than may be are at work that `asker` started. Answers whether it does: its agent has
     * to be woken then. Of two servers that ask at once, one is told so. Refused if its model may not be used any more.
     */
    readonly beginQueued: (id: Thread.ThreadId, asker: Thread.ThreadId) => Effect.Effect<boolean, NotFound | Rejected>;
    /**
     * Has one of them not begin by itself any more. With `why` it has failed, and says that. Its messages stay, for a
     * person who has it go on. Answers whether it waited for its turn.
     */
    readonly dropQueued: (thread: ThreadMeta, why?: string) => Effect.Effect<boolean>;
    readonly setState: (id: Thread.ThreadId, state: Thread.ThreadState) => Effect.Effect<void>;
    /**
     * Says how its agent ended, unless a message waits for it, or it is at work again by then: it may have taken one that
     * came just now, which waits no more. Answers whether it said so.
     */
    readonly rest: (
      id: Thread.ThreadId,
      state: Exclude<Thread.ThreadState, "running">,
      isAtWork?: () => boolean,
      result?: Thread.Thread["result"],
    ) => Effect.Effect<boolean>;
    /**
     * Answers whether it was new. If it was, the thread is open and running from then on: its agent has to be woken. A person's message opens the project again, and attaches environments it mentions.
     * One about events or from an automation only opens it again.
     */
    readonly enqueue: (id: Thread.ThreadId, message: NewMessage) => Effect.Effect<boolean, NotFound | Rejected>;
    /**
     * Sends what another thread's agent writes, or a program outside. It is told with the turn that goes on, or begins one
     * as soon as the thread may be woken again. An earlier message of the same thread that still waits for its answer
     * gets it with this one. Returns whether to signal the runner, also for a note if the thread is working.
     */
    readonly tell: (id: Thread.ThreadId, told: Told) => Effect.Effect<boolean, NotFound | Rejected>;
    /**
     * Hands who asked with a message what came of it, once: its agent, or the script that asked for it, which `isForScript`
     * says. Nothing if who asked is gone.
     */
    readonly report: (
      asker: Thread.ThreadId,
      messageId: string,
      report: Reported,
    ) => Effect.Effect<{ readonly isNew: boolean; readonly isForScript: boolean } | undefined>;
    /**
     * What another thread answered to the last thing that the asker's agent, or a script of it, wrote there. The script has
     * it then, and the agent is not told of it. While there is no answer yet, the script is who gets it. Nothing if nobody
     * is to answer; restricted if its answer cannot join the turn. Only take consumes a report.
     */
    readonly answerFor: (
      script: CallId,
      asker: Thread.ThreadId,
      thread: Pick<Thread.Thread, "id" | "parent" | "startedBy" | "state">,
      mode: "look" | "take",
    ) => Effect.Effect<Thread.ReportItem | "open" | "restricted" | undefined>;
    /**
     * Has the agent told of what a script hands out that it went on without, `call` being what it knows that by. Each is
     * told once, by its number.
     */
    readonly handOut: (
      id: Thread.ThreadId,
      script: { readonly callId: CallId; readonly call: string },
      emitted: ReadonlyArray<{ readonly n: number; readonly text: string }>,
    ) => Effect.Effect<void>;
    /** What of that the agent was not told yet, for who tells it now. */
    readonly untoldOf: (id: Thread.ThreadId, callId: CallId) => Effect.Effect<ReadonlyArray<string>>;
    /** Has the agent hear with the next message of a person what a call came to as it was stopped. */
    readonly outcomeLater: (
      id: Thread.ThreadId,
      call: Pick<Thread.ToolResultItem, "callId" | "name">,
      output: { readonly text: string } & ToolFacts,
    ) => Effect.Effect<void>;
    /** Tells the agent of it with the next message of a person, and not before. */
    readonly tellLater: (
      id: Thread.ThreadId,
      script: { readonly callId: CallId },
      texts: ReadonlyArray<string>,
    ) => Effect.Effect<void>;
    /** What people wrote that its agent has not taken yet, and what one that has not begun is to do. */
    readonly waiting: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<Thread.WaitingMessage>>;
    /**
     * Says what became of the recording of a message. Its agent gets that once all before it are written down. Answers
     * whether the agent has something new then, and is to be woken. `model` is the one that was chosen for this try alone.
     */
    readonly wrote: (
      id: Thread.ThreadId,
      messageId: string,
      end: Exclude<SpokenState, { _tag: "Writing" }>,
      model?: ModelId,
    ) => Effect.Effect<boolean, NotFound>;
    /** Has one whose recording failed wait for its words again. */
    readonly writeAgain: (id: Thread.ThreadId, messageId: string, model?: ModelId) => Effect.Effect<void, NotFound>;
    /** The person stops the agent: what is being written down goes with their next message, and wakes nobody. */
    readonly holdSpoken: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** The same as `wrote` for what is written down and was not handed over yet. */
    readonly handOverSpoken: (id: Thread.ThreadId) => Effect.Effect<boolean>;
    /**
     * Takes one of these away that only goes with the next message, or that is not written down, unless its agent has it
     * by now.
     */
    readonly takeOut: (id: Thread.ThreadId, messageId: string) => Effect.Effect<void, NotFound | Rejected>;
    /** Takes the limit of somebody outside off the turn that goes on, or puts it back. For the person alone. */
    readonly lift: (id: Thread.ThreadId, asker: TokenId, isLifted: boolean) => Effect.Effect<void, NotFound | Rejected>;
    /** Whose word from outside stands behind the turn that goes on, or that begins now: `MarkStore.next`. */
    readonly markOfTurn: (id: Thread.ThreadId) => Effect.Effect<Mark | null>;
    /**
     * Lets go of the messages that wait, or without any asks the agent to go on with what it did last. One that waits for
     * its turn begins, however many are at work.
     */
    readonly goOn: (
      id: Thread.ThreadId,
      newId?: string,
      parent?: { readonly threadId: Thread.ThreadId; readonly script: CallId | undefined },
    ) => Effect.Effect<void, NotFound | Rejected>;
    /** How the thread's profile has it work; `null` with a plain model. */
    readonly setup: (id: Thread.ThreadId) => Effect.Effect<Setup | null>;
  }
>()("@loft/server/threads/Threads") {}
