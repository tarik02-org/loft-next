import { ask } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { EngineSessionId } from "@loft/domain/Engine";
import {
  SAY_TOOL,
  SCRIPT_TOOL,
  SECRET_ARGUMENT,
  secretIn,
  SHOW_TOOL,
  SPOKEN_ARGUMENTS,
  STATUS_TOOL,
} from "@loft/domain/OwnTool";
import { withoutNothing } from "@loft/domain/quietEnd";
import { toAgentsIn } from "@loft/domain/replies";
import { atomically, throughOutages } from "@loft/database/statements";
import type * as Thread from "@loft/domain/Thread";
import type { EngineEvent, EngineLive, Sink } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { ThreadInbox } from "../history/ThreadInbox.ts";
import { mayQuote } from "../search/markdownText.ts";
import { Requests } from "../access/Requests.ts";
import { CredentialCards } from "../credentials/CredentialCards.ts";
import { Attachments } from "../files/Attachments.ts";
import { Folders } from "../folders/Folders.ts";
import { History } from "../history/History.ts";
import { SentCalls } from "../mcp/SentCalls.ts";
import { ProviderHealth } from "../providers/ProviderHealth.ts";
import { Repositories } from "../repositories/Repositories.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { traceOf } from "../folders/work.ts";
import type { Scripts } from "../scripts/Scripts.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import type { CallNames } from "./callNames.ts";
import { makeHandingOn } from "./handingOn.ts";
import type { Bench } from "./LeftCalls.ts";
import { NOTHING_LIVE } from "./LiveThreads.ts";
import { Measuring } from "./Measuring.ts";

/**
 * Whether something that was live is over, and so an item by now. An engine may record it in a transaction that ends only
 * after a piece that came meanwhile, so that alone does not tell when it can be read.
 */
const hasEnded = (before: EngineLive, { partial, tools }: EngineLive): boolean =>
  (before.partial !== null && (partial === null || partial.text.length < before.partial.text.length)) ||
  before.tools.some(({ callId }) => !tools.some((tool) => tool.callId === callId));

/** Without the secrets that its calls hand over to be kept. The engine alone has them, as its model wrote them. */
const withoutSecrets = <Content extends Thread.ItemContent>(content: Content): Content =>
  content._tag === "Assistant" &&
  content.toolCalls.some(({ name, arguments: given }) => secretIn(name, given) !== undefined)
    ? {
        ...content,
        toolCalls: content.toolCalls.map((call) =>
          secretIn(call.name, call.arguments) === undefined
            ? call
            : { ...call, arguments: { ...call.arguments, [SECRET_ARGUMENT]: "***" } },
        ),
      }
    : content;

/**
 * What an agent says with a call is what it says, as any other: it is read, found and quoted as that. At work it is so
 * only once it is whole, as nobody can tell a secret by its half.
 */
const withSpoken = <Content extends Thread.ItemContent>(
  content: Content,
  isWhole: boolean,
  hide: (text: string) => string,
): Content => {
  const spoken =
    content._tag === "Assistant"
      ? content.toolCalls.flatMap(({ name, arguments: given }) => {
          const text = given[SPOKEN_ARGUMENTS.get(name) ?? ""];
          if (typeof text !== "string") {
            return [];
          }
          return name !== SAY_TOOL ? [text] : isWhole ? [hide(text)] : [];
        })
      : [];
  return content._tag !== "Assistant" || spoken.length === 0
    ? content
    : {
        ...content,
        text: [content.text, ...spoken].filter((text) => text.trim() !== "").join("\n\n"),
        toolCalls: content.toolCalls.map((call) => {
          const argument = SPOKEN_ARGUMENTS.get(call.name);
          return argument === undefined ? call : { ...call, arguments: Struct.omit(call.arguments, [argument]) };
        }),
      };
};
/** What an agent had said with a call that was cut off, and so never ran. */
const cutOffIn = (content: Thread.ItemContent) =>
  content._tag === "Assistant" && (content.stopped === true || content.error !== null)
    ? content.toolCalls.filter(({ name }) => name === STATUS_TOOL)
    : [];
/** What was cut off may end with a part of the mark, as what is still being written. */
const asKept = <Content extends Thread.ItemContent>(
  given: Content,
  isWhole: boolean,
  hide: (text: string) => string,
): Content => {
  const content = withSpoken(withoutSecrets(given), isWhole, hide);
  if (content._tag !== "Assistant") {
    return content;
  }
  const isEnded = isWhole && content.stopped !== true;
  const answer = withoutNothing(content, isEnded);
  const toAgents = toAgentsIn(answer.text, isEnded);
  const cutOff = new Set(cutOffIn(content).map(({ callId }) => callId));
  const toolCalls = answer.toolCalls.filter(({ callId }) => !cutOff.has(callId));
  return { ...content, ...answer, toolCalls, ...(toAgents === undefined ? {} : { toAgents }) };
};

/** What a call had printed until it was stopped, as people had it in sight. Some engines do not say it. */
const withPrinted = (content: Thread.ToolResultItem, { printedBy }: Pick<Bench, "printedBy">): Thread.ToolResultItem =>
  content.stopped === true && content.text.trim() === ""
    ? { ...content, text: printedBy(content.callId).trimEnd() }
    : content;

const asShown = (live: EngineLive, hide: (text: string) => string): EngineLive => ({
  ...live,
  partial: live.partial === null ? null : asKept(live.partial, false, hide),
});

/** How what engines tell of their sessions comes into the history of threads, with what only Loft knows of it. */
export const makeRecording = Effect.fn("makeRecording")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const attachments = yield* Attachments;
  const credentialCards = yield* CredentialCards;
  const events = yield* ThreadEvents;
  const folders = yield* Folders;
  const history = yield* History;
  const sentCalls = yield* SentCalls;
  const repositories = yield* Repositories;
  const health = yield* ProviderHealth;
  const requests = yield* Requests;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const { hide } = yield* KnownSecrets;
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof makeHandingOn>>>();
  const { measured } = yield* Measuring;

  /** What the engine does not know of a result: what files the call saved, what it showed, and what a script's calls got. */
  const completed = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    content: Thread.ToolResultItem,
    scripts: Scripts,
  ) {
    const isScript = content.name === SCRIPT_TOOL;
    const { calls, emitted = [], preview } = (isScript ? yield* scripts.ended(content.callId) : undefined) ?? {};
    if (isScript) {
      yield* ask(inbox.letGoOf(id, content.callId, content.stopped === true));
    }
    // One that ended by itself has it in its result. Some engines give the agent what was printed until a stop.
    const lost =
      content.stopped === true && content.left === undefined
        ? emitted.map(({ text }) => text).filter((text) => !content.text.includes(text))
        : [];
    if (lost.length > 0) {
      yield* threads.tellLater(id, content, lost);
    }
    // A call that ran again after a restart may have ended without a look at what it had asked.
    yield* requests.callEnded(id, content.callId);
    const outputs = yield* sentCalls.outputs({ threadId: id, callId: content.callId });
    yield* sentCalls.ended({ threadId: id, callId: content.callId });
    const saved = yield* attachments.savedBy(id, content.callId);
    const seen = yield* attachments.seenBy(id, content.callId);
    const images = seen.get(content.callId);
    const cards =
      isScript || content.name === SHOW_TOOL
        ? yield* credentialCards.ofCall({ threadId: id, callId: content.callId })
        : [];
    return {
      ...content,
      ...(saved.length === 0 ? {} : { attachments: saved }),
      ...(cards.length === 0 ? {} : { cards }),
      ...(images === undefined ? {} : { images }),
      ...(calls === undefined
        ? {}
        : {
            calls: calls.map((call) => {
              const [output, shown] = [outputs.get(call.callId), seen.get(call.callId)];
              return Object.assign(
                {},
                call,
                output === undefined || preview === undefined ? {} : { output: preview(output) },
                shown === undefined ? {} : { images: shown },
              );
            }),
          }),
    };
  });

  /** What an agent says, with what it quotes. The engine keeps the links as its model wrote them. */
  const withQuotations = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "projectId">,
    content: Thread.AssistantItem,
  ) {
    if (!mayQuote(content.text)) {
      return content;
    }
    const { quoting } = yield* Effect.provideContext(makeHandingOn(thread), context);
    const { text, citations } = yield* quoting(content.text, { threadId: thread.id });
    return { ...content, text, ...(citations.length === 0 ? {} : { citations }) };
  });

  /** Finds the repositories an agent works in by what it did, once that is done: it may have cloned one. */
  const noticing = (thread: Pick<Thread.Thread, "id" | "projectId">) => {
    const calls = new Map<CallId, Thread.ToolCall>();
    return Effect.fnUntraced(function* (content: Thread.AssistantItem | Thread.ToolResultItem) {
      if (content._tag === "Assistant") {
        if (content.toolCalls.length > 0 && content.error === null && !content.stopped) {
          yield* health.answered(thread.id);
        }
        for (const call of content.toolCalls) {
          calls.set(call.callId, call);
        }
      }
      if (content._tag === "ToolResult") {
        const call = calls.get(content.callId);
        const trace = call === undefined ? undefined : traceOf(call);
        if (trace !== undefined) {
          yield* repositories.notice(thread.projectId, yield* folders.placed(thread, trace));
        }
        // Not before, as this is done again where the database was away.
        calls.delete(content.callId);
      }
    });
  };

  /** Where an engine tells of one of its sessions. */
  const sinkOf = (
    id: Thread.ThreadId,
    record: ReturnType<typeof recordOf>,
    guard: Sink["inTransaction"]["guard"],
    names: CallNames,
    show: (live: EngineLive) => Effect.Effect<void>,
    aroundTurn: NonNullable<Sink["inTransaction"]["aroundTurn"]> = (_, commit) => commit,
  ): Sink => {
    let last: EngineLive = NOTHING_LIVE;
    let isRecorded = false;
    const recordAndSay = (told: ReadonlyArray<EngineEvent>) =>
      Effect.tap(record(told), () =>
        Effect.sync(() => {
          isRecorded = true;
        }),
      );
    return {
      record: (told) =>
        aroundTurn(
          { starts: told.some((one) => one._tag === "Taken"), ends: told.some((one) => one._tag === "Ended") },
          throughOutages(
            Effect.andThen(guard, recordAndSay(told)).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql)),
          ),
        ),
      inTransaction: { guard, record: recordAndSay, aroundTurn },
      live: (live) =>
        Effect.suspend(() => {
          // Whoever follows the thread reads it again for this, so not for every word. It is only for the order, so that an
          // item is there before its live text goes. An item that never was live may be committed after this: the database
          // tells of it then, as each one moves `last_position` of its thread (`watchedTables.ts`).
          const isStored = isRecorded || hasEnded(last, live);
          isRecorded = false;
          last = live;
          return Effect.andThen(
            isStored ? events.publish({ _tag: "Stored", threadId: id }) : Effect.void,
            show(asShown(names.live(live), hide)),
          );
        }),
      measured: (work) => measured(id, work),
    };
  };

  const recordOf = (
    thread: Pick<Thread.Thread, "id" | "projectId">,
    sessionId: EngineSessionId,
    notice: ReturnType<typeof noticing>,
    names: CallNames,
    {
      scripts,
      calls,
      givenBack,
    }: { readonly scripts: Scripts; readonly calls: Bench; readonly givenBack: Set<string> },
  ) => {
    const { id } = thread;
    return Effect.fnUntraced(function* (told: ReadonlyArray<EngineEvent>) {
      for (const event of told) {
        if (event._tag === "GivenBack") {
          // Before it is written: whoever hands it over just now writes that the engine has it, and looks here after that.
          givenBack.add(event.messageId);
        }
      }
      const whole: Array<EngineEvent> = [];
      for (const event of told.map(names.event)) {
        if (event._tag !== "Item") {
          whole.push(event);
          continue;
        }
        const content = asKept(event.content, true, hide);
        if (content._tag === "Assistant" && content.stopped === true && content.text !== "") {
          // The harness leaves such a call out of what its model reads.
          yield* Effect.forEach(cutOffIn(event.content), (call) => threads.cutOffLater(id, call, content.text));
        }
        const left = content._tag === "ToolResult" ? calls.toldOf(content.callId) : undefined;
        if (content._tag === "ToolResult" && left !== undefined) {
          // The call goes on, or never began.
          whole.push({ ...event, content: { ...content, left } });
          continue;
        }
        yield* notice(content);
        const late = content._tag === "ToolResult" ? calls.lateOf(content.callId) : undefined;
        if (content._tag === "ToolResult" && content.stopped === true && late !== undefined) {
          yield* threads.outcomeLater(id, content, late);
        }
        whole.push({
          ...event,
          content:
            content._tag === "ToolResult"
              ? yield* completed(id, withPrinted(content, calls), scripts)
              : yield* withQuotations(thread, content),
        });
      }
      yield* history.record(sessionId, whole);
      calls.follow(whole);
    });
  };

  return { completed, noticing, recordOf, sinkOf };
});
export type Recording = Effect.Success<ReturnType<typeof makeRecording>>;
