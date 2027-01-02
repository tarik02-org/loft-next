import { CallId } from "@loft/domain/CallId";
import { modelIdOf, callCost } from "@loft/domain/Model";
import type { ModelId, Price, Speed } from "@loft/domain/Model";
import type { AssistantMessage, Message, ToolResultMessage } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { CompactionEntry } from "@earendil-works/pi-durable";
import type { EntryRecord, LiveState, StorageWrite } from "@earendil-works/pi-durable";
import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";
import type * as Thread from "@loft/domain/Thread";
import { ToolFacts } from "@loft/domain/ToolFacts";
import { MODEL_GONE } from "@loft/engine/Engine";
import type { EngineEvent, EngineLive, Used } from "@loft/engine/Engine";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isGivenBack, messageOf } from "./requests.ts";

/** What Pi adds to the output of a call that was stopped. */
const ABORTED = /(?:^|\n{1,2})<harness>\n\[error\] Tool \S+ was aborted\n<\/harness>$/;
/** Around a summary, for the model. */
const SUMMARY = /<summary>\n(?<summary>.*)\n<\/summary>$/s;

const textsOf = (content: string | ReadonlyArray<{ readonly type: string }>): ReadonlyArray<string> =>
  typeof content === "string"
    ? [content]
    : content.flatMap((part) => ("text" in part && typeof part.text === "string" ? [part.text] : []));

const assistantItem = (
  message: Pick<AssistantMessage, "content" | "errorMessage" | "stopReason">,
  failing: Counting["failing"] = () => ({}),
): Thread.AssistantItem => ({
  _tag: "Assistant",
  text: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
  // In the place of one that nobody may read there are words of the library.
  thinking: message.content
    .flatMap((part) => (part.type === "thinking" && part.redacted !== true ? [part.thinking] : []))
    .join(""),
  toolCalls: message.content.flatMap((part) =>
    part.type === "toolCall" ? [{ callId: CallId.make(part.id), name: part.name, arguments: part.arguments }] : [],
  ),
  ...(message.stopReason === "aborted"
    ? { error: null, stopped: true, failureKind: "cancelled" }
    : message.errorMessage === undefined
      ? { error: null }
      : {
          error: hasNothingLeft(message.errorMessage) ? nothingLeft(message.errorMessage) : message.errorMessage,
          ...failing(message.errorMessage),
        }),
});

const decodeFacts = Schema.decodeUnknownOption(ToolFacts);

const resultItem = (message: ToolResultMessage): Thread.ToolResultItem => {
  const text = textsOf(message.content).join("\n");
  const stopped = message.isError && ABORTED.test(text);
  return {
    _tag: "ToolResult",
    callId: CallId.make(message.toolCallId),
    name: message.toolName,
    text: stopped ? text.replace(ABORTED, "") : text,
    ...Option.getOrUndefined(decodeFacts(message.details)),
    isError: message.isError,
    ...(stopped ? { stopped } : {}),
  };
};

/** Pi estimates priority by multiplying its normal price again, even if Loft already gave it the faster rate. */
export type Rate = "pi" | Price;
export const rateFor = (price: Price | null, speed: Speed = "normal"): Rate | undefined =>
  price === null ? undefined : speed === "normal" ? "pi" : price;
type Pricing = (id: ModelId) => Rate | undefined;

export const usedBy = (
  { provider, model, usage }: Pick<AssistantMessage, "provider" | "model" | "usage">,
  pricing: Pricing,
): Used => {
  const { input, output, cacheRead, cacheWrite } = usage;
  const context = input + output + cacheRead + cacheWrite;
  const id = modelIdOf(provider, model);
  // Some say themselves what an answer cost.
  const price = pricing(id);
  const cost =
    usage.cost.totalFromProvider === true || price === "pi"
      ? usage.cost.total
      : price === undefined
        ? null
        : callCost(usage, price);
  return {
    models: { [id]: { input, output, cacheRead, cacheWrite, cost } },
    // An answer that failed says nothing of what there was.
    ...(context === 0 ? {} : { context }),
  };
};

export const canRetry = (message: AssistantMessage, kind: Thread.FailureKind | undefined) =>
  kind === undefined ? isRetryableAssistantError(message) : kind === "transient";

export interface Counting {
  readonly pricing: Pricing;
  /** What summaries took since this was asked last. */
  readonly summed: () => Used | undefined;
  /** What an error tells of the provider. */
  readonly failing?: (
    error: string,
  ) => Pick<Thread.AssistantItem, "isUnable" | "limit" | "failureKind" | "retryAfter" | "retriesHandled" | "wentRound">;
}

/** One of Pi's entries as Loft is told of it; nothing for those only Pi needs, such as changes of the prompt. */
function eventOf(
  { id, head, model: [message] = [] }: Pick<EntryRecord, "id" | "head"> & { readonly model?: ReadonlyArray<Message> },
  isCompaction: boolean,
  messageId: string | undefined,
  { pricing, summed, failing }: Counting,
): EngineEvent | undefined {
  const nativeId = String(id);
  if (messageId !== undefined) {
    return { _tag: "Taken", messageId, nativeId };
  }
  switch (message?.role) {
    case "assistant": {
      const content = assistantItem(message, failing);
      const retry = canRetry(message, content.failureKind);
      return {
        _tag: "Item",
        nativeId,
        content: retry ? { ...content, failureKind: "transient", isUnable: true } : content,
        used: usedBy(message, pricing),
      };
    }
    case "toolResult":
      return { _tag: "Item", nativeId, content: resultItem(message) };
    case "user": {
      const text = textsOf(message.content).join("\n");
      if (!isCompaction) {
        return undefined;
      }
      const used = summed();
      return {
        _tag: "Compacted",
        nativeId,
        summary: SUMMARY.exec(text)?.groups?.["summary"] ?? text,
        ...(head === undefined ? {} : { keepsFrom: String(head) }),
        ...(used === undefined ? {} : { used }),
      };
    }
    case "system":
    case undefined:
      return undefined;
  }
}

/** Why a run ended without an answer, where no entry says it. */
const REASONS: Readonly<Record<string, string>> = {
  no_model: MODEL_GONE,
  interrupted: "The server stopped while the model answered.",
  restart_limit: "The server stopped too often while the agent worked on this.",
  faulted: "The agent broke.",
  orphaned: "The agent could not go on with what an earlier version began.",
  turn_limit: "The agent took as many steps as it may in one turn. A message lets it go on.",
};

type Input = Extract<Extract<StorageWrite, { readonly type: "submission" }>["value"], { readonly type: "input" }>;

/** How the run ended that these inputs were in. All of them end together. */
const endOf = (settled: ReadonlyArray<Input>): EngineEvent | undefined => {
  const unanswered = settled.find(({ status, entry }) => status === "unanswered" && entry !== undefined);
  if (unanswered === undefined) {
    return settled.some(({ status }) => status === "done") ? { _tag: "Ended", state: "done" } : undefined;
  }
  if (unanswered.reason === "aborted") {
    return { _tag: "Ended", state: "stopped", failureKind: "cancelled" };
  }
  const reason = REASONS[unanswered.reason ?? ""];
  return {
    _tag: "Ended",
    state: "failed",
    ...(reason === undefined ? {} : { reason }),
    ...(unanswered.reason === "interrupted" ? { isCutOff: true } : {}),
  };
};

const inputsOf = (writes: ReadonlyArray<StorageWrite>) =>
  writes.flatMap((write) => (write.type === "submission" && write.value.type === "input" ? [write.value] : []));

export const boundaryOf = (batches: ReadonlyArray<ReadonlyArray<StorageWrite>>) => {
  const inputs = batches.flatMap(inputsOf);
  return { starts: inputs.some(({ status }) => status === "placed"), ends: endOf(inputs) !== undefined };
};

/**
 * What one batch of Pi's writes means to Loft. An input that was placed says by which entry, so what it was sent as is found by
 * its ID and not by its text.
 */
function eventsOf(writes: ReadonlyArray<StorageWrite>, counting: Counting): ReadonlyArray<EngineEvent> {
  const inputs = inputsOf(writes);
  const messageIds = new Map(
    inputs.map(({ entry, requestId }) => [entry, requestId === undefined ? undefined : messageOf(requestId)]),
  );
  const entries = writes.flatMap((write) => (write.type === "entry" ? [write.value] : []));
  const told = entries
    .toSorted((one, other) => one.id - other.id)
    .flatMap((entry) => {
      const event = eventOf(entry, CompactionEntry.is(entry), messageIds.get(entry.id), counting);
      return event === undefined ? [] : [{ id: entry.id, event }];
    });
  const givenBack = inputs.flatMap((input): ReadonlyArray<EngineEvent> =>
    isGivenBack(input) && input.requestId !== undefined
      ? [{ _tag: "GivenBack", messageId: messageOf(input.requestId) }]
      : [],
  );
  const end = endOf(inputs);
  if (end === undefined) {
    return [...givenBack, ...told.map(({ event }) => event)];
  }
  // What is placed in the same commit after the end belongs to the next run.
  const ended = new Set(
    inputs.flatMap(({ status, entry }) => (status === "placed" || entry === undefined ? [] : [entry])),
  );
  const next = told.findIndex(({ id, event }) => event._tag === "Taken" && !ended.has(id));
  const upTo = next === -1 ? told.length : next;
  return [
    ...givenBack,
    ...told.slice(0, upTo).map(({ event }) => event),
    end,
    ...told.slice(upTo).map(({ event }) => event),
  ];
}

/**
 * Tells what Pi writes as Loft hears of it. A session can be forked after any entry, but one that ends between a call
 * and its result would tell the agent that the call was cut off.
 */
export const makeTranslation = (counting: Counting) => {
  /** The calls without a result. After a restart nobody knows them until the agent speaks again. */
  let waiting: Set<CallId> | undefined;
  const follow = (event: EngineEvent) => {
    if (event._tag === "Taken") {
      waiting = new Set();
    } else if (event._tag === "Item") {
      if (event.content._tag === "Assistant") {
        waiting = new Set(event.content.toolCalls.map(({ callId }) => callId));
      } else {
        waiting?.delete(event.content.callId);
      }
    }
  };
  return (batches: ReadonlyArray<{ readonly writes: ReadonlyArray<StorageWrite> }>): ReadonlyArray<EngineEvent> =>
    batches
      .flatMap(({ writes }) => eventsOf(writes, counting))
      .flatMap((event) => {
        follow(event);
        return "nativeId" in event && waiting?.size === 0
          ? [event, { _tag: "ForkPoint", at: event.nativeId } as const]
          : [event];
      });
};

export function liveOf(state: LiveState | undefined): EngineLive {
  const message = state?.generation?.message;
  return {
    partial: message === undefined ? null : assistantItem(message),
    tools: (state?.tools ?? [])
      .filter((tool) => tool.status !== "done")
      .map(({ callId, name }) => ({ callId: CallId.make(callId), name })),
    // One in the background is only waited for once the conversation has grown further.
    ...(state?.compactions?.some(({ blocking }) => blocking) === true ? { isSummingUp: true as const } : {}),
  };
}
