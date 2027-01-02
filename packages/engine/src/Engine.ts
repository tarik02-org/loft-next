import type { CallId } from "@loft/domain/CallId";
import type { EngineSessionId, EngineId, Usage, UsageByModel } from "@loft/domain/Engine";
import type { Effort, Speed, Model, ModelFacts, ModelId, Price } from "@loft/domain/Model";
import type { Protocol } from "@loft/domain/Provider";
import { isProviderFailure } from "@loft/domain/ProviderHealth";
import { hasNothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { Answered, Image, Tool, Toolset } from "./Tool.ts";

// What runs an agent, as Loft sees it. The rules an engine keeps to are in `docs/internals/harnesses.md`.

/** Another process runs the thread. Whoever hears it stops at once, and has no say in how things end. */
export class LeaseLost extends Schema.TaggedError<LeaseLost>()("LeaseLost", { threadId: Schema.String }) {}

/** The session broke. Opening it again may well work, and goes on with what it kept. */
export class EngineFailed extends Schema.TaggedError<EngineFailed>()("EngineFailed", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

/** There is no such session any more, and there will not be: the conversation needs another one. */
export class SessionLost extends Schema.TaggedError<SessionLost>()("SessionLost", {}) {}

export interface Used {
  /**
   * By the IDs of models. Each token is told once, with an item or at the end of the turn: an engine that knows only
   * totals tells by how much they grew.
   */
  readonly models: UsageByModel;
  /** How many tokens the conversation takes in the model's context now, if that is known. */
  readonly context?: number;
}

/** Read only a leading status. A number further on can be in a rejected prompt, or how many tokens it took. */
const STATUS = /^(?:(?:HTTP(?:\/\d(?:\.\d)?)?|(?:API )?Error|Status)[: ]+)?(\d{3})\b/i;

const BY_STATUS: Readonly<Partial<Record<number, Thread.FailureKind>>> = {
  400: "prompt",
  401: "auth",
  402: "quota",
  403: "auth",
  408: "transient",
  422: "prompt",
  429: "rate_limit",
  529: "overloaded",
};

const kindOf = (
  error: string,
  status: number | undefined,
  hint: Thread.FailureKind | undefined,
): Thread.FailureKind | undefined => {
  if (hint === "cancelled" || /^(?:stop_thread|aborted|cancelled|canceled)\b/i.test(error)) {
    return "cancelled";
  }
  if (hint === "tool" || /^tool[_ ](?:call[_ ])?(?:error|failed)\b/i.test(error)) {
    return "tool";
  }
  if (
    hint === "context_length" ||
    /context_length|context window exceeded|maximum context length|prompt(?: is)? too long|prompt_too_long/i.test(error)
  ) {
    return "context_length";
  }
  // Some services call exhausted credit a bad request, and gateways report unavailable credentials as 503.
  if (hasNothingLeft(error)) {
    return "quota";
  }
  const code = status ?? Number(STATUS.exec(error)?.[1]);
  const kind = BY_STATUS[code];
  if (kind !== "prompt" && /\bauth_unavailable\b/i.test(error)) {
    // A gateway can run out of routes without refusing the key, even within a successful stream.
    if (kind === undefined && /\blast upstream error:\s*server_is_overloaded\b/i.test(error)) {
      return "transient";
    }
    return code === 503 &&
      /upstream connect error or disconnect\/reset before headers\. reset reason: connection timeout/i.test(error)
      ? "transient"
      : "auth";
  }
  if (kind !== undefined) {
    return kind;
  }
  if (code >= 500 && code < 600) {
    return "transient";
  }
  if (hint !== undefined) {
    return hint;
  }
  if (/\binvalid_request(?:_error)?\b/i.test(error)) {
    return "prompt";
  }
  if (/\b(?:rate_limit_error|usage_limit_reached)\b/i.test(error)) {
    return "rate_limit";
  }
  if (/\boverloaded_error\b/i.test(error)) {
    return "overloaded";
  }
  if (
    /\b(?:api_error|server_error|stream disconnected|ECONNRESET|ETIMEDOUT|connection error|fetch failed)\b/i.test(error)
  ) {
    return "transient";
  }
  return undefined;
};

/** A provider may fail before answering or while streaming a successful HTTP response. */
export const providerFailure = (
  error: string,
  status?: number,
  hint?: Thread.FailureKind,
): Pick<Thread.AssistantItem, "failureKind" | "isUnable"> => {
  const failureKind = kindOf(error, status, hint);
  if (failureKind === undefined) {
    return {};
  }
  return isProviderFailure(failureKind) ? { failureKind, isUnable: true } : { failureKind };
};

/** What an engine tells of a conversation, in the order it happened. Native IDs are its own names in this session. */
export type EngineEvent =
  /** From now on the session is found by this. */
  | { readonly _tag: "Opened"; readonly native: string }
  /** A message became part of the conversation here. Loft writes the item, from what it was asked to submit. */
  | { readonly _tag: "Taken"; readonly messageId: string; readonly nativeId: string }
  /** A message was submitted, and will not be taken any more, as the agent was stopped. Loft submits it again later. */
  | { readonly _tag: "GivenBack"; readonly messageId: string }
  /** Something was said or done. It may be told in the middle of an answer, of which it is a part. */
  | {
      readonly _tag: "Item";
      readonly nativeId: string;
      readonly content: Thread.AssistantItem | Thread.ToolResultItem;
      readonly used?: Used;
    }
  /** Tokens that the summary took are told with it, or with the next item. */
  | {
      readonly _tag: "Compacted";
      readonly nativeId: string;
      readonly summary: string;
      /** The native ID of the first item that is not summed up; without it, all are. */
      readonly keepsFrom?: string;
      readonly used?: Used;
    }
  /** Another session can be opened that knows all that was told up to here, by this name of the engine for it. */
  | { readonly _tag: "ForkPoint"; readonly at: string }
  /** All that was taken is answered, or never will be. What is taken next begins another turn. */
  | {
      readonly _tag: "Ended";
      readonly state: Exclude<Thread.TurnState, "running">;
      /** Why it failed, for a person, if no item says it. */
      readonly reason?: string;
      readonly failureKind?: Thread.FailureKind;
      /** How long the provider asks to wait, in milliseconds. */
      readonly retryAfter?: number;
      /** Set where the reason is that the provider's limit is reached, and it said until when. */
      readonly limit?: Thread.Limit;
      /** Set where the provider cannot now, whatever it is asked: also with a limit. */
      readonly isUnable?: true;
      /** The server ended while the model answered, and the engine does not ask again: Loft may have it go on. */
      readonly isCutOff?: true;
      readonly used?: Used;
    };

/** Work that is measured, with times in milliseconds since the epoch. It has names and numbers, and no contents. */
export type Work =
  | {
      readonly _tag: "ModelCall";
      readonly model: ModelId;
      readonly from: number;
      readonly to: number;
      /** Why the model stopped, or `error`. */
      readonly outcome: string;
      readonly used: Usage | undefined;
      /** Until when the provider keeps what it read, at the least, and reads it again for less. Only if that is known. */
      readonly keptUntil?: number;
    }
  /** Of a tool of the engine itself: Loft measures its own. */
  | {
      readonly _tag: "OwnCall";
      readonly tool: string;
      readonly callId: CallId;
      readonly from: number;
      readonly to: number;
      readonly outcome: "done" | "failed" | "faulted" | "aborted";
    };

/** What goes on and is no item yet. What calls print, and what scripts call, Loft shows itself. */
export interface EngineLive extends Pick<Thread.Live, "partial"> {
  readonly tools: ReadonlyArray<Pick<Thread.ToolCall, "callId" | "name">>;
  /** The agent waits until the conversation is summed up, and not only somebody beside it does that. */
  readonly isSummingUp?: true;
  /** A message waits until the agent can begin: its program starts, or has none of its tools yet. */
  readonly isStarting?: true;
}

/** Where an engine tells what happens. */
export interface Sink {
  /** Answers once it is kept, and waits while the database is away. What was told before changes nothing. */
  readonly record: (events: ReadonlyArray<EngineEvent>) => Effect.Effect<void, LeaseLost>;
  /** For an engine whose own records are in Loft's database: both are parts of its transactions. */
  readonly inTransaction: {
    /** Work at a possible turn boundary, outside the transaction that confirms it. */
    readonly aroundTurn?: <A, E, R>(
      boundary: { readonly starts: boolean; readonly ends: boolean },
      commit: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** First in each: it refuses who does not run the thread any more. */
    readonly guard: Effect.Effect<void, LeaseLost>;
    readonly record: (events: ReadonlyArray<EngineEvent>) => Effect.Effect<void>;
  };
  /** All that is not told as an item yet. The next one takes its place, so an answer may also begin again. */
  readonly live: (live: EngineLive) => Effect.Effect<void>;
  /** Shows a pending retry and waits up to this many milliseconds, unless the person asks to try now. */
  readonly waitToRetry?: (delay: number) => Effect.Effect<void>;
  readonly measured: (work: Work) => Effect.Effect<void>;
}

/** A message as the agent reads it. */
export interface NewMessage {
  readonly id: string;
  readonly text: string;
  /** Those that the model sees at once. */
  readonly images: ReadonlyArray<Image>;
}

/** What a call answered after the process that made it was gone. */
export interface LateResult extends Answered {
  readonly callId: CallId;
  readonly name: string;
}

/** What Loft knows of a model. Where it knows nothing, the engine goes by what it knows itself. */
export interface ChosenModel {
  readonly id: ModelId;
  /** In tokens. */
  readonly window: number | null;
  /** The most of the window that is not for the answer, where there is such a limit. */
  readonly longestInput: number | null;
  readonly longestAnswer: number | null;
  /**
   * Without one the engine tells `null` as the cost, and not what it takes for one. With tiers each call is counted by
   * its own size: `callCost` does so.
   */
  readonly price: Price | null;
}

/** An engine's own options, as its schema has them. */
export type EngineOptions = Readonly<Record<string, Schema.Json>>;

/**
 * How an engine reads its own options, which may all be left out. One that an older or a newer version has set may fit no
 * more: it is as if nobody had set that one, and the others count.
 */
export const readOptions = <Options, Encoded>(schema: Schema.Codec<Options, Encoded>) => {
  const decode = Schema.decodeUnknownOption(schema);
  const decodeAll = Schema.decodeUnknownEffect(schema);
  return Effect.fnUntraced(function* (options: EngineOptions) {
    const fitting: Record<string, Schema.Json> = {};
    for (const [name, value] of Object.entries(options)) {
      if (Option.isSome(decode({ [name]: value }))) {
        fitting[name] = value;
      } else {
        yield* Effect.logWarning("An option of an engine does not fit any more", { field: name });
      }
    }
    return yield* Effect.orDie(decodeAll(fitting));
  });
};

/** Why a turn failed for which the model is not there. */
export const MODEL_GONE = "The model is not available any more. Choose another one.";

export interface SessionSettings {
  readonly model: ChosenModel;
  /** The model's default without one. */
  readonly effort: Effort | null;
  readonly speed?: Speed;
  /** From how many tokens on the conversation is summed up. Without it, only once the model takes no more. */
  readonly compactAt: number | null;
  /** After how many rounds of tool calls a turn ends as failed; never without it. */
  readonly maxSteps: number | null;
  readonly options: EngineOptions;
  /** For how long the provider is to keep what the model has read, in minutes; left out where there is no choice. */
  readonly cache?: number;
  /** When set, Loft handles retries, whether there is another provider after this one or not. */
  readonly managesRetries?: true;
  readonly instructions: string;
}

export interface OpenOptions {
  /** The same when it is opened again. */
  readonly id: EngineSessionId;
  readonly from:
    /** With what was said before, as a text for the agent, unless nothing was. */
    | { readonly _tag: "New"; readonly seed: string | undefined }
    | { readonly _tag: "Resume"; readonly native: string }
    /** A new session that knows what the other one did at a fork point. The other one stays as it is. */
    | { readonly _tag: "Fork"; readonly native: string; readonly at: string };
  /**
   * What Loft cannot know of an earlier process: whether it took these messages, by their IDs, and whether it kept
   * these items, by their native IDs, which it told in a turn that did not end. It must not go on by itself with those of
   * the messages that were `tried`, unless its agent has them: Loft submits them again, or gives up.
   */
  readonly unsure: {
    readonly messages: ReadonlyArray<string>;
    readonly items: ReadonlyArray<string>;
    readonly tried?: ReadonlyArray<string>;
  };
  readonly tools: ReadonlyArray<Tool>;
  /** Those at first. `offer` replaces them. */
  readonly toolsets: ReadonlyArray<Toolset>;
  readonly sink: Sink;
}

/** What a model answered on the side. */
export interface Aside {
  readonly text: string;
  /** What that took, by the IDs of models. */
  readonly used: UsageByModel;
}

/** One question to a model, which no session hears of. */
export interface EngineQuestion extends Pick<
  SessionSettings,
  "model" | "effort" | "speed" | "options" | "instructions"
> {
  readonly text: string;
  /**
   * The JSON Schema of the answer, for a provider that can hold a model to one. The instructions have it too, so nothing
   * is lost where that cannot be.
   */
  readonly schema?: Readonly<Record<string, unknown>>;
}
export interface Asked extends Aside {
  /** Why it did not answer, for a person. What it took until then was paid for all the same. */
  readonly problem?: string;
}

/** An agent at work, or ready for it, until the scope closes. That is no stop: it goes on when it is opened again. */
export interface EngineSession {
  /** Those of `unsure` that it has. Messages among them are not submitted again. */
  readonly held: ReadonlySet<string>;
  /**
   * For the agent's next step on, and called before the first message. `later` means that it needs the session to be
   * opened again, and that it goes on as before until then. The same settings again are always `now`.
   */
  readonly configure: (settings: SessionSettings) => Effect.Effect<"now" | "later", EngineFailed>;
  /** Replaces the toolsets, for the agent's next step on. A call that runs is not disturbed. */
  readonly offer: (toolsets: ReadonlyArray<Toolset>) => Effect.Effect<void>;
  /** Answers once the message cannot be lost: it was told as taken, or the engine keeps it. */
  readonly submit: (message: NewMessage) => Effect.Effect<void, EngineFailed>;
  /** Waits for the agent to have nothing to do. */
  readonly settled: Effect.Effect<void, EngineFailed>;
  /** Ends what goes on, and gives back all messages that were not taken yet, each with an event. */
  readonly stop: Effect.Effect<void, EngineFailed>;
  /**
   * Begins no further step for as long as it is open, and answers once closing it loses nothing: what the model was
   * saying is told, and so is what calls came to that are not `resumable`. An engine without it is cut off, after `callsEnd`.
   */
  readonly pause?: Effect.Effect<void, EngineFailed>;
  /**
   * For an engine without `pause`: answers once no call runs that nobody could go on with, and the agent has what those
   * came to. None begins after that. All else goes on until the session closes.
   */
  readonly callsEnd?: Effect.Effect<void, EngineFailed>;
  /**
   * Goes on with a turn that `pause` has left between two steps, or that went on without Loft, if the engine does not by
   * itself. Answers whether it was so: if not, nothing has changed, and the agent is told of the restart.
   */
  readonly carryOn?: Effect.Effect<boolean, EngineFailed>;
  /**
   * Makes a summary take the place of what was said, and tells the model what a person wants kept in it, if they said so.
   * It is there exactly if the engine `can.compact`.
   */
  readonly compact?: (keep?: string) => Effect.Effect<void, EngineFailed>;
  /**
   * Asks the model something about all that was said, while the agent rests. It is asked as the next message would be,
   * with the same beginning, tools and settings, so that the provider reads what it keeps. No tool runs, and neither the
   * question nor the answer becomes a part of the conversation.
   */
  readonly aside?: (question: string) => Effect.Effect<Aside, EngineFailed>;
  /**
   * Hands over results of calls that a process before this one made, and goes on with them; the engine tells them as
   * items. Answers whether it could: if not, nothing has changed, and the agent hears of them in a message.
   */
  readonly finish?: (results: ReadonlyArray<LateResult>) => Effect.Effect<boolean, EngineFailed>;
}

/** A model that the engine has itself. */
export type EngineModel = Omit<Model, "engine" | "facts"> & { readonly facts?: ModelFacts };

export interface Engine {
  readonly id: EngineId;
  readonly name: string;
  readonly can: {
    /** Takes a message while it works. Otherwise it is submitted once the turn is over. */
    readonly steer: boolean;
    /** Goes on by itself, once it is opened again, with what was cut off. */
    readonly goOn: boolean;
    /**
     * Tells what the model writes into a call as it comes. Otherwise an agent answers people in plain text, and ends its
     * turn with that: in a call, they would see nothing of a long answer until it is whole.
     */
    readonly streamCalls?: boolean;
    /** Sums a conversation up when it is asked to: its sessions have `compact`. */
    readonly compact?: boolean;
  };
  /** Those it speaks: Loft offers it with the models of providers that are spoken to in one of them. */
  readonly protocols: ReadonlyArray<Protocol>;
  /** What can be set of this engine alone, for a form that asks for it. */
  readonly options: Schema.Codec<EngineOptions>;
  /**
   * Which of the levels of a model it can have it work at, where that is not all of them: by the provider's name for the
   * model. People are offered no other on this engine.
   */
  readonly effortsOf?: (model: string, efforts: ReadonlyArray<Effort>) => ReadonlyArray<Effort>;
  readonly speedsOf?: (model: ModelFacts & { readonly protocol: Protocol }) => ReadonlyArray<Speed>;
  /**
   * For how long it can ask the provider to keep what the model has read, in minutes, the shortest first. People choose
   * where there are several.
   */
  readonly lifetimesOf?: (model: {
    /** The provider's name for it. */
    readonly id: string;
    readonly protocol: Protocol;
    readonly baseUrl: string;
  }) => ReadonlyArray<number>;
  /** Those it has beside the ones of providers, such as a stand-in for a model. */
  readonly models: Effect.Effect<ReadonlyArray<EngineModel>>;
  /** One process has a session open at a time: Loft's lease sees to it. */
  readonly open: (
    options: OpenOptions,
  ) => Effect.Effect<EngineSession, EngineFailed | SessionLost | LeaseLost, Scope.Scope>;
  /**
   * Asks a model once, without a session. Without it one is opened for the question. Who stops waiting stops the model.
   */
  readonly ask?: (question: EngineQuestion) => Effect.Effect<Asked, EngineFailed>;
  /** Deletes all that the engine keeps of a session, which nobody has open. */
  readonly forget: (native: string) => Effect.Effect<void, EngineFailed>;
}
