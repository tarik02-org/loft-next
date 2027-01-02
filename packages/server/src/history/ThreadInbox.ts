import { ask } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import { InstructionsItem, MessageItem, ReportItem, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MarkColumn } from "./Mark.ts";
import { canWake } from "./throttled.ts";
import type { TokenId } from "@loft/domain/Auth";
import type { Mark } from "./Mark.ts";

export const StoredMessage = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  /** A thread gets one message with it. */
  key: Schema.NullOr(Schema.String),
  /** Without one, it is only a key that no message may come with any more. */
  message: Schema.NullOr(MessageItem),
  isHeld: Schema.Boolean,
  isDelivered: Schema.Boolean,
  /** Of the item that it has become. */
  position: Schema.NullOr(Schema.Int),
  /** Whose word from outside stands behind it. */
  ceiling: MarkColumn,
});
export type StoredMessage = typeof StoredMessage.Type;

export const WaitingMessage = Schema.Struct({
  id: Schema.String,
  /** When it came, in milliseconds since the epoch. */
  at: Schema.Finite,
  message: MessageItem,
  /** Whether it only goes with another one. */
  isHeld: Schema.Boolean,
  /** Whether it begins no turn by itself, but goes with one that is there. */
  isThrottled: Schema.Boolean,
  /** Whether others are told with it: `toldWith`. */
  hasOthers: Schema.Boolean,
  hasInstructions: Schema.Boolean,
  /** Whose word from outside stands behind it. */
  ceiling: MarkColumn,
});
export type WaitingMessage = typeof WaitingMessage.Type;
/** Whether one begins a turn, if none goes on that takes it. */
export const beginsTurn = ({ isHeld, isThrottled }: Pick<WaitingMessage, "isHeld" | "isThrottled">): boolean =>
  !isHeld && !isThrottled;

export const TakenMessage = Schema.Struct({
  instructions: Schema.NullOr(InstructionsItem),
  message: MessageItem,
  /** Whose word from outside stands behind it. */
  ceiling: MarkColumn,
  /** Whether no engine had taken it before. */
  isNew: Schema.Boolean,
  /** Whether others are told with it: `toldWith`. */
  hasOthers: Schema.Boolean,
});
export type TakenMessage = typeof TakenMessage.Type;

/** A message whose answer an agent of another thread waits for. */
export const Question = Schema.Struct({ id: Schema.String, askedBy: ThreadId, isDelivered: Schema.Boolean });
export type Question = typeof Question.Type;

/** What a thread has still to answer: the task it is there for, or a question of another one. */
export const Unanswered = Schema.Struct({
  /** Of the message. */
  id: Schema.String,
  threadId: ThreadId,
  askedBy: ThreadId,
  /** When, in milliseconds since the epoch. Of a task, when the first came that has no answer yet. */
  at: Schema.Finite,
  isTask: Schema.Boolean,
  isDelivered: Schema.Boolean,
  /** Whether a script that still runs gets the answer. */
  isForScript: Schema.Boolean,
});
export type Unanswered = typeof Unanswered.Type;

/** The last message that somebody asked a thread with, and what came of it. */
export const LastAsked = Schema.Struct({
  id: Schema.String,
  /** Whether it is still to be answered. */
  isOpen: Schema.Boolean,
  report: Schema.NullOr(ReportItem),
  ceiling: MarkColumn,
});
export type LastAsked = typeof LastAsked.Type;

/** Names an agent's answer to a message of another one, which that one gets once. */
export const reportKey = (messageId: string): string => `report:${messageId}`;
/** Names an answer of the person that came after the agent had gone on without it. */
export const answeredKey = (requestId: string): string => `answered:${requestId}`;
/** Says that an agent was asked with this message already, whatever became of that. */
export const triedKey = (messageId: string): string => `asked:${messageId}`;
/** Names what a call came to, which the agent that went on without it gets once. */
export const outcomeKey = (callId: string): string => `outcome:${callId}`;

/**
 * The table `thread_inbox`: messages for the agents of threads, in the order in which they are told. Those that were told
 * stay, so that none comes twice.
 */
export class ThreadInbox extends Context.Service<
  ThreadInbox,
  {
    /** Only after the message was taken into history, not while a script holds it. */
    readonly deliveredPosition: (id: ThreadId, messageId: string) => Stored<number | undefined>;
    readonly all: Stored<ReadonlyArray<StoredMessage>>;
    /** What its agent has not been told yet, and the IDs of those that nobody can read. */
    readonly waiting: (
      id: ThreadId,
    ) => Stored<{ readonly fitting: ReadonlyArray<WaitingMessage>; readonly broken: ReadonlyArray<string> }>;
    /**
     * The same with what an engine has and its agent has not taken yet, and with those that are told with another one:
     * `release`.
     */
    readonly untaken: (id: ThreadId) => Stored<ReadonlyArray<WaitingMessage>>;
    /** The IDs of all that wait. */
    readonly idsWaiting: (id: ThreadId) => Stored<ReadonlyArray<string>>;
    /** How many wait whose key begins so. */
    readonly countWaiting: (id: ThreadId, keyStart: string) => Stored<number>;
    /** Of these, by their keys: how many wait and are not held, and how many are held or were taken away. */
    readonly countUnread: (
      id: ThreadId,
      keys: ReadonlyArray<string>,
    ) => Stored<{ readonly coming: number; readonly stopped: number }>;
    readonly has: (id: ThreadId, key: string) => Stored<boolean>;
    /** Nobody is told of those that wait with this access or place in their mark, nor if they come again. */
    readonly takeBack: (id: ThreadId, party: TokenId) => Stored<number>;
    /**
     * Nobody is told of one that is held. Answers what became of it: `taken` if it is so, `had` if its agent has it by now,
     * and nothing if there is none.
     */
    readonly takeOut: (id: ThreadId, messageId: string) => Stored<"taken" | "had" | undefined>;
    /** Gives one other words that its agent has not been told yet. Answers whether it was so. */
    readonly reword: (id: ThreadId, key: string, text: string) => Stored<boolean>;
    /** Nobody is told of one that its agent has not been told yet, nor if it comes again. Answers whether it was so. */
    readonly withdraw: (id: ThreadId, key: string) => Stored<boolean>;
    /** Those that nobody has answered, at most one of each thread. */
    readonly questions: (id: ThreadId) => Stored<ReadonlyArray<Question>>;
    /**
     * Of one thread, its task first; or of all that rest. An answer of the person that came after the task was answered is
     * as a task too: whoever gave that one hears what comes of it.
     */
    readonly unanswered: (id?: ThreadId) => Stored<ReadonlyArray<Unanswered>>;
    /** Nobody waits for an answer to it any more. */
    readonly settle: (messageId: string) => Stored<void>;
    /** Whether it waits for an answer of another thread, or has one that its agent was not given yet, also of a subagent. */
    readonly isAsking: (id: ThreadId) => Stored<boolean>;
    /** How many threads of a project programs outside have begun within the last hour, and projects right inside it. */
    readonly countBegunOutside: (id: ProjectId) => Stored<number>;
    /** The ID of the last message that the agent it works for sent it. */
    readonly lastTask: (id: ThreadId) => Stored<string | undefined>;

    /**
     * Answers whether it was added: nothing becomes of one whose key was there. Whoever waits for an answer of the thread
     * already waits for the one to this message, if it is from them and awaited.
     */
    readonly add: (
      id: ThreadId,
      message: MessageItem,
      key: string | null,
      more: {
        readonly ceiling: Mark | null;
        readonly script?: CallId | undefined;
        readonly isThrottled?: boolean;
      },
    ) => Stored<boolean>;
    /** Those that wait to begin a turn, the first one first. */
    readonly throttled: (id: ThreadId) => Stored<
      ReadonlyArray<{
        readonly id: string;
        readonly ceiling: Mark | null;
        /** Whether somebody outside wrote it, who waits for an answer. */
        readonly isFromOutside: boolean;
      }>
    >;
    /** Has these wait to begin one, that were to go with the next message of a person. */
    readonly part: (messageIds: ReadonlyArray<string>) => Stored<void>;
    /** Lets them begin a turn together, told as one with the first. The time is in milliseconds since the epoch. */
    readonly release: (messageIds: ReadonlyArray<string>, at: number) => Stored<void>;
    /** Gives the engine these notes with the message instead of a turn for each note. */
    readonly attachNotes: (messageId: string, notes: ReadonlyArray<string>) => Stored<void>;
    /** Those that are told with a message, and are no messages of their own to an engine. */
    readonly toldWith: (
      messageId: string,
    ) => Stored<ReadonlyArray<{ readonly id: string; readonly message: MessageItem; readonly ceiling: Mark | null }>>;
    /** One has begun a turn. Nothing if it was let go for that. */
    readonly setWoke: (messageId: string, at: number) => Stored<void>;
    /** When such messages began turns after a time, the last one first, and no more of them than `most`. */
    readonly wokeAt: (id: ThreadId, after: number, most: number) => Stored<ReadonlyArray<number>>;
    /** The same for one that only goes with the next message. */
    readonly addHeld: (id: ThreadId, message: MessageItem, key: string, ceiling: Mark | null) => Stored<void>;
    /** Of a thread, by the agent of another one. `isTasked` if that is the one that it works for. */
    readonly lastAsked: (id: ThreadId, by: ThreadId, isTasked: boolean) => Stored<LastAsked | undefined>;
    /** Has a script of the asker get the answer to a message. */
    readonly answerTo: (messageId: string, script: CallId) => Stored<void>;
    /** The script that gets the answer to a message, if it still runs. */
    readonly scriptFor: (messageId: string, asker: ThreadId) => Stored<CallId | undefined>;
    /** Keeps an answer for a script, of which its agent is not told. Answers whether it was added, as `add` does. */
    readonly keepFor: (
      id: ThreadId,
      report: ReportItem,
      key: string,
      script: CallId,
      ceiling: Mark | null,
    ) => Stored<boolean>;
    /** Its agent is not told of it any more. Answers whose word from outside stands behind it. */
    readonly takeKept: (id: ThreadId, key: string) => Stored<Mark | null>;
    /** Has the agent told of what a script has not taken; with the next message of a person if it `isStopped`. */
    readonly letGoOf: (id: ThreadId, script: CallId, isStopped: boolean) => Stored<void>;
    /** Sends one that it had again, with another key. */
    readonly sendAgain: (messageId: string, key: string) => Stored<void>;
    /** Lets no message with the key through any more. Answers whether none had come. */
    readonly withhold: (id: ThreadId, key: string) => Stored<boolean>;

    /** All that wait go with the next one, and nobody is woken for them. */
    readonly hold: (id: ThreadId) => Stored<void>;
    /** The same for these. Answers with those that were not held before. */
    readonly setAside: (messageIds: ReadonlyArray<string>) => Stored<ReadonlyArray<string>>;
    readonly letGo: (messageIds: ReadonlyArray<string>) => Stored<void>;
    /** What went in context with this message, until the engine takes it or gives it back. */
    readonly setInstructions: (messageId: string, instructions: InstructionsItem | null) => Stored<void>;
    readonly instructionsWith: (messageId: string) => Stored<InstructionsItem | undefined>;
    /** Has these wait behind all others, in this order. */
    readonly putLast: (messageIds: ReadonlyArray<string>) => Stored<void>;

    readonly setDelivered: (messageId: string) => Stored<void>;
    /**
     * Nobody is told of it any more, whether an engine had it or not. What was to be told with it, and was not, goes with
     * the next one.
     */
    readonly discard: (messageId: string) => Stored<void>;
    /** Those that were tried once (`triedKey`), and that no agent has taken, wait again. Answers with all of them. */
    readonly retry: (id: ThreadId) => Stored<ReadonlyArray<string>>;
    /** An engine had it, and has not taken it: it goes with the next one, as those do that are held. */
    readonly giveBack: (id: ThreadId, messageId: string) => Stored<void>;
    /**
     * Says that an engine has a message, and that it becomes the item at this position, unless it is one already. Nothing
     * if the thread has no such message.
     */
    readonly take: (id: ThreadId, messageId: string, position: number) => Stored<TakenMessage | undefined>;
    /** Says which item a message has become. */
    readonly place: (messageId: string, position: number) => Stored<void>;
  }
>()("@loft/server/history/ThreadInbox") {}

export const pending = (inbox: ThreadInbox["Service"], id: ThreadId) =>
  Effect.map(ask(inbox.waiting(id)), ({ fitting }) => fitting);

/** What goes with the next message that an agent is handed goes with this one; nothing if none waits. */
export const nextToGo = (inbox: ThreadInbox["Service"], id: ThreadId) =>
  Effect.map(pending(inbox, id), (all) => all.find(({ message }) => canWake(message))?.id);
