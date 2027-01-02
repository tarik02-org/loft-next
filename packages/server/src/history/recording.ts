import type { EngineSessionId } from "@loft/domain/Engine";
import { providerFailure } from "@loft/engine/Engine";
import type { EngineEvent } from "@loft/engine/Engine";
import * as Thread from "@loft/domain/Thread";
import { writerOf } from "@loft/domain/Speaker";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { isOfOthers } from "./Mark.ts";
import { ItemStore } from "./ItemStore.ts";
import type { NewItem } from "./store.ts";
import { isAfterEnd } from "./stoppedAgain.ts";
import { SessionStore } from "./SessionStore.ts";
import { TellingStore } from "./TellingStore.ts";
import { aroundMessage, canWake, isFromOutside, isNewWord, isThrottled, staysInPlace } from "./throttled.ts";
import { ThreadInbox } from "./ThreadInbox.ts";
import { ThreadStore } from "./ThreadStore.ts";
import { makeTurnCursors } from "./turnCursor.ts";

/** What an agent hears, and what it does. */
const STEPS = ["User", "Report", "Outcome", "Wake", "Restart", "Assistant", "ToolResult"] as const;

const inferredFailure = (reason: string, stopped: boolean, limit: Thread.Limit | undefined) =>
  providerFailure(reason, undefined, stopped ? "cancelled" : limit === undefined ? undefined : "rate_limit");

/** Writes what engines tell: what becomes of each thing that they say. Within a transaction. */
export const makeRecording = Effect.fn("makeRecording")(function* () {
  const threads = yield* ThreadStore;
  const items = yield* ItemStore;
  const cursorOf = yield* makeTurnCursors();
  const sessions = yield* SessionStore;
  const tellings = yield* TellingStore;
  const inbox = yield* ThreadInbox;

  /**
   * Whether the agent goes on by itself where its server ended in the middle of an answer. Once, until it gets any
   * further: a request that ends each server would be paid for again and again. Nor if a person has stopped it: the
   * order for that may be gone before the thread is at rest.
   */
  const goesOnFrom = Effect.fnUntraced(function* (threadId: Thread.ThreadId) {
    const [last] = yield* items.read({ threadId }, { kinds: STEPS, most: { count: 1, from: "end" } });
    return !isAfterEnd(last?.content) && !(yield* threads.hasLeftStop(threadId));
  });

  return Effect.fnUntraced(function* (sessionId: EngineSessionId, events: ReadonlyArray<EngineEvent>) {
    const session = yield* sessions.telling(sessionId);
    if (session === undefined) {
      return yield* Effect.die(new Error("The thread of the session is gone"));
    }
    const { threadId, projectId, branchId } = session;
    const first = yield* threads.takePositions(threadId, 0);
    if (first === undefined) {
      return yield* Effect.die(new Error("The thread is gone"));
    }
    const turn = yield* cursorOf({ threadId, projectId, branchId, sessionId });
    const names = events.flatMap((event) => ("nativeId" in event ? [event.nativeId] : []));
    const known = new Map(yield* tellings.known(sessionId, names));

    /** All is written together at the end, from `first` on. */
    const written: Array<NewItem> = [];
    const next = () => first + written.length;
    const write = (content: Thread.ItemContent, by?: NewItem["by"]) => {
      const position = next();
      written.push({ branchId, position, content, ...(by === undefined ? {} : { by }) });
      return position;
    };
    /** The last thing that the session has told, and where others can take it up. */
    let own = session.last;
    const forkPoints = new Map<number, string>();
    /** Writes an item under the session's name for it, which nothing has yet. */
    const add = (content: Thread.ItemContent, nativeId: string) => {
      own = write(content, { sessionId, nativeId });
      known.set(nativeId, own);
      return own;
    };
    const goesOn =
      events.some((event) => event._tag === "Ended" && event.isCutOff === true) && (yield* goesOnFrom(threadId));
    for (const event of events) {
      if ("nativeId" in event && known.has(event.nativeId)) {
        continue;
      }
      switch (event._tag) {
        case "Opened":
          yield* sessions.setNative(sessionId, event.native);
          break;
        case "Taken": {
          const taken = yield* inbox.take(threadId, event.messageId, next());
          if (taken === undefined) {
            return yield* Effect.die(new Error("An engine took a message that nobody sent"));
          }
          if (!taken.isNew) {
            // It had lost it, and got it again.
            break;
          }
          const { message, instructions } = taken;
          const isSilent = Thread.isSilence(message);
          const isAnswer =
            (message._tag === "Report" && !isOfOthers(taken.ceiling)) || (message._tag === "Outcome" && !isSilent);
          if (instructions !== null) {
            // As the agent has them, and as the note of a handover: before the turn that they are for.
            write(instructions);
            yield* inbox.setInstructions(event.messageId, null);
          }
          const hasBegun = yield* turn.work(next(), isAnswer ? "answer" : isSilent ? "silence" : "other");
          const besides = taken.hasOthers ? yield* inbox.toldWith(event.messageId) : [];
          const { before, after } = aroundMessage(besides);
          for (const note of before) {
            yield* inbox.place(note.id, write(note.message));
          }
          if (before.length > 0 || instructions !== null) {
            yield* inbox.place(event.messageId, next());
          }
          add(message, event.nativeId);
          if (isFromOutside(message) || (hasBegun && isThrottled(message) && canWake(message))) {
            // One that was to go with a turn may come just as that ends. A program that writes into turns that go on has
            // the agent work for it too.
            yield* inbox.setWoke(event.messageId, yield* Clock.currentTimeMillis);
          }
          for (const beside of after) {
            yield* inbox.place(beside.id, write(beside.message));
          }
          const all = [taken, ...besides];
          const said = all.map((one) => ({ ceiling: one.ceiling, isNewWord: isNewWord(one.message) }));
          const isElsewhere = hasBegun && !isAnswer && !all.every(staysInPlace);
          turn.hear(said, message._tag === "User" && writerOf(message) === "person", isElsewhere);
          break;
        }
        case "GivenBack":
          yield* inbox.giveBack(threadId, event.messageId);
          break;
        case "Item": {
          yield* turn.work(next(), "other");
          const { content, nativeId } = event;
          if (goesOn && content._tag === "Assistant" && content.stopped === true) {
            // The model does not know it, and writes all of the answer anew.
            yield* turn.use(event.used);
            break;
          }
          if (content._tag === "Assistant" && content.error !== null && content.failureKind === undefined) {
            const failure = inferredFailure(content.error, content.stopped === true, content.limit);
            add({ ...content, ...failure }, nativeId);
          } else {
            add(content, nativeId);
          }
          yield* turn.use(event.used);
          break;
        }
        case "Compacted": {
          // It may be an item of the session, or of one that it took up.
          const keepsFrom =
            event.keepsFrom === undefined
              ? undefined
              : (known.get(event.keepsFrom) ?? (yield* tellings.placeOf(sessionId, branchId, event.keepsFrom)));
          add(
            { _tag: "Compaction", summary: event.summary, ...(keepsFrom === undefined ? {} : { keepsFrom }) },
            event.nativeId,
          );
          yield* turn.use(event.used);
          break;
        }
        case "ForkPoint":
          forkPoints.set(own, event.at);
          break;
        case "Ended": {
          const { state, reason, limit, isUnable, failureKind, retryAfter, used } = event;
          if (!turn.isRunning()) {
            break;
          }
          yield* turn.use(used);
          if (reason !== undefined) {
            write({
              _tag: "Failure",
              text: reason,
              ...(failureKind === undefined ? inferredFailure(reason, state === "stopped", limit) : { failureKind }),
              ...(retryAfter === undefined ? {} : { retryAfter }),
              ...(limit === undefined ? {} : { limit }),
              ...(isUnable === undefined ? {} : { isUnable }),
              ...(goesOn ? { goesOn } : {}),
            });
          }
          turn.end(state, next() - 1);
          break;
        }
      }
    }
    yield* turn.save;
    if (written.length > 0) {
      yield* items.add(written);
      yield* threads.takePositions(threadId, written.length);
      yield* sessions.setSeen(sessionId, first + written.length - 1);
    }
    for (const [position, name] of forkPoints) {
      if (position > 0) {
        yield* tellings.addForkPoint(sessionId, branchId, position, name);
      }
    }
    return undefined;
  });
});
