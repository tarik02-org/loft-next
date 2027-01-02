import { AgentOfThread } from "./Agent.ts";
import { AgentId } from "./AgentId.ts";
import { EquipmentWord } from "./Equipment.ts";
import { CallId } from "./CallId.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Attachment, AttachmentId } from "./Attachment.ts";
import { Capture, NewCapture } from "./Capture.ts";
import { ComputerTicket } from "./Computer.ts";
import { Along, Citation } from "./Citation.ts";
import { CredentialCard } from "./CredentialCard.ts";
import { LineComment, NewLineComment } from "./LineComment.ts";
import { MessageCredential, SentCredential } from "./MessageCredential.ts";
import { EngineId, UsageByModel } from "./Engine.ts";
import { HandoverChoice, HandoverReason } from "./Handover.ts";
import { Effort, Speed, ModelId } from "./Model.ts";
import { PluginId, PluginItemKind } from "./Plugin.ts";
import { Context, Lifetime } from "./ModelSettings.ts";
import { Chosen, ProfileId } from "./Profile.ts";
import { Beginning, ProjectId, FolderAt } from "./Project.ts";
import { LevelId } from "./LevelId.ts";
import { Lasting, ThreadSettings } from "./Settings.ts";
import { SettingsPlace } from "./SettingsPlace.ts";
import { TokenId } from "./Auth.ts";
import { ToolFacts } from "./ToolFacts.ts";
import { TurnSlot } from "./TurnSlot.ts";
import { Forwarded, Known } from "./Who.ts";

export const ThreadId = Schema.String.pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;

/** A line of a thread, which has several where messages were edited or it was forked: `docs/internals/history.md`. */
export const BranchId = Schema.String.pipe(Schema.brand("BranchId"));
export type BranchId = typeof BranchId.Type;

export const ThreadState = Schema.Literals(["idle", "running", "failed"]);
/** How a call ended. */
const EndedState = Schema.Literals(["done", "failed", "stopped"]);
export type ThreadState = typeof ThreadState.Type;

/** What a thread was given, while something else runs it, as that cannot. */
export const InsteadOf = Schema.Struct({
  model: ModelId,
  engine: Schema.NullOr(EngineId),
  /** Its name, if that was a profile. */
  profile: Schema.optionalKey(Schema.String),
  /** What the provider said. */
  why: Schema.String,
  /** From when on the next turn is tried with it again, in milliseconds since the epoch. */
  until: Schema.Finite,
});
export type InsteadOf = typeof InsteadOf.Type;

export const FailureKind = Schema.Literals([
  "transient",
  "rate_limit",
  "overloaded",
  "quota",
  "auth",
  "prompt",
  "context_length",
  "cancelled",
  "tool",
]);
export type FailureKind = typeof FailureKind.Type;

export const PendingFailover = Schema.Struct({
  id: Schema.String,
  model: ModelId,
  /** What takes over, or the model itself where there is no backup: older versions need one. See `hasBackup`. */
  target: ModelId,
  profileId: Schema.NullOr(ProfileId),
  /** The name of the target model or profile. */
  name: Schema.String,
  reason: FailureKind,
  /** When to try the original model again, or null until somebody resets the provider. */
  until: Schema.NullOr(Schema.Finite),
  /** When the countdown ends, in milliseconds since the epoch. */
  deadline: Schema.Finite,
  phase: Schema.Literals(["countdown", "waiting", "switch", "stop"]),
  trace: Schema.Array(Schema.String),
  blocked: Schema.Boolean,
  /** How often it has waited in a row without an answer, with this time. */
  waits: Schema.optionalKey(Schema.Int),
});
export type PendingFailover = typeof PendingFailover.Type;

export const hasBackup = ({ model, target }: Pick<PendingFailover, "model" | "target">): boolean => target !== model;

export const failoverAt = ({ phase, deadline, until, model }: PendingFailover, current: ModelId) => {
  if (model !== current) {
    return 0;
  }
  return phase === "countdown" ? deadline : phase === "waiting" ? until : 0;
};

/** What it waits for where its model cannot answer now. It is `running` for as long, and asks for nothing. */
export const modelWaitOf = ({ pendingFailover }: Pick<Thread, "pendingFailover">): PendingFailover | undefined =>
  pendingFailover?.phase === "waiting" ? pendingFailover : undefined;

/** Whether its agent does something now, and does not only wait for its provider or for its turn there. */
export const isAtWork = (thread: Pick<Thread, "state" | "pendingFailover" | "slot">): boolean =>
  thread.state === "running" && modelWaitOf(thread) === undefined && thread.slot?.state !== "waits";

/** A conversation with an agent. It needs nothing else: a project and environments can be added later, or never. */
export const Thread = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  model: ModelId,
  /** What runs its agent; none if nothing offered the model when it was chosen. */
  engine: Schema.NullOr(EngineId),
  /** How many messages wait to go with the next one, as a person stopped the agent before it had them. */
  held: Schema.optionalKey(Schema.Int),
  /** The model's default without one. */
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  /** How much of the model's window is used, if a person has chosen that for it: see `contextFor`. */
  context: Schema.optionalKey(Context),
  /** For how long the provider is to keep the conversation, if a person has chosen that for it. */
  cache: Schema.optionalKey(Lifetime),
  /** What it got its model from, if that was a profile. One without an ID was deleted since, and the thread goes on with what it had. */
  profile: Schema.optionalKey(Schema.Struct({ id: Schema.NullOr(ProfileId), name: Schema.String })),
  /** Who does its work, where the person or the agent that began it has chosen one. */
  agent: Schema.optionalKey(AgentOfThread),
  insteadOf: Schema.optionalKey(InsteadOf),
  pendingFailover: Schema.optionalKey(PendingFailover),
  /** Of its turn, where a limit of its provider or of subagents counts. */
  slot: Schema.optionalKey(TurnSlot),
  state: ThreadState,
  result: Schema.optionalKey(Schema.Literals(["done", "blocked", "stopped"])),
  /**
   * The calls that its agent went on without and that still run, with their tools: each wakes it once it has ended. Left
   * out if there are none.
   */
  leftCalls: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        callId: CallId,
        tool: Schema.String,
        /** It waits for what the person types. */
        needsPerson: Schema.optionalKey(Schema.Literal(true)),
      }),
    ),
  ),
  /**
   * Those of them that have ended, and what they came to, until the agent has heard of it: its turns say nothing of that
   * before. Left out if there are none.
   */
  endedCalls: Schema.optionalKey(Schema.Array(Schema.Struct({ callId: CallId, state: EndedState }))),
  /** Its agent ended a run that nobody has looked at. */
  unread: Schema.Boolean,
  /** When it goes on by itself, as a person asked for that at a limit, in milliseconds since the epoch. */
  resumesAt: Schema.optionalKey(Schema.Finite),
  /**
   * When its agent is woken for what waits for it, in milliseconds since the epoch. Set while that is later, as events and
   * other agents woke it often.
   */
  wakesAt: Schema.optionalKey(Schema.Finite),
  /** How much waits for that: events and messages. */
  wakesCount: Schema.optionalKey(Schema.Int),
  /**
   * Since when it waits for its turn to begin, in milliseconds since the epoch, as the agent that started it has as many
   * at work as it may. It is `idle` for as long.
   */
  queuedAt: Schema.optionalKey(Schema.Finite),
  /** Set where nobody is to be told of it outside of the app. */
  isQuiet: Schema.optionalKey(Schema.Literal(true)),
  /** What is said for it alone of what it works with, beside what its project has. Left out where nothing is. */
  equipment: Schema.optionalKey(Schema.Array(EquipmentWord)),
  /** What it says itself of how it works. That may be over: see `layerOfThread`. */
  settings: Schema.optionalKey(Lasting),
  /** The level that it has of its own; without one, settings say it. */
  level: Schema.optionalKey(LevelId),
  /**
   * When the person chose that by hand, in milliseconds since the epoch. Left out where an agent, a program or an
   * automation gave it.
   */
  levelChosenAt: Schema.optionalKey(Schema.Finite),
  /** The thread whose agent started this one, and the call that did. */
  parent: Schema.NullOr(Schema.Struct({ threadId: ThreadId, callId: CallId })),
  /** The thread it was forked from, while that is there, and the last position it shows of it. */
  forkedFrom: Schema.NullOr(Schema.Struct({ threadId: ThreadId, position: Schema.Int })),
  /** The thread whose agent began the project that this one is the first of, and the call that did. */
  startedBy: Schema.NullOr(
    Schema.Struct({
      threadId: ThreadId,
      callId: CallId,
      /** Whether that agent is told what comes of it. */
      isAwaited: Schema.Boolean,
    }),
  ),
  /**
   * When a person settled it, in milliseconds since the epoch; none while it is open. Settling stops background commands,
   * not the agent. A new message opens it again. That one settles by itself is worked out: `settlingOfThreads`.
   */
  closedAt: Schema.NullOr(Schema.Finite),
  /** When a person last reopened it or wrote there. What its work had come to before does not settle it. */
  reopenedAt: Schema.optionalKey(Schema.Finite),
  /** Set where the person has said that it stays open, until they write there. */
  isKeptOpen: Schema.optionalKey(Schema.Literal(true)),
  /** When it began, in milliseconds since the epoch: lists are in that order. */
  createdAt: Schema.Finite,
  /** When something last happened in it, in milliseconds since the epoch. */
  updatedAt: Schema.Finite,
});
export type Thread = typeof Thread.Type;

export const activeSettings = ({ settings }: Pick<Thread, "settings">, now: number): Lasting | undefined =>
  settings !== undefined && settings.until > now ? settings : undefined;

/** So long a thread is at hand after something has happened in it, in milliseconds. */
export const AT_HAND = 30 * 86_400_000;

/** A project with threads that are not at hand, as nothing has happened in them for long. */
export const OlderInProject = Schema.Struct({
  projectId: ProjectId,
  /** Of all that it has but subagents. */
  count: Schema.Int,
  /** When something last happened in one of these, in milliseconds since the epoch. */
  lastAt: Schema.Finite,
  /** The first that a person has not settled; none where they have settled all. */
  leadsTo: Schema.NullOr(ThreadId),
});
export type OlderInProject = typeof OlderInProject.Type;

/** What a person said in place of writing it, or beside that. */
export const MessageRecording = Schema.Struct({
  attachmentId: AttachmentId,
  /** How long it is. */
  seconds: Schema.Finite,
});
export type MessageRecording = typeof MessageRecording.Type;

export const SendMessage = Schema.Struct({
  text: Schema.String,
  attachmentIds: Schema.Array(AttachmentId),
  /** Their files are not among `attachmentIds`. */
  captures: Schema.optionalKey(Schema.Array(NewCapture)),
  lineComments: Schema.optionalKey(Schema.Array(NewLineComment)),
  /** Folders of environments that it is about. Its project works in them from then on. */
  folders: Schema.optionalKey(Schema.Array(FolderAt)),
  /** What its agent may use from then on without asking. */
  credentials: Schema.optionalKey(Schema.Array(SentCredential)),
  /** Has the conversation summed up before its agent gets the message. */
  sumUpFirst: Schema.optionalKey(Schema.Literal(true)),
  /** Its file is not among `attachmentIds`. The agent gets the message once its words are written down. */
  recording: Schema.optionalKey(MessageRecording),
}).check(
  Schema.makeFilter(
    ({ text, attachmentIds, captures = [], lineComments = [], folders = [], credentials = [], recording }) =>
      text.trim() !== "" ||
      recording !== undefined ||
      attachmentIds.length > 0 ||
      captures.length > 0 ||
      lineComments.length > 0 ||
      folders.length > 0 ||
      credentials.length > 0 ||
      "Say something",
  ),
);
export type SendMessage = typeof SendMessage.Type;

/** A message in the place of one that was sent before. */
export const EditMessage = Schema.Struct({
  /** Where that one is. */
  position: Schema.Int,
  message: SendMessage,
});
export type EditMessage = typeof EditMessage.Type;

/** A message that was edited. */
export const Versions = Schema.Struct({
  /** The message is the first one after this position; there is none if the agent was stopped before it took it. */
  after: Schema.Int,
  /** Which one is shown, counted from 0. */
  shown: Schema.Int,
  /** For each version, the oldest first, the branch that shows it as it was left. */
  branchIds: Schema.Array(BranchId),
  /** Set where the first one goes on from a summary, and the others from all that this stands for. */
  isOfSummary: Schema.optionalKey(Schema.Literal(true)),
  /** Set beside that while there is only one other, and nothing was said in it. */
  isWholeEmpty: Schema.optionalKey(Schema.Literal(true)),
});
export type Versions = typeof Versions.Type;
export const ThreadVersions = Schema.Struct({
  /** What the thread shows now. */
  branchId: BranchId,
  /** In the order of the messages. */
  places: Schema.Array(Versions),
});
export type ThreadVersions = typeof ThreadVersions.Type;

/** A new thread with its first message: in a project of its own, or beside the threads of one there is. */
export const StartThread = Schema.Struct({
  place: Schema.Union([Schema.Struct({ projectId: ProjectId }), Beginning]),
  model: Chosen,
  /** Without it, the one that settings name, or that offers the model. A profile has its own, and its effort. */
  engine: Schema.optionalKey(EngineId),
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  context: Schema.optionalKey(Schema.NullOr(Context)),
  cache: Schema.optionalKey(Schema.NullOr(Lifetime)),
  /** Without it, the one that settings say. */
  level: Schema.optionalKey(LevelId),
  agentId: Schema.optionalKey(AgentId),
  message: SendMessage,
});
export type StartThread = typeof StartThread.Type;

/** A week. */
const LONGEST_SETTINGS = 7 * 24 * 3_600_000;

/** What is left out stays as it is. */
export const UpdateThread = Schema.Struct({
  title: Schema.optionalKey(Schema.NonEmptyString),
  model: Schema.optionalKey(Chosen),
  /** With a model alone it is the one that settings name for that. If they name none it stays, if it offers the model. */
  engine: Schema.optionalKey(EngineId),
  effort: Schema.optionalKey(Schema.NullOr(Effort)),
  speed: Schema.optionalKey(Speed),
  /** `null` for what settings say. */
  context: Schema.optionalKey(Schema.NullOr(Context)),
  /** `null` for what settings say. */
  cache: Schema.optionalKey(Schema.NullOr(Lifetime)),
  /** How the conversation is handed over, once; `null` for what settings say. */
  handover: Schema.optionalKey(Schema.NullOr(HandoverChoice)),
  /** `null` for what settings say. */
  level: Schema.optionalKey(Schema.NullOr(LevelId)),
  /** With the model of that agent, if it has one and no other is said. `null` for none. */
  agentId: Schema.optionalKey(Schema.NullOr(AgentId)),
  unread: Schema.optionalKey(Schema.Boolean),
  /** Whether a person is done with it. With `false` it also does not settle by itself until they write there. */
  settled: Schema.optionalKey(Schema.Boolean),
  /** Mute until told otherwise. Unmuting ends a temporary mute too. */
  isQuiet: Schema.optionalKey(Schema.Boolean),
  /** For so many milliseconds, or until any other temporary settings end. `null` restores wake limits without unmuting. */
  settings: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        settings: ThreadSettings,
        lasts: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: LONGEST_SETTINGS })),
      }),
    ),
  ),
});
export type UpdateThread = typeof UpdateThread.Type;

export const ChangedLines = Schema.Struct({
  added: Schema.Finite,
  removed: Schema.Finite,
});
export type ChangedLines = typeof ChangedLines.Type;

export const ToolCall = Schema.Struct({
  callId: CallId,
  name: Schema.String,
  arguments: Schema.Record(Schema.String, Schema.Json),
  /** Line counts of an `edit` or `write` call before its arguments are shortened in brief turns. */
  changed: Schema.optionalKey(ChangedLines),
});
export type ToolCall = typeof ToolCall.Type;

const Edits = Schema.Array(Schema.Struct({ oldText: Schema.String, newText: Schema.String }));
const decodeEdits = Schema.decodeUnknownOption(Edits);

/** How many lines of one text are not in the other, each as often as it is there. */
function linesWithout(text: string, other: string): number {
  if (text === "") {
    return 0;
  }
  const left = new Map<string, number>();
  for (const line of other.split("\n")) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }
  return text
    .replace(/\n$/, "")
    .split("\n")
    .filter((line) => {
      const count = left.get(line) ?? 0;
      left.set(line, count - 1);
      return count <= 0;
    }).length;
}

/** What an `edit` or `write` call puts in and takes out, in lines. */
export function editLinesOf(call: ToolCall): ChangedLines {
  const { content, edits, oldText, newText } = call.arguments;
  const changes =
    typeof content === "string"
      ? [{ oldText: "", newText: content }]
      : Option.getOrElse(decodeEdits(edits ?? [{ oldText, newText }]), () => []);
  return {
    added: changes.reduce((sum, change) => sum + linesWithout(change.newText, change.oldText), 0),
    removed: changes.reduce((sum, change) => sum + linesWithout(change.oldText, change.newText), 0),
  };
}

/** An HTTP request from outside, as far as an agent is told of it, or what else has sent a message without a person. */
export const OutsideRequest = Schema.Struct({
  /** What has happened, if that is no request: `something came into a search`. It has no headers then. */
  cause: Schema.optionalKey(Schema.String),
  headers: Schema.Record(Schema.String, Schema.String),
  /** JSON as it came, or its beginning. */
  body: Schema.String,
  /** Whether that is not all of it, which is then in the attachment. */
  isCut: Schema.Boolean,
});
export type OutsideRequest = typeof OutsideRequest.Type;

/** A thread whose agent wrote to another one. */
export const Teller = Schema.Struct({
  threadId: ThreadId,
  /** As it was then. */
  title: Schema.String,
  /** Whether that agent is told what comes of it. */
  isAwaited: Schema.Boolean,
});
export type Teller = typeof Teller.Type;

/** Where the person wrote what they did not write in the app. */
export const Via = Schema.Struct({
  /** For people: `Slack`. */
  name: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  /** Where that opens there. */
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\//))),
  /** The short name by which the agent answers there: `replies.ts`. None where it cannot. */
  place: Schema.optionalKey(Schema.String),
  /** What the message is called there, by which an agent answers this one. */
  message: Schema.optionalKey(Schema.String),
  /** Set where its writer has changed the message after the agent had it: these are its words now. */
  isEdited: Schema.optionalKey(Schema.Literal(true)),
});
export type Via = typeof Via.Type;

/** A place in a service that a thread goes on in, as the plugin of that calls it. */
export const MessagePlace = Schema.Struct({
  plugin: PluginId,
  /** What it stays known by. */
  key: Schema.String,
  /** For people and agents. */
  name: Schema.String,
});
export type MessagePlace = typeof MessagePlace.Type;

/** A folder that a message is about, with what its environment was called then. */
export const MessageFolder = Schema.Struct({ ...FolderAt.fields, environment: Schema.String });
export type MessageFolder = typeof MessageFolder.Type;

/** What of its files and folders was dropped from a computer that agents get it of by that alone, and only to read. */
export const MessageTicket = Schema.Struct({ ...ComputerTicket.fields, environment: Schema.String });
export type MessageTicket = typeof MessageTicket.Type;

/** A file of a message that is quoted. */
export const FileBefore = Schema.Struct({
  name: Schema.String,
  mimeType: Schema.String,
  /** Of one of `attachments`. None of what the agent was only told of. */
  id: Schema.optionalKey(AttachmentId),
});
export type FileBefore = typeof FileBefore.Type;

export const UserItem = Schema.TaggedStruct("User", {
  text: Schema.String,
  /**
   * Set when not a person wrote it, but the agent of the parent thread, or a program outside, or an automation sent it.
   */
  from: Schema.optionalKey(Schema.Literals(["agent", "automation", "outside"])),
  /** Set where an automation sent it, and a person had written that: it is their word, and not one of an agent. */
  isPersons: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Set where a plugin tells the agent something of its work, and nobody wrote it: in a line for people, what that is. The
   * text is for the agent. It is from `automation`, so that whoever only looks at that takes it for nobody's word.
   */
  note: Schema.optionalKey(Schema.String),
  /** A note for a turn that goes on or begins for another reason. */
  wake: Schema.optionalKey(Schema.Literal(false)),
  /** The thread whose agent wrote it, unless it gave its own subagent a task. */
  by: Schema.optionalKey(Teller),
  /** The name of the access that it came by from outside, as it was then. */
  access: Schema.optionalKey(Schema.String),
  /**
   * Who wrote it in a service outside, as that says: then it came by no access. It tells who it is and gives no rights,
   * whoever that is.
   */
  writer: Schema.optionalKey(Known),
  /** What others had written there before it, for the agent to know what it is about. Nobody has said it to the agent. */
  before: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        writer: Known,
        text: Schema.String,
        /** As in `via`. */ message: Schema.optionalKey(Schema.String),
        /** As below. */ forwarded: Schema.optionalKey(Forwarded),
        /** When it was written, in milliseconds since the epoch. */
        at: Schema.optionalKey(Schema.Finite),
        /** What came with it. */
        files: Schema.optionalKey(Schema.Array(FileBefore)),
        /** Set on the first one where more stood above it, which was too much. */
        isCutAbove: Schema.optionalKey(Schema.Literal(true)),
      }),
    ),
  ),
  /**
   * Set where others have reported something in a service outside, and an agent there has handed that on: `before` has
   * their words, the text is what that agent makes of them, and `via` says where they stand. It is from `outside`, and by
   * no access: it asks for nothing in anybody's name, and gives no leave.
   */
  report: Schema.optionalKey(
    Schema.Struct({
      /** When the first of it was written, in milliseconds since the epoch. */
      at: Schema.Finite,
    }),
  ),
  /** Set where whoever sent it in a service had not written it: its text quotes somebody else, and its files are theirs. */
  forwarded: Schema.optionalKey(Forwarded),
  /** Set where the person wrote it, and not in the app. It is their word all the same. */
  via: Schema.optionalKey(Via),
  /** What the app calls it that sent it, so that it knows its own message again. */
  sentAs: Schema.optionalKey(Schema.String),
  /** The HTTP request that an automation sent it for. */
  request: Schema.optionalKey(OutsideRequest),
  /** Those of its captures too. */
  attachments: Schema.optionalKey(Schema.Array(Attachment)),
  captures: Schema.optionalKey(Schema.Array(Capture)),
  /** What its text quotes from threads. */
  citations: Schema.optionalKey(Schema.Array(Citation)),
  lineComments: Schema.optionalKey(Schema.Array(LineComment)),
  folders: Schema.optionalKey(Schema.Array(MessageFolder)),
  tickets: Schema.optionalKey(Schema.Array(MessageTicket)),
  credentials: Schema.optionalKey(Schema.Array(MessageCredential)),
  /** The person had the conversation summed up before it. */
  sumUpFirst: Schema.optionalKey(Schema.Literal(true)),
  /** What the person said. A model wrote it down in the text, and the file is among `attachments`. */
  recording: Schema.optionalKey(MessageRecording),
});
export type UserItem = typeof UserItem.Type;
/** Why the words of a recording are not in the text of its message yet. */
export const Unwritten = Schema.Union([
  Schema.TaggedStruct("Writing", {}),
  Schema.TaggedStruct("Failed", { detail: Schema.String }),
]);
export type Unwritten = typeof Unwritten.Type;

/** What people wrote that no agent has taken yet, or what another agent gave a thread to do that has not begun. */
export const WaitingMessage = Schema.Struct({
  id: Schema.String,
  /** When it was sent, in milliseconds since the epoch. */
  at: Schema.Finite,
  content: UserItem,
  /** The agent was stopped before it had it: it goes there with the next message, and can be taken back until then. */
  isHeld: Schema.optionalKey(Schema.Literal(true)),
  /** Set where no agent gets it before its recording is written down. Until then it can be taken back too. */
  unwritten: Schema.optionalKey(Unwritten),
});
export type WaitingMessage = typeof WaitingMessage.Type;
export const canTakeBack = ({ isHeld, unwritten }: WaitingMessage): boolean =>
  isHeld === true || unwritten !== undefined;

/** What the provider said when it would not do more for now. Without a time it is a failure like any other. */
export const Limit = Schema.Struct({
  /** When there is room again, in milliseconds since the epoch. */
  resetsAt: Schema.Finite,
});
export type Limit = typeof Limit.Type;

/** Of an error. */
const failing = {
  failureKind: Schema.optionalKey(FailureKind),
  /** How long the provider asks to wait, in milliseconds. */
  retryAfter: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Set where it is that a limit is reached. */
  limit: Schema.optionalKey(Limit),
  /**
   * Set where the provider cannot now, whatever it is asked: its limit is reached, it is away, or it does not take the
   * key. Another one may.
   */
  isUnable: Schema.optionalKey(Schema.Literal(true)),
};

export const AssistantItem = Schema.TaggedStruct("Assistant", {
  text: Schema.String,
  thinking: Schema.String,
  toolCalls: Schema.Array(ToolCall),
  error: Schema.NullOr(Schema.String),
  ...failing,
  /** The harness already applied the retry policy to this request. Only failover remains. */
  retriesHandled: Schema.optionalKey(Schema.Literal(true)),
  /** Loft ended it, as the model only went on in its thoughts. That is no fault of the provider. */
  wentRound: Schema.optionalKey(Schema.Literal(true)),
  /** It had nothing for a person, and said so by a mark that is not in its text (`quietEnd.ts`). */
  nothing: Schema.optionalKey(Schema.Literal(true)),
  /** The agents that its text answers, by their short names, and whether it has nothing else: `replies.ts`. */
  toAgents: Schema.optionalKey(Schema.Struct({ names: Schema.Array(Schema.String), isAll: Schema.Boolean })),
  /** The agent was stopped while it wrote this. */
  stopped: Schema.optionalKey(Schema.Literal(true)),
  /** What its text quotes. Of a link that is not among them, nobody has said the words. */
  citations: Schema.optionalKey(Schema.Array(Citation)),
});
export type AssistantItem = typeof AssistantItem.Type;
/** The images that a call showed to the agent, for the person to see too. A script is given none of its calls'. */
const SeenImages = Schema.optionalKey(Schema.Array(Attachment));

/** A call that a script of the agent made. */
export const ScriptCall = Schema.Struct({
  callId: CallId,
  name: Schema.String,
  /** Its arguments as JSON, cut when they are long. */
  input: Schema.String,
  state: Schema.Literals(["running", "done", "failed", "stopped"]),
  error: Schema.NullOr(Schema.String),
  /** The beginning of what a tool of an MCP server answered, which only the script got. */
  output: Schema.optionalKey(Schema.String),
  images: SeenImages,
});
export type ScriptCall = typeof ScriptCall.Type;

export const ToolResultItem = Schema.TaggedStruct("ToolResult", {
  callId: CallId,
  name: Schema.String,
  text: Schema.String,
  ...ToolFacts.fields,
  isError: Schema.Boolean,
  /** The agent was stopped while the call ran. */
  stopped: Schema.optionalKey(Schema.Literal(true)),
  /**
   * A message came in while the call ran, or before it began, or it has printed nothing for long. With `goesOn` it still
   * runs, and an `Outcome` says what it comes to. With `notRun` it never began.
   */
  left: Schema.optionalKey(Schema.Literals(["goesOn", "notRun"])),
  /** Files the call added to the project. */
  attachments: Schema.optionalKey(Schema.Array(Attachment)),
  /** Credentials that it showed the person, by their names. */
  cards: Schema.optionalKey(Schema.Array(CredentialCard)),
  images: SeenImages,
  /** What the call, a script, called in turn. */
  calls: Schema.optionalKey(Schema.Array(ScriptCall)),
});
export type ToolResultItem = typeof ToolResultItem.Type;

/** How work ended that somebody asked for. `blocked`: its agent cannot go on without something, and says what. */
export const ReportState = Schema.Literals(["done", "blocked", "failed", "stopped"]);
export type ReportState = typeof ReportState.Type;
/** What a subagent of this thread answered, or the agent of a project that it started or of a thread that it wrote to. */
export const ReportItem = Schema.TaggedStruct("Report", {
  threadId: ThreadId,
  /** Set for a project, and not for a subagent. */
  project: Schema.optionalKey(ProjectId),
  /** Set for a thread that its agent wrote to, and for none of the others. */
  isThread: Schema.optionalKey(Schema.Literal(true)),
  title: Schema.String,
  /** `waiting`: it is no answer yet, but says what the agent has waited for so long. */
  state: Schema.Literals([...ReportState.literals, "waiting"]),
  text: Schema.String,
  ...Along.fields,
});
export type ReportItem = typeof ReportItem.Type;

/** With `silent` it goes on: it has only printed nothing for long, and what it comes to is still to be told. */
export const OutcomeState = Schema.Literals(["done", "failed", "stopped", "elsewhere", "silent"]);
/** What a call came to that the agent went on without. `elsewhere`: it runs in the thread that this one is a fork of. */
export const OutcomeItem = Schema.TaggedStruct("Outcome", {
  callId: CallId,
  /** What the agent knows the call by. */
  call: Schema.String,
  /** Of the tool. */
  name: Schema.String,
  state: OutcomeState,
  text: Schema.String,
  ...ToolFacts.fields,
  attachments: Schema.optionalKey(Schema.Array(Attachment)),
  /** As with a result. */
  cards: Schema.optionalKey(Schema.Array(CredentialCard)),
  images: SeenImages,
  /** What the call, a script, called in turn. */
  calls: Schema.optionalKey(Schema.Array(ScriptCall)),
});
export type OutcomeItem = typeof OutcomeItem.Type;
/** Whether it only tells that a call has printed nothing for long: nobody waits for that. */
export const isSilence = (content: ItemContent): boolean => content._tag === "Outcome" && content.state === "silent";

const heard = {
  server: Schema.String,
  event: Schema.String,
  /** What the thread wanted to do when it happens, one for each of its subscriptions that heard of it. */
  notes: Schema.Array(Schema.String),
  /** Their IDs, in the same order. Nobody but the thread's own agent is told them. */
  subscriptions: Schema.optionalKey(Schema.Array(Schema.String)),
};
/** Why a thread is left in peace: it is settled itself, or its project is. */
export const PutAwayBy = Schema.Literals(["thread", "project"]);
export type PutAwayBy = typeof PutAwayBy.Type;

/** Something that woke a thread. Another kind of thing that does is a member here. */
export const Happening = Schema.Union([
  /** An event of an MCP server that the thread is subscribed to. */
  Schema.TaggedStruct("Event", {
    ...heard,
    /** When, as the server says. */
    at: Schema.String,
    /** JSON from outside, as text: only its beginning when it is `cut`. */
    data: Schema.String,
    cut: Schema.Boolean,
    /** Where all of it is among the project's files, when it is cut and could be kept. */
    file: Schema.NullOr(Schema.String),
  }),
  /** Events may have been missed about here. */
  Schema.TaggedStruct("Gap", heard),
  /** The subscription is over, though nobody here ended it. */
  Schema.TaggedStruct("Ended", { ...heard, reason: Schema.String }),
  /** A script that the agent went on without has handed out a result. */
  Schema.TaggedStruct("Emitted", {
    /** What the agent knows the script by. */
    call: Schema.String,
    /** When. */
    at: Schema.String,
    text: Schema.String,
  }),
  /** It can have a sandbox now that it was refused before. */
  Schema.TaggedStruct("Sandbox", {
    /** Its name; none for a new one. */
    environment: Schema.NullOr(Schema.String),
    /** When. */
    at: Schema.String,
    text: Schema.String,
  }),
]);
export type Happening = typeof Happening.Type;
/** What happened outside while nobody wrote, in the order it came. */
export const WakeItem = Schema.TaggedStruct("Wake", { happenings: Schema.Array(Happening) });
export type WakeItem = typeof WakeItem.Type;

/** The server stopped while the agent worked, and what runs the agent could not go on by itself. */
export const RestartItem = Schema.TaggedStruct("Restart", {
  /** What the calls came to that the agent has no result of. */
  calls: Schema.Array(Schema.Struct({ name: Schema.String, text: Schema.String, isError: Schema.Boolean })),
  /** Messages that it does not know any more. */
  said: Schema.Array(Schema.String),
  /** A parent that asks its subagent to continue waits for a new answer. */
  by: Schema.optionalKey(Schema.Struct({ threadId: ThreadId, isAwaited: Schema.Literal(true) })),
  /** Set when asked to go on: how its last run ended. */
  after: Schema.optionalKey(Schema.Literals(["failed", "stopped", "transient"])),
  /** Set beside `transient` where the answer before was ended for that: see `AssistantItem`. */
  wentRound: Schema.optionalKey(Schema.Literal(true)),
  /** Set where its provider could not answer, and it goes on by itself with another one. With neither, the server was restarted. */
  insteadOf: Schema.optionalKey(ModelId),
});
export type RestartItem = typeof RestartItem.Type;

/** A message for an agent, whoever it is from. */
export const MessageItem = Schema.Union([UserItem, ReportItem, OutcomeItem, WakeItem, RestartItem]);
export type MessageItem = typeof MessageItem.Type;
/**
 * Whether an agent only goes on by it with what it did before: the server is back, or what it waited for has come and
 * stands in the thread already, as a plugin has put it there.
 */
export const isGoingOn = (content: ItemContent): boolean =>
  content._tag === "Restart" || (content._tag === "Wake" && content.happenings.length === 0);
/** For who asks a database, which knows no types. */
export const MESSAGE_KINDS: ReadonlyArray<MessageItem["_tag"]> = MessageItem.members.map(
  ({ fields }) => fields._tag.schema.literal,
);
const isAmong = (kinds: ReadonlyArray<string>, { _tag }: Pick<ItemContent, "_tag">) => kinds.includes(_tag);
/** By its kind alone, so also of a head, whose long texts are cut. */
export const isMessage = (content: ItemContent): content is MessageItem => isAmong(MESSAGE_KINDS, content);

/** What was before it is this summary for the agent from here on. */
export const CompactionItem = Schema.TaggedStruct("Compaction", {
  summary: Schema.String,
  /** The position from which on the agent still has all as it was, beside the summary; without it, nothing before. */
  keepsFrom: Schema.optionalKey(Schema.Int),
});
export type CompactionItem = typeof CompactionItem.Type;

/** Another model, effort, engine or profile, from here on, or the same profile with something else in it. */
export const ChoiceItem = Schema.TaggedStruct("Choice", {
  engine: EngineId,
  model: ModelId,
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  profile: Schema.optionalKey(Schema.String),
  /** Its provider, where that is all that is another one. */
  through: Schema.optionalKey(Schema.String),
});
export type ChoiceItem = typeof ChoiceItem.Type;
/** A person attached an environment, or took it away. */
export const EnvironmentItem = Schema.TaggedStruct("Environment", { name: Schema.String, attached: Schema.Boolean });
/** The agent goes on in a new session, which was told what was before. */
export const HandoverItem = Schema.TaggedStruct("Handover", {
  /** The name of the engine that goes on. */
  engine: Schema.String,
  because: HandoverReason,
  /** The way it was told, by its name and by its ID. */
  how: Schema.String,
  way: Schema.String,
  /** For the app's half of the way's plugin. */
  details: Schema.optionalKey(Schema.Json),
  /** The one that was to be, and did not work. */
  instead: Schema.optionalKey(Schema.String),
  /** Why it did not. */
  why: Schema.optionalKey(Schema.String),
  /** What models took to make it. */
  used: Schema.optionalKey(UsageByModel),
});
export type HandoverItem = typeof HandoverItem.Type;
/** Why nothing goes on, where no answer says it. */
export const FailureItem = Schema.TaggedStruct("Failure", {
  isFailover: Schema.optionalKey(Schema.Literal(true)),
  /** Loft has the agent go on by itself, which the next message says: there is nothing to do about it. */
  goesOn: Schema.optionalKey(Schema.Literal(true)),
  text: Schema.String,
  /** Set where the reason is that a limit is reached. */
  ...failing,
});

/** Updated custom instructions were delivered to the agent in `<context>`. */
export const InstructionsItem = Schema.TaggedStruct("Instructions", {
  text: Schema.String,
  /** Set when all custom instructions were cleared. */
  cleared: Schema.optionalKey(Schema.Literal(true)),
});
export type InstructionsItem = typeof InstructionsItem.Type;

/** What Loft itself says of a thread. */
export const NoteItem = Schema.Union([ChoiceItem, EnvironmentItem, HandoverItem, FailureItem, InstructionsItem]);
export type NoteItem = typeof NoteItem.Type;
export const NOTE_KINDS: ReadonlyArray<NoteItem["_tag"]> = NoteItem.members.map(
  ({ fields }) => fields._tag.schema.literal,
);
export const isNote = (content: ItemContent): content is NoteItem => isAmong(NOTE_KINDS, content);

/** Something that a plugin put there, of a kind of its own. */
export const PluginItem = Schema.TaggedStruct("Plugin", {
  kind: PluginItemKind,
  /** Of the kind's data. */
  version: Schema.Int,
  data: Schema.Json,
  /** What it says in plain words: shown where the plugin does not run, and searched. Strangers may have written it. */
  text: Schema.String,
});
export type PluginItem = typeof PluginItem.Type;

/** What a thread shows, in our own format, whatever engine is behind it. */
export const ItemContent = Schema.Union([
  ...MessageItem.members,
  AssistantItem,
  ToolResultItem,
  CompactionItem,
  ...NoteItem.members,
  PluginItem,
]);
export type ItemContent = typeof ItemContent.Type;

export const Item = Schema.Struct({
  position: Schema.Int,
  /** Milliseconds since the epoch. */
  createdAt: Schema.Finite,
  content: ItemContent,
});
export type Item = typeof Item.Type;

/** A long part of an item that its head has only the beginning of. */
export const CutPart = Schema.Struct({
  /** Where it belongs in the content, as a JSON Pointer: `/toolCalls/0/arguments/content`. */
  path: Schema.String,
  mediaType: Schema.String,
  /** In bytes. */
  size: Schema.Int,
  /** How many a list has in all, as the head has only its first ones; nothing for a text. */
  count: Schema.NullOr(Schema.Int),
});
export type CutPart = typeof CutPart.Type;

/** An item without its long parts: enough to draw the row of it. */
export const ItemHead = Schema.Struct({
  ...Item.fields,
  parts: Schema.Array(CutPart),
  /**
   * Set where what the agent thought and did has only what its rows say: a call the beginnings of what it was given, and
   * a result none of its text. `threads.heads` has all of the head.
   */
  isBrief: Schema.optionalKey(Schema.Literal(true)),
});
export type ItemHead = typeof ItemHead.Type;

/** A long part, whole. */
export const PartContent = Schema.Struct({ mediaType: Schema.String, text: Schema.String });
export type PartContent = typeof PartContent.Type;

export const TurnState = Schema.Literals(["running", "done", "failed", "stopped"]);
export type TurnState = typeof TurnState.Type;

/** Somebody else than the person who has a hand in a turn. */
export const Asker = Schema.Struct({
  name: Schema.String,
  /** Where the person says how far the agent goes for them, as far as that is known. */
  limitsAt: Schema.NullOr(SettingsPlace),
  /** Of an access its own, of somebody in a service made of who they are. */
  id: TokenId,
  /** Whether the person has taken their limit off the turn. */
  isLifted: Schema.Boolean,
});
export type Asker = typeof Asker.Type;

/** The level of another thread that holds a turn, as its agent has a hand in it. */
export const Holder = Schema.Struct({
  /** By which it is taken off the turn. */
  id: TokenId,
  /** Nothing for one from before that was written down. */
  threadId: Schema.NullOr(ThreadId),
  level: LevelId,
  isLifted: Schema.Boolean,
});
export type Holder = typeof Holder.Type;

/** From a message, or what woke the thread, to the end of the answer, and what came until the next. */
/** Where a comparison succeeded, even if no changes remained. */
export const ComparedFolder = Schema.Struct({
  environment: Schema.String,
  isPrimary: Schema.Boolean,
  path: Schema.String,
  isMain: Schema.Boolean,
});
export type ComparedFolder = typeof ComparedFolder.Type;

export const TurnFile = Schema.Struct({
  path: Schema.String,
  at: Schema.optionalKey(Schema.String),
  added: Schema.Int,
  removed: Schema.Int,
  text: Schema.String,
  isTooLong: Schema.Boolean,
});
export type TurnFile = typeof TurnFile.Type;

export const Turn = Schema.Struct({
  files: Schema.optionalKey(Schema.Array(TurnFile)),
  compared: Schema.optionalKey(Schema.Array(ComparedFolder)),
  /** From 1 on; what was before the first turn is turn 0. */
  ordinal: Schema.Int,
  /** The position it begins at, also where only its end is given. */
  first: Schema.Int,
  state: TurnState,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  usage: UsageByModel,
  /** Whether it is of the thread that this one was forked from, which has paid for it. */
  isShared: Schema.Boolean,
  /** Who else than the person had a hand in what was done in it. */
  askedBy: Schema.optionalKey(Schema.Array(Asker)),
  /** How far the agent goes for those who limit it, each once. */
  levels: Schema.optionalKey(Schema.Array(LevelId)),
  /** The levels of other threads that count in it, while it goes on. */
  heldBy: Schema.optionalKey(Schema.Array(Holder)),
  /** The places that its messages are from, and those of what it comes of. */
  places: Schema.optionalKey(Schema.Array(MessagePlace)),
  /** How many tokens the conversation took in the model's context at the end, as far as it is known. */
  context: Schema.NullOr(Schema.Int),
  items: Schema.Array(ItemHead),
});
export type Turn = typeof Turn.Type;

/** All that a thread shows after a position and up to some other: `docs/internals/history.md`. */
export const Page = Schema.Struct({
  /** Nothing is older with 0. */
  after: Schema.Int,
  turns: Schema.Array(Turn),
});
export type Page = typeof Page.Type;

/** What a thread shows somewhere in it: all after one position and up to another. */
export const Window = Schema.Struct({
  ...Page.fields,
  /** `null` where nothing is newer. */
  upTo: Schema.NullOr(Schema.Int),
  /** Whether the last turn goes on behind it: of a very long one there may be only a part. */
  goesOn: Schema.Boolean,
  /**
   * What the calls in it came to that stands behind it: answers of subagents, and of calls that the agent went on
   * without. Their rows are where the calls are.
   */
  later: Schema.Array(ItemHead),
});
export type Window = typeof Window.Type;

/** Up to where somebody knows a thread, and which of its branches that was. */
export const Cursor = Schema.Struct({ branchId: BranchId, position: Schema.Int });
export type Cursor = typeof Cursor.Type;

/** Of a call that has printed nothing for long, or of one that it made. */
export const CallSilence = Schema.Struct({
  /** In milliseconds since the epoch. */
  since: Schema.Finite,
  /** Whether it waits for what a person types. */
  isInteractive: Schema.Boolean,
});
export type CallSilence = typeof CallSilence.Type;

export const RunningTool = Schema.Struct({
  callLink: ToolFacts.fields.callLink,
  sgr: ToolFacts.fields.sgr,
  callId: CallId,
  name: Schema.String,
  output: Schema.String,
  calls: Schema.Array(ScriptCall),
  /** The agent went on without it. */
  isLeft: Schema.optionalKey(Schema.Literal(true)),
  silence: Schema.optionalKey(CallSilence),
});

/** The part of the answer that is not in the transcript yet. */
export const Live = Schema.Struct({
  partial: Schema.NullOr(AssistantItem),
  retry: Schema.optionalKey(Schema.Struct({ id: Schema.String, until: Schema.Finite })),
  tools: Schema.Array(RunningTool),
  /** While the conversation is handed over: to which engine, and in which way. */
  handover: Schema.optionalKey(
    Schema.Struct({
      engine: Schema.String,
      how: Schema.String,
      way: Schema.String,
      details: Schema.optionalKey(Schema.Json),
      /** What had it before is called so. */
      from: Schema.optionalKey(Schema.String),
      /** When that began, in milliseconds since the epoch. */
      since: Schema.Finite,
    }),
  ),
  /** While the thread waits for its conversation to be summed up: since when, in milliseconds since the epoch. */
  summingUpSince: Schema.optionalKey(Schema.Finite),
  /** While a message waits until the agent can begin, if that takes longer than a moment: since when, as above. */
  startingSince: Schema.optionalKey(Schema.Finite),
});
export type Live = typeof Live.Type;

/** What happens in a thread, for who has it open. */
export const ThreadEvent = Schema.Union([
  /** From `after` on the thread is this, and what somebody had after it is no longer so. */
  Schema.TaggedStruct("Turns", {
    branchId: BranchId,
    ...Page.fields,
    /**
     * It begins anew with the last turns, as too much was new after what somebody had: all of that is to be let go, as
     * nothing here says what is between. Only for who has asked with `mayBeginAnew`.
     */
    isAnew: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.TaggedStruct("Live", { live: Live }),
  /** One of `waiting` that is among the items told before was taken just now. */
  Schema.TaggedStruct("State", { state: ThreadState, waiting: Schema.optionalKey(Schema.Array(WaitingMessage)) }),
]);
export type ThreadEvent = typeof ThreadEvent.Type;
