import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";
import type { EngineEvent, Work } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";

import type { Account } from "./Place.ts";
import { makeAnswerBuffer } from "./answerBuffer.ts";
import { failureOf, reasonOf } from "./failures.ts";
import type { Trouble } from "./failures.ts";
import { isUnanswered, keptIn } from "./said.ts";
import type { Assistant, Compacted, Counted, Kept, Result, Said, Streamed, User } from "./said.ts";
import { HOUR, makeUsageLedger } from "./usageLedger.ts";
import type { LedgerOptions } from "./usageLedger.ts";

// Tells Loft what the program says, and what the SDK has kept when nobody could be told any more. Both have the same
// names for the same things, so what is told twice is written once.

/** The program puts these around what it says itself in the place of a tool. */
const TOOL_ERROR = /^<tool_use_error>(?<text>.*)<\/tool_use_error>$/s;
/** How it tells the model of a call that a person stopped. */
const STOPPED =
  /^(?:The user doesn't want to proceed with this tool use|The tool call was interrupted before a result)/;
/** Around a summary, for the model: there is a path to a file of the program too, which nobody can read. */
const SUMMARY = /\nSummary:\n(?<summary>.*?)(?:\n\nIf you need specific details from before compaction.*)?$/s;

type Block = User["message"]["content"][number];
const textOf = (parts: Extract<Block, { readonly type: "tool_result" }>["content"] = []): string => {
  const text = parts
    // An image is followed by the path that the program has written it to.
    .flatMap((part, index) => (part.text === undefined || parts[index - 1]?.type === "image" ? [] : [part.text]))
    .join("\n");
  return TOOL_ERROR.exec(text)?.groups?.["text"] ?? text;
};

interface TranslationOptions extends LedgerOptions {
  /** Loft's IDs of messages, by those the program knows. */
  readonly messageOf: (uuid: string) => string | undefined;
  /** What Loft's own tool has answered a call with: the program may have changed it for the model. */
  readonly answered?: (callId: CallId) => Answered | undefined;
  /** Whose limits and sign-in it is, for what went wrong; nothing with the key of a provider. */
  readonly account?: Account | undefined;
}
const summaryOf = (text: string): string => SUMMARY.exec(text)?.groups?.["summary"] ?? text;

/** What a line that has a summary says. */
export const summaryIn = (line: unknown): string | undefined => {
  const kept = keptIn(line);
  return kept?.type === "user"
    ? summaryOf(kept.message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n"))
    : undefined;
};

/** What Loft is told of a line, with what was measured of a request that is over by it. */
interface Told {
  readonly events: ReadonlyArray<EngineEvent>;
  readonly work?: Work;
}
const NOTHING_TOLD: Told = { events: [] };

const tokensIn = ({ written, ...tokens }: Partial<Counted> = {}) => ({
  ...tokens,
  ...(typeof written?.ephemeral_1h_input_tokens === "number" ? { forHour: written.ephemeral_1h_input_tokens } : {}),
});
/** For how long the provider keeps what the request has read and written, in milliseconds, if it says so. */
const keepsIn = ({ written }: Partial<Counted>): number | undefined =>
  (written?.ephemeral_1h_input_tokens ?? 0) > 0
    ? HOUR
    : (written?.ephemeral_5m_input_tokens ?? 0) > 0
      ? HOUR / 12
      : undefined;

const keptBy = ({ compact_metadata: about }: Compacted): ReadonlyArray<string> =>
  about?.preserved_messages?.uuids ?? [];

export const makeTranslation = ({
  messageOf,
  answered = () => undefined,
  account,
  ...counting
}: TranslationOptions) => {
  const answer = makeAnswerBuffer();
  const ledger = makeUsageLedger(counting);
  let trouble: Trouble | undefined;
  /** When a limit that is reached is reset, in seconds since the epoch. */
  let resetsAt: number | undefined;
  /** Set once a summary comes next, with the lines that the program keeps beside it. */
  let kept: ReadonlyArray<string> | undefined;
  /** By their names, what Loft was told in this process. An answer has several lines, and the name of the last one. */
  const known = new Set<string>();

  const item = (nativeId: string, content: Thread.AssistantItem | Thread.ToolResultItem): EngineEvent => {
    known.add(nativeId);
    return { _tag: "Item", nativeId, content, ...ledger.paid() };
  };

  type Finished = ReturnType<typeof answer.finish>;
  const itemsOf = (finished: Finished) => finished.map(({ uuid, content }) => item(uuid, content));

  const assistant = (line: Assistant): ReadonlyArray<EngineEvent> => {
    if (isUnanswered(line)) {
      return [];
    }
    if (line.error === undefined) {
      return itemsOf(answer.line(line));
    }
    const texts = line.message.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    trouble = { kind: line.error, status: trouble?.status ?? null, detail: texts.join("\n") };
    return [];
  };

  const user = ({ uuid = "", message }: User): ReadonlyArray<EngineEvent> => {
    const messageId = messageOf(uuid);
    if (messageId !== undefined) {
      known.add(uuid);
      return [{ _tag: "Taken", messageId, nativeId: uuid }];
    }
    const blocks = message.content;
    if (kept !== undefined) {
      const keepsFrom = kept.find((name) => known.has(name)) ?? kept[0];
      kept = undefined;
      const text = blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
      const summary = summaryOf(text);
      return [
        {
          _tag: "Compacted",
          nativeId: uuid,
          summary,
          ...(keepsFrom === undefined ? {} : { keepsFrom }),
          ...ledger.paid(),
        },
      ];
    }
    const results = blocks.flatMap((block) => (block.type === "tool_result" ? [block] : []));
    return results.map(({ tool_use_id: id, content, is_error: isError = false }, index) => {
      const callId = CallId.make(id);
      const own = answered(callId);
      const text = own?.output.text ?? textOf(content);
      const isStopped = own === undefined && isError && STOPPED.test(text);
      return item(index === 0 ? uuid : `${uuid}/${index}`, {
        _tag: "ToolResult",
        callId,
        name: answer.resultOf(callId),
        text: isStopped ? "" : text,
        ...(own === undefined ? {} : factsOf(own.output)),
        isError: own?.isError ?? isError,
        ...(isStopped ? { stopped: true as const } : {}),
      });
    });
  };

  const streamed = ({ event }: Streamed): Told => {
    switch (event.type) {
      case "message_start":
        answer.beginsAnew();
        ledger.asked(tokensIn(event.message.usage), keepsIn(event.message.usage));
        return NOTHING_TOLD;
      case "content_block_start":
        answer.blockBegins(event.content_block);
        return NOTHING_TOLD;
      case "content_block_delta":
        answer.grows({
          text: event.delta.text,
          thinking: event.delta.thinking,
          input: event.delta.partial_json,
        });
        return NOTHING_TOLD;
      case "message_delta":
        ledger.answers(tokensIn(event.usage), event.delta.stop_reason);
        return NOTHING_TOLD;
      case "message_stop": {
        answer.blockEnded();
        const over = ledger.answered();
        return over === undefined
          ? NOTHING_TOLD
          : { work: over.work, events: over.isWhole ? itemsOf(answer.finish()) : [] };
      }
      case "other":
        return NOTHING_TOLD;
    }
  };

  /** Calls that will have no result, as nobody was asked for one: the run may not go on. */
  const notRun = (isStopped: boolean): ReadonlyArray<EngineEvent> =>
    answer.giveUpCalls().map(({ callId, name }) =>
      item(`not-run:${callId}`, {
        _tag: "ToolResult",
        callId,
        name,
        text: isStopped ? "" : "This was not run.",
        isError: true,
        ...(isStopped ? { stopped: true as const } : {}),
      }),
    );

  const end = (result: Pick<Result, "subtype" | "is_error"> & Partial<Result>, isStopped: boolean) => {
    if (result.modelUsage !== undefined) {
      ledger.total(result.modelUsage);
    }
    const told = [...itemsOf(answer.finish(isStopped)), ...notRun(isStopped)];
    const isFailed = result.subtype !== "success" || result.is_error;
    const state = isStopped ? "stopped" : isFailed ? "failed" : "done";
    const failure = failureOf(result, trouble);
    const limit =
      failure.failureKind === "rate_limit" && resetsAt !== undefined ? { limit: { resetsAt: resetsAt * 1000 } } : {};
    const reason =
      state === "failed"
        ? { reason: reasonOf(result, trouble, account), ...limit, ...failure }
        : isStopped
          ? { failureKind: "cancelled" as const }
          : {};
    trouble = undefined;
    resetsAt = undefined;
    ledger.turnEnded();
    return { told, ended: (): EngineEvent => ({ _tag: "Ended", state, ...reason, ...ledger.paid() }) };
  };

  return {
    /** What anything means but the end of a turn. */
    said: (message: Exclude<Said, Result>): Told => {
      switch (message.type) {
        case "assistant":
          return { events: assistant(message) };
        case "user":
          return { events: user(message) };
        case "stream_event":
          return streamed(message);
        case "system":
          if (message.subtype === "compact_boundary") {
            kept = keptBy(message);
            ledger.summedUp(message.compact_metadata?.post_tokens);
          } else if (message.subtype === "model_fallback") {
            ledger.fallsBackTo(message.fallback_model);
          } else if (message.subtype === "api_retry") {
            trouble = { kind: message.error, status: message.error_status, detail: "" };
            resetsAt = message.usage_limit?.resets_at ?? resetsAt;
          }
          return NOTHING_TOLD;
        case "rate_limit_event": {
          const { status, resetsAt: at } = message.rate_limit_info;
          resetsAt = status === "rejected" ? at : undefined;
          return NOTHING_TOLD;
        }
        case "command_lifecycle":
          return NOTHING_TOLD;
      }
    },
    /** What lines mean that were kept, all that there are of an open turn. */
    kept: (entries: ReadonlyArray<Kept>): { readonly told: ReadonlyArray<EngineEvent>; readonly isDone: boolean } => {
      let last: Assistant["message"] | undefined;
      /** Each line of an answer has the tokens of all of it. */
      const count = (): ReadonlyArray<EngineEvent> => {
        if (last?.usage !== undefined) {
          ledger.kept(tokensIn(last.usage));
        }
        last = undefined;
        return itemsOf(answer.finish());
      };
      let isDone = false;
      const told = entries.flatMap((entry) => {
        switch (entry.type) {
          case "assistant": {
            if (isUnanswered(entry)) {
              return count();
            }
            const ended = last?.id === entry.message.id ? [] : count();
            last = entry.message;
            isDone = entry.error === undefined && (entry.message.stop_reason ?? "tool_use") !== "tool_use";
            return [...ended, ...assistant(entry)];
          }
          case "user":
            isDone = false;
            return [...count(), ...user(entry)];
          case "attachment": {
            isDone = false;
            const nativeId = entry.attachment.source_uuid;
            const messageId = messageOf(nativeId);
            return [...count(), ...(messageId === undefined ? [] : [{ _tag: "Taken", messageId, nativeId } as const])];
          }
          case "system":
            kept = keptBy(entry);
            return count();
          case "cost-state":
            return [];
        }
      });
      return { told: [...told, ...count()], isDone };
    },
    end,
    owed: ledger.owed,
    beside: ledger.beside,
    /** An answer that comes in, and is not told yet. */
    partial: answer.partial,
  };
};
