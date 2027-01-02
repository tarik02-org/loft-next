import { partOf } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { TokenId } from "@loft/domain/Auth";
import { NotFound, Rejected } from "@loft/domain/error";
import { hasNothingForPerson, isForAgents } from "@loft/domain/quietEnd";
import { writerOf } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { History } from "../history/History.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { beginsTurn, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { makeSpeaking } from "./speaking.ts";
import type { Threads } from "./Threads.ts";

/** How an agent comes to rest, and goes on with what it had. */
export const makeResting = Effect.fn("makeResting")(function* ({
  unwritten,
  takeOutSpoken,
}: Pick<Effect.Success<ReturnType<typeof makeSpeaking>>, "unwritten" | "takeOutSpoken">) {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const marks = yield* MarkStore;
  const history = yield* History;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { meta, turn } = yield* makeOneThread();
  const { checkThread } = yield* makeModelChoice();
  const { post } = yield* makePosting();
  const projects = yield* Projects;

  const lift = Effect.fnUntraced(function* (id: Thread.ThreadId, asker: TokenId, isLifted: boolean) {
    yield* turn(id);
    const isThere = yield* ask(marks.lift(id, asker, isLifted));
    // Pages hear of it, and what it asks is looked at again.
    yield* isThere ? ask(store.touch(id)) : Effect.void;
    return isThere;
  }, transaction);
  /** Its subagents do a part of the turn. Each by itself, as one of them may tell it something right now. */
  const liftBelow = (id: Thread.ThreadId, asker: TokenId, isLifted: boolean): Effect.Effect<void> =>
    Effect.flatMap(ask(store.children(id)), (children) =>
      Effect.forEach(
        children,
        (child) => Effect.andThen(lift(child.id, asker, isLifted), liftBelow(child.id, asker, isLifted)),
        { discard: true },
      ),
    );

  const goOn: Threads["Service"]["goOn"] = Effect.fn("Threads.goOn")(function* (id, newId, parent) {
    // First, so that of two who ask at once the second one finds it at work.
    yield* turn(id);
    const thread = yield* meta(id);
    const key = newId === undefined ? undefined : `goOn:${newId}`;
    // It was done, and only its answer was lost: what came since is not meant.
    if (key !== undefined && (yield* ask(inbox.has(id, key)))) {
      return undefined;
    }
    const done = key === undefined ? Effect.void : Effect.asVoid(ask(inbox.withhold(id, key)));
    yield* ask(store.cancelResume(id));
    if (thread.queuedAt !== undefined) {
      yield* ask(store.leaveQueue(id, "idle"));
    }
    if (thread.state === "running") {
      return yield* done;
    }
    yield* checkThread(thread);
    const { fitting: waiting } = yield* ask(inbox.waiting(id));
    // What may not begin a turn by itself does not by this either: it is the person's work that is to go on.
    const own = waiting.filter(({ isThrottled: isLater }) => !isLater);
    const [first] = own;
    if (first !== undefined) {
      yield* ask(inbox.letGo(own.map((one) => one.id)));
      if (parent === undefined || thread.state !== "failed") {
        yield* ask(store.stir(id, "goingOn"));
        return yield* done;
      }
    }
    const last = yield* history.lastTurn(id);
    const after =
      last === "stopped" ? "stopped" : last === "failed" || thread.state === "failed" ? "failed" : undefined;
    const held = waiting.filter(({ isHeld }) => isHeld);
    if (after === undefined && held.length > 0) {
      // There is no such work, so these need not wait for the person any more, but only for their time.
      yield* ask(inbox.part(held.map((one) => one.id)));
      return yield* done;
    }
    if (after === undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The agent has nothing to continue with." });
    }
    yield* post(thread, {
      source: "restart",
      restart: {
        calls: [],
        said: [],
        after,
        ...(parent === undefined ? {} : { by: { threadId: parent.threadId, isAwaited: true } }),
      },
      script: parent?.script,
      ...(key === undefined ? {} : { key }),
    });
    // If opening the session failed, let the agent see the original task and the restart in one submission.
    if (first !== undefined && parent !== undefined) {
      const requests = yield* ask(inbox.questions(id));
      const given = requests.flatMap((one) => (one.askedBy === parent.threadId ? [one.id] : []));
      yield* ask(inbox.attachNotes(first.id, given));
    }
    return undefined;
  }, transaction);

  const comeToRest = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    state: "idle" | "failed",
    { isAtRest, woken }: Effect.Success<ReturnType<ThreadStore["Service"]["hold"]>>,
    result?: Thread.Thread["result"],
  ) {
    // Two runs may end with one turn: what the first ended quietly the second one does not tell either.
    const mayEndQuietly = woken !== undefined || isAtRest;
    if (mayEndQuietly && state === "idle" && (yield* hasNothingToTell(id))) {
      return yield* ask(store.endQuietly(id));
    }
    yield* ask(store.setState(id, state, result));
    if (woken !== undefined) {
      yield* projects.reopen(woken);
    }
    return undefined;
  });
  const hasNothingToTell = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, {
      kinds: ["User", "Wake", "Assistant"],
      most: 1,
    });
    const [first] = isForAgents(last?.content) ? yield* history.heardInLastTurn(id) : [];
    const items = first === undefined ? last && [last] : yield* history.itemsAfter(id, first.position);
    return hasNothingForPerson(items?.map(({ content }) => content) ?? []) && (yield* history.lastTurn(id)) === "done";
  });

  return {
    setState: Effect.fn("Threads.setState")(function* (id, state) {
      return yield* state === "running"
        ? ask(store.setState(id, state))
        : transaction(Effect.flatMap(ask(store.hold(id)), (held) => comeToRest(id, state, held)));
    }),
    waiting: Effect.fn("Threads.waiting")(function* (id) {
      // First, as one that is written down meanwhile is in both then.
      const spoken = yield* unwritten(id);
      const untaken = yield* ask(inbox.untaken(id));
      if (untaken.length === 0) {
        return spoken;
      }
      const hasBegun = (yield* history.lastTurn(id)) !== undefined;
      const here = new Set(untaken.flatMap(({ message }) => (message._tag === "User" ? (message.sentAs ?? []) : [])));
      const written = untaken.flatMap(({ id: messageId, at, isHeld, isThrottled, message }): typeof spoken =>
        message._tag === "User" &&
        (writerOf(message) === "person" ||
          message.writer !== undefined ||
          (message.from === "agent" && !isThrottled && !hasBegun))
          ? [{ id: messageId, at, content: message, ...(isHeld ? { isHeld } : {}) }]
          : [],
      );
      return [...written, ...spoken.filter(({ content }) => !here.has(content.sentAs ?? ""))].toSorted(
        (one, other) => one.at - other.at,
      );
    }),
    takeOut: Effect.fn("Threads.takeOut")(function* (id, messageId) {
      yield* turn(id);
      const became = (yield* takeOutSpoken(id, messageId)) ? "taken" : yield* ask(inbox.takeOut(id, messageId));
      if (became === undefined) {
        return yield* new NotFound({ entity: "Message", id: messageId });
      }
      if (became === "had") {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The agent has it by now." });
      }
      // Pages hear only of the thread itself.
      yield* ask(store.touch(id));
      return undefined;
    }, transaction),
    lift: Effect.fn("Threads.lift")(function* (id, asker, isLifted) {
      yield* meta(id);
      if (!(yield* lift(id, asker, isLifted))) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "They have no hand in what it does now." });
      }
      return yield* liftBelow(id, asker, isLifted);
    }),
    change: Effect.fn("Threads.change")(function* (id, key, text) {
      const isChanged = yield* ask(text === undefined ? inbox.withdraw(id, key) : inbox.reword(id, key, text));
      yield* isChanged ? ask(store.touch(id)) : Effect.void;
      return isChanged;
    }, transaction),
    goOn,
    rest: Effect.fn("Threads.rest")(function* (id, state, isAtWork = () => false, result) {
      // Whoever stores a message writes the thread's row too, and so comes before this or after it.
      const held = yield* ask(store.hold(id));
      if (isAtWork()) {
        return false;
      }
      const { fitting, broken } = yield* ask(inbox.waiting(id));
      if (fitting.some(beginsTurn)) {
        return false;
      }
      // Its agent would be woken for them forever.
      yield* Effect.forEach(
        broken.length === 0 ? [] : yield* ask(inbox.setAside(broken)),
        (row) =>
          Effect.logError("A thread has a message that this version of Loft cannot read", {
            threadId: id,
            table: "thread_inbox",
            row,
          }),
        { discard: true },
      );
      yield* comeToRest(id, state, held, result);
      return true;
    }, partOf(transaction)),
  } satisfies Pick<Threads["Service"], "change" | "goOn" | "lift" | "rest" | "setState" | "takeOut" | "waiting">;
});
