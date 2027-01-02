import type { HandoverPreview, HandoverReason } from "@loft/domain/Handover";
import type * as Arr from "effect/Array";
import type * as Schema from "effect/Schema";
import type { Known } from "@loft/domain/Who";
import type { Attachment } from "@loft/domain/Attachment";
import type { ChoiceWord } from "#/timeline/handoverWords.ts";
import type { CallId } from "@loft/domain/CallId";
import type { Capture } from "@loft/domain/Capture";
import type { Along } from "@loft/domain/Citation";
import type { CredentialCard } from "@loft/domain/CredentialCard";
import type { NewLineComment } from "@loft/domain/LineComment";
import type { Model } from "@loft/domain/Model";
import type { MessageCredential } from "@loft/domain/MessageCredential";
import type { Ending, Request } from "@loft/domain/Request";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";

import type { Gap, LoadedTurn } from "#/thread/threadView.ts";
import type { Mail } from "#/timeline/mail.ts";
import type { kindOf } from "#/timeline/toolLabels.ts";

// What a thread is drawn from: one row below the other.

export type ToolResult = Extract<Thread.ItemContent, { readonly _tag: "ToolResult" }>;

/** What somebody said to a request. */
export interface Answered {
  readonly id: string;
  readonly ask: Request["ask"];
  readonly answer: Ending;
  /** The subagent that asked, if one did. */
  readonly by: string | undefined;
  /** Set where its agent had gone on without it. */
  readonly leftAt?: number | undefined;
  readonly threadId: Thread.ThreadId;
  readonly callId: CallId;
  /** The call that it was asked for; nothing where that is not here, as with one of a subagent. */
  readonly call: Thread.ToolCall | Thread.ScriptCall | undefined;
}

/** A call or a thought: what the work log is made of. */
export interface Work {
  /** Who allowed it or not, where somebody was asked. */
  readonly answered?: ReadonlyArray<Answered>;
  /** Set where somebody else than the person had it done, by name. */
  readonly askedBy?: ReadonlyArray<string>;
  readonly id: string;
  readonly at: number;
  readonly status: "running" | "done" | "failed" | "stopped";
  /** The item that has it, whose long parts may not be here; nothing for what is only live. */
  readonly item?: Thread.ItemHead | undefined;
  readonly content:
    | { readonly _tag: "Thought"; readonly text: string }
    | {
        readonly _tag: "Call";
        readonly call: Thread.ToolCall;
        /** Which one of the item's calls it is. */
        readonly index?: number;
        readonly result: ToolResult | undefined;
        readonly sgr?: ToolResult["sgr"];
        readonly callLink?: ToolResult["callLink"];
        /** The item that has the result. */
        readonly answer?: Thread.ItemHead | undefined;
        /** What it printed so far, while it runs. */
        readonly output: string;
        /** What it calls in turn, when it is a script. */
        readonly calls: ReadonlyArray<Thread.ScriptCall>;
        /** The agent went on without it, and it runs. */
        readonly goesOn?: boolean;
        /** It has printed nothing for long. */
        readonly silence?: Thread.CallSilence | undefined;
        /** The agent went on without it, and it runs no more, which the agent has not heard yet. */
        readonly isUnheard?: boolean;
      };
}

export interface Subagent {
  readonly id: string;
  readonly title: string;
  readonly startedAt: number;
  readonly threadId: Thread.ThreadId;
  readonly state: "running" | Thread.ReportItem["state"];
  /** Its latest answer. */
  readonly text: string | undefined;
  readonly endedAt: number | undefined;
}

/** A text of the agent, of which there may be only the beginning here. */
export interface Said {
  readonly text: string;
  readonly item: Thread.ItemHead | undefined;
  /** The agents that were told something in it which stands with what they asked, and is not in the text. */
  readonly told?: ReadonlyArray<string>;
}

/** A conversation that goes to an engine that does not know it. */
export interface PendingHandover {
  /** The names of the engines: nothing for one that is forgotten. */
  readonly from: string | undefined;
  readonly engine: string;
  readonly because: HandoverReason;
  /** The ID of the way, and what that is called. */
  readonly way: string;
  readonly how: string;
  readonly details: Schema.Json | undefined;
  /** Since when it is made, in milliseconds since the epoch; nothing while it waits for the next message. */
  readonly since: number | undefined;
  /** What is known of it before: what it takes, the other ways, and to what one can go back. */
  readonly preview: HandoverPreview | undefined;
}

/** What an open turn has that the person does not want to see. */
export interface Rest {
  /** The name that changes as somebody wants to see it, or no more. */
  readonly toggles: string;
  readonly expanded: boolean;
  /** By their IDs. */
  readonly holds: ReadonlyArray<string>;
}

/** The work of a turn, for the row under its answer: it unfolds it where no line does. */
export interface WorkUnder {
  /** That of the line which is not there. */
  readonly id: string;
  /** The names that change as somebody presses it; none where all of it is in sight. */
  readonly toggles: ReadonlyArray<string>;
  readonly expanded: boolean;
  readonly rest: Rest | undefined;
  /** How long it took, and whether it was stopped; nothing while the turn goes on. */
  readonly took: string | undefined;
  /** How many calls and subagents are folded. */
  readonly steps: number;
  readonly activeAgents: number;
  /** Who asked for it, where that is not only the person. */
  readonly askedBy: string | undefined;
}

/** A file that a turn has edited. */
export interface ChangedFile {
  readonly path: string;
  /** The environment, as far as the calls say it. */
  readonly at?: string;
  readonly added: number;
  readonly removed: number;
}

/** Something that wakes an agent, and that nobody wrote. */
export type News = RowOf<"plugin" | "woken" | "report">;

interface Header {
  readonly id: string;
  readonly expanded: boolean;
  /** What it hides while it is folded, by their IDs. */
  readonly holds: ReadonlyArray<string>;
  /** The names that change as somebody presses it. */
  readonly toggles: ReadonlyArray<string>;
  /** The name that opens it, whatever else is. */
  readonly opens: string;
  /** Set while it is open. */
  readonly rest: Rest | undefined;
  /** Where it is drawn. Among the rows it is always above what it holds. */
  readonly place: ThreadLook["view"]["line"];
}

export type Row =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      /** What was said, whose file is not in `files`. */
      readonly recording: Thread.MessageRecording | undefined;
      readonly files: ReadonlyArray<Attachment>;
      /** With the files that belong to each, which are not in `files`. */
      readonly captures: ReadonlyArray<Capture & { readonly files: ReadonlyArray<Attachment> }>;
      readonly lineComments: ReadonlyArray<NewLineComment>;
      readonly folders: ReadonlyArray<Thread.MessageFolder>;
      readonly credentials: ReadonlyArray<MessageCredential>;
      readonly fromAgent: boolean;
      /** The thread that it is from, where that is not the one that this one works for. */
      readonly by: Thread.Teller | undefined;
      /** What was answered to that. */
      readonly mail?: Mail;
      /** The name of the access that a program outside wrote it by. */
      readonly access: string | undefined;
      /** Who wrote it in a service outside. */
      readonly writer: Known | undefined;
      /** Whether others have reported it outside. */
      readonly isReport: boolean;
      /** Whether an automation sent it. */
      readonly isAutomatic: boolean;
      /** The HTTP request it was sent for. */
      readonly request: string | undefined;
      /** The agent worked as it came, and its turn goes on. */
      readonly steer: boolean;
      /** None before the agent has it. */
      readonly item: Thread.ItemHead | undefined;
      /** Set for as long as no agent has taken it, once the server has it. */
      readonly waits?: Thread.WaitingMessage;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly told?: ReadonlyArray<string>;
      /** How more of it comes, while it does: word by word, or in larger parts. */
      readonly streaming: "written" | "paragraphs" | false;
      /** The end of an answer: it can be copied. */
      readonly final: boolean;
      /** The turn goes on after that answer, as somebody wrote meanwhile. */
      readonly isWithin: boolean;
      /** The agent went straight on after it: what can be done with it takes no room of its own. */
      readonly isBetween?: boolean;
      /** What the turn took that it ends, where that is to be seen. */
      readonly spent: Pick<Thread.Turn, "first" | "usage" | "isShared"> | undefined;
      /** Set where the line of the turn is hidden. */
      readonly work?: WorkUnder;
      /** All of the answer that it ends, as an engine may tell one in several items. */
      readonly answer: ReadonlyArray<Said>;
      readonly item: Thread.ItemHead | undefined;
    }
  | (Header & {
      readonly kind: "turn-fold";
      readonly compact?: true;
      readonly at: number;
      readonly label: string;
      readonly activeAgents: number;
    })
  /** It holds what was folded as the agent rested in the middle of the turn. */
  | (Header & {
      readonly kind: "working";
      readonly since: number;
      /** The name of the fold that the turn has also once it is over. */
      readonly groupId: string;
    })
  | {
      readonly kind: "thinking";
      readonly id: string;
      readonly label: string;
      readonly icon: "brain" | "bot" | "pencil";
      readonly groupId?: string;
      readonly expanded: boolean;
      readonly holds: ReadonlyArray<string>;
      /** Since when, where that is known. */
      readonly since?: number | undefined;
      /** Nothing else on the page can stop it. */
      readonly isToStop?: boolean;
      /** Nothing was heard since a message that came last. */
      readonly isJustAsked?: boolean;
      /** The name that this message was sent by, if it was from a page. */
      readonly asked?: string | undefined;
      readonly retry?: Thread.Live["retry"];
      /** As with `work-live`. */
      readonly thought?: Work | undefined;
    }
  | {
      readonly kind: "work";
      readonly compact?: { readonly first: number; readonly joins: boolean; readonly quiet: boolean };
      readonly id: string;
      readonly work: Work;
      /** Whether it is open by itself, until somebody shuts it. */
      readonly isOpen?: true;
    }
  | {
      readonly kind: "work-live";
      readonly retry?: Thread.Live["retry"];
      readonly id: string;
      readonly groupId: string;
      /** What goes on now, or did last. */
      readonly work: Work;
      /** What the agent thought last, which led to what it does since. It is there until it thinks or says something new. */
      readonly thought?: Work | undefined;
      /** How many there are at this end, with this one: they unfold together. */
      readonly steps: number;
      readonly expanded: boolean;
      readonly holds: ReadonlyArray<string>;
    }
  | {
      readonly kind: "work-toggle";
      readonly id: string;
      readonly groupId: string;
      readonly at: number;
      readonly summary: string;
      readonly icon: ReturnType<typeof kindOf>["icon"];
      readonly failed: boolean;
      readonly expanded: boolean;
      readonly holds: ReadonlyArray<string>;
    }
  | { readonly kind: "work-group"; readonly id: string; readonly works: ReadonlyArray<Work> }
  | { readonly kind: "subagents"; readonly id: string; readonly subagents: ReadonlyArray<Subagent> }
  | {
      readonly kind: "report";
      readonly standalone?: true;
      readonly id: string;
      readonly at: number;
      readonly report: Thread.ReportItem;
    }
  /**
   * What woke the agent, where it had nothing to tell of it: all that came of one thing, the oldest first. The rows after
   * it are what the agent did then, as long as it is open.
   */
  | {
      readonly kind: "news";
      readonly id: string;
      readonly all: Arr.NonEmptyReadonlyArray<News>;
      readonly expanded: boolean;
      readonly holds: ReadonlyArray<string>;
      /** The name that opens it. */
      readonly opens: string;
    }
  /** One of several within that, or the only one. What the agent did then comes after it. */
  | {
      readonly kind: "told";
      readonly id: string;
      readonly of: RowOf<"plugin">;
      /** The one before it, of the same thing. */
      readonly before: RowOf<"plugin"> | undefined;
      readonly isAlone: boolean;
    }
  /** How long the agent was at what follows, within what woke it. */
  | { readonly kind: "took"; readonly id: string; readonly at: number; readonly label: string }
  /** What a plugin put there. */
  | {
      readonly kind: "plugin";
      readonly id: string;
      readonly at: number;
      readonly item: Thread.ItemHead;
      readonly content: Thread.PluginItem;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "woken";
      readonly id: string;
      readonly at: number;
      readonly happening: Thread.Happening;
      readonly item: Thread.ItemHead;
      readonly index: number;
      readonly expanded: boolean;
    }
  /** Waits for an answer. `by` is the subagent that asks, if one does. */
  | { readonly kind: "request"; readonly id: string; readonly request: Request; readonly by: string | undefined }
  | ({ readonly kind: "answered" } & Answered)
  | { readonly kind: "files"; readonly id: string; readonly along: Along }
  /** What a turn has edited, file by file. */
  | {
      readonly kind: "changed";
      readonly id: string;
      readonly first: number;
      readonly files: ReadonlyArray<ChangedFile>;
    }
  | { readonly kind: "cards"; readonly id: string; readonly cards: ReadonlyArray<CredentialCard> }
  | {
      readonly kind: "note";
      readonly choice?: ReadonlyArray<ChoiceWord> | undefined;
      readonly id: string;
      readonly at: number;
      readonly label: string;
      /** Shown once it is opened. */
      readonly text: string | undefined;
      /** None before the agent has it: updated instructions, which go with the next message. */
      readonly item: Thread.ItemHead | undefined;
      /** Whether that message is not sent yet. */
      readonly isPending?: boolean;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "error";
      readonly id: string;
      readonly at: number;
      readonly title: string;
      readonly text: string;
      readonly item: Thread.ItemHead;
    }
  | { readonly kind: "interrupted"; readonly id: string }
  /** The room of what is not read. */
  | { readonly kind: "gap"; readonly id: string; readonly gap: Gap }
  /** What is handed over with the next message, or just now. There is one, and the note takes its place. */
  | ({ readonly kind: "handover"; readonly id: string } & PendingHandover);

export type RowOf<Kind extends Row["kind"]> = Extract<Row, { readonly kind: Kind }>;

/** Whether it says what goes on now, and is over with that. */
export const goesOnNow = (row: Row | undefined): row is RowOf<"work-live" | "thinking"> =>
  row?.kind === "work-live" || row?.kind === "thinking";

/** Whether it stands in the log of what the agent did, close to what is before and after it there. */
const IS_WORK = {
  user: false,
  assistant: false,
  "turn-fold": false,
  working: false,
  thinking: true,
  work: true,
  "work-live": true,
  "work-toggle": true,
  "work-group": true,
  subagents: true,
  report: true,
  plugin: true,
  news: true,
  told: true,
  took: true,
  woken: true,
  request: false,
  answered: true,
  files: false,
  changed: false,
  cards: false,
  note: true,
  error: false,
  interrupted: true,
  gap: false,
  handover: true,
} as const satisfies Record<Row["kind"], boolean>;
export type WorkKind = { [Kind in Row["kind"]]: (typeof IS_WORK)[Kind] extends true ? Kind : never }[Row["kind"]];
export const isWork = (row: Row | undefined): row is RowOf<WorkKind> => row !== undefined && IS_WORK[row.kind];

export type Expanded = Pick<ReadonlySet<string>, "has">;

export interface TimelineInput {
  readonly models?: ReadonlyArray<Model>;
  /** As the server puts items together. Of the first one the beginning may be missing. */
  readonly turns: ReadonlyArray<LoadedTurn>;
  /** Where something is missing between them, and what stands there of the calls that are here. */
  readonly gaps?: ReadonlyArray<Gap>;
  readonly later?: ReadonlyArray<Thread.ItemHead>;
  readonly live: Thread.Live;
  readonly running: boolean;
  /** What calls came to that the agent went on without, and has not heard of yet. */
  readonly ended?: Thread.Thread["endedCalls"];
  /** The threads this one's agent started. */
  readonly children: ReadonlyArray<Thread.Thread>;
  /** Threads that will be woken by themselves. Without it, nobody knows of any. */
  readonly waiting?: ReadonlyArray<Thread.ThreadId>;
  /** What this one will be woken by itself for. */
  readonly waits?: ReadonlyArray<WaitsFor>;
  /** What the agent and those asked of the person. */
  readonly requests: ReadonlyArray<Request>;
  /** Folds and groups the reader opened. */
  readonly expanded: Expanded;
  readonly look: ThreadLook;
}
