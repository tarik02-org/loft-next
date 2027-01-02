import { throughOutages } from "@loft/database/statements";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { Engine, EngineEvent, EngineSession, LateResult, LeaseLost } from "@loft/engine/Engine";
import { answerOf, CUT_OFF } from "@loft/engine/Tool";
import type { Tool, Toolset } from "@loft/engine/Tool";
import type * as Thread from "@loft/domain/Thread";
import { SPOKEN_ARGUMENTS } from "@loft/domain/OwnTool";
import { factsOf } from "@loft/domain/ToolFacts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { EngineSessions } from "../engines/EngineSessions.ts";
import { History } from "../history/History.ts";
import type { OpenTurn } from "../history/History.ts";
import { boundaryOf, renderMessage } from "../history/render/message.ts";
import { isAfterEnd, STOPPED_AGAIN } from "../history/stoppedAgain.ts";
import { Threads } from "../threads/Threads.ts";
import { beginsTurn, pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { cutsIn, isEmpty } from "./LeftCalls.ts";
import type { Bench } from "./LeftCalls.ts";

/** How often an agent is asked to go on with the same turn: something in it may be what stops the server. */
const MOST_RESTARTS = 3;

/** Whether the agent has got any further since it was last asked to go on after a server's end, if it ever was. */
const hasGotFurther = ({ items }: OpenTurn) => {
  const last = items.findLastIndex(({ content }) => content._tag === "Restart");
  const since = items.slice(last + 1);
  return (
    !isAfterEnd(items[last]?.content) ||
    since.some(
      ({ content }) => content._tag === "ToolResult" || (content._tag === "Assistant" && content.error === null),
    )
  );
};

/** The calls of a turn, each with its result if it has one. */
const callsOf = ({ items }: OpenTurn) => {
  const results = new Map(
    items.flatMap((item) => (item.content._tag === "ToolResult" ? [[item.content.callId, item] as const] : [])),
  );
  return items.flatMap(({ content }) =>
    content._tag === "Assistant" ? content.toolCalls.map((call) => ({ call, result: results.get(call.callId) })) : [],
  );
};

interface Recovery {
  readonly turn: OpenTurn;
  readonly session: Pick<EngineSession, "carryOn" | "held" | "finish">;
  readonly tools: () => ReadonlyArray<Tool | Toolset>;
  /** Whether a person has stopped it, and not the server's end. */
  readonly isStopped: () => boolean;
  readonly record: (events: ReadonlyArray<EngineEvent>) => Effect.Effect<void, LeaseLost>;
  /** Sends the agent a message, once for a key. */
  readonly ask: (restart: Omit<Thread.RestartItem, "_tag">, key: string) => Effect.Effect<void>;
}

/**
 * Goes on with a turn that the server's end cut off, on an engine that does not by itself. Loft's own calls go on under
 * their IDs, as they would anywhere, and the agent gets what they come to: as their results, if the engine can still
 * take those, or else in a message.
 */
const recover = Effect.fn("recover")(function* ({ turn, session, tools, isStopped, record, ask }: Recovery) {
  const restarts = turn.items.filter(({ content }) => content._tag === "Restart").length;
  const calls = callsOf(turn);
  const isGivenUp = restarts >= MOST_RESTARTS || !hasGotFurther(turn);

  const toolOf = ({ name }: Pick<Thread.ToolCall, "name">) =>
    tools()
      .flatMap((one) => ("tools" in one ? one.tools : [one]))
      .find((one) => one.name === name);
  const goOn = Effect.fnUntraced(function* (call: Thread.ToolCall) {
    const { callId, name, arguments: input } = call;
    const tool = toolOf(call);
    if (isGivenUp || tool?.resumable !== true) {
      return { callId, name, output: { text: CUT_OFF }, isError: true };
    }
    // What an agent says with a call is beside it, and not in it any more: `recording.ts`.
    const spoken = SPOKEN_ARGUMENTS.get(name);
    const given = spoken === undefined ? input : { [spoken]: "It is said above", ...input };
    const answered = yield* answerOf(tool, given, { callId, output: () => {}, resumes: () => !isStopped() });
    return { callId, name, ...answered };
  });
  // The engine had them one after another, but for neighbors that only look: the second may need what the first one does.
  const late: Array<LateResult> = [];
  let beside: Array<Thread.ToolCall> = [];
  const goOnBeside = Effect.gen(function* () {
    late.push(...(yield* Effect.forEach(beside, goOn, { concurrency: "unbounded" })));
    beside = [];
  });
  for (const { call } of calls.filter(({ result }) => result === undefined)) {
    const isLook = toolOf(call)?.readOnly === true;
    yield* isLook ? Effect.void : goOnBeside;
    beside.push(call);
    yield* isLook ? Effect.void : goOnBeside;
  }
  yield* goOnBeside;
  if (!isGivenUp && late.length === 0 && (yield* session.carryOn ?? Effect.succeed(false))) {
    return;
  }
  if (!isGivenUp && late.length > 0 && session.finish !== undefined && (yield* session.finish(late))) {
    return;
  }
  yield* record([
    ...late.map(({ callId, name, output, isError }): EngineEvent => ({
      _tag: "Item",
      nativeId: `late:${callId}`,
      content: { _tag: "ToolResult", callId, name, text: output.text, ...factsOf(output), isError },
    })),
    ...(isGivenUp
      ? [
          {
            _tag: "Ended",
            state: "failed",
            reason: STOPPED_AGAIN,
          } as const,
        ]
      : []),
  ]);
  if (isGivenUp) {
    return;
  }
  const isLost = (id: string | null) => id !== null && !session.held.has(id);
  yield* ask(
    {
      calls: [
        ...calls.flatMap(({ result }) =>
          result?.content._tag === "ToolResult" && isLost(result.nativeId) ? [result.content] : [],
        ),
        ...late.map(({ name, output, isError }) => ({ name, text: output.text, isError })),
      ].map(({ name, text, isError }) => ({ name, text, isError })),
      said: turn.items.flatMap(({ content, messageId }) =>
        messageId !== null &&
        isLost(messageId) &&
        (content._tag === "User" ||
          content._tag === "Report" ||
          content._tag === "Outcome" ||
          (content._tag === "Wake" && content.happenings.length > 0))
          ? [renderMessage(content, { boundary: boundaryOf(messageId), inbox: messageId, paths: new Map() })]
          : [],
      ),
    },
    `restart:${turn.key}:${restarts}`,
  );
});

interface RecoveryOptions extends Pick<Recovery, "tools" | "record"> {
  readonly threadId: Thread.ThreadId;
  readonly sessionId: EngineSessionId;
  readonly engine: Pick<Engine, "can">;
  readonly session: Recovery["session"];
  /** Whether an earlier process may have begun a call. */
  readonly hasBegun: boolean;
  /** Has the calls that a message cuts go on without the agent. */
  readonly heard: Bench["heard"];
}

/** What an earlier process left of a turn, for a session that was just opened. */
export const makeRecovery = Effect.fnUntraced(function* ({
  threadId,
  sessionId,
  engine: { can },
  session,
  hasBegun,
  tools,
  record,
  heard,
}: RecoveryOptions) {
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const engineSessions = yield* EngineSessions;
  /** Until those calls have ended, and the agent can be told anything. */
  let isRecovering = can.steer && !can.goOn && hasBegun;
  const stopped = yield* Deferred.make<void>();

  /** Goes on once with what is left, if the engine does not. What comes of it is kept, so it is no outage. */
  const recovery = yield* Effect.cached(
    Effect.gen(function* () {
      const turn = can.goOn ? undefined : yield* throughOutages(history.openTurn(threadId));
      if (turn === undefined) {
        return;
      }
      if (turn.items.some(({ messageId }) => messageId !== null && !session.held.has(messageId))) {
        yield* throughOutages(engineSessions.tellAgain(sessionId));
      }
      const end = record([{ _tag: "Ended", state: "stopped" }]);
      if (Deferred.isDoneUnsafe(stopped)) {
        return yield* end;
      }
      yield* Effect.raceFirst(
        recover({
          turn,
          session,
          tools,
          isStopped: () => Deferred.isDoneUnsafe(stopped),
          record,
          ask: (restart, key) =>
            throughOutages(Effect.orDie(threads.enqueue(threadId, { source: "restart", restart, key }))),
        }),
        Effect.andThen(Deferred.await(stopped), end),
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          isRecovering = false;
        }),
      ),
    ),
  );
  return {
    recovery,
    /** Loft waits for those calls, and not the engine: so a message is heard before the engine has it. */
    hurry: Effect.gen(function* () {
      for (const waiting of isRecovering ? yield* pending(inbox, threadId) : []) {
        // Others may still not go with this turn, or say nothing to the agent.
        if (cutsIn(waiting.message) || (beginsTurn(waiting) && !isEmpty(waiting.message))) {
          yield* heard(waiting);
        }
      }
    }),
    /** A person stops the agent, and with it what is left. */
    stop: Effect.asVoid(Deferred.succeed(stopped, undefined)),
  };
});
