import { ask } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import { isStillAtWork } from "@loft/domain/WaitsFor";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

import type { EngineMissing } from "../engines/EngineSessions.ts";
import { Subscriptions } from "../events/Subscriptions.ts";
import { History } from "../history/History.ts";
import { beginsTurn, pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { finishedIn, itemsSinceMessage } from "../threads/lastWord.ts";
import { Waiting } from "../threads/Waiting.ts";
import { Engines } from "../engines/Engines.ts";
import { ENDS_WITH, isStatusSaid, statusToAsk } from "./askingStatus.ts";
import { isTasked } from "./role.ts";
import type { KeptLease } from "./keptLeases.ts";
import { LiveThreads } from "./LiveThreads.ts";
import { Subagents } from "./Subagents.ts";

type Writer = Pick<KeptLease, "guarded">;

/** How runs end: what the thread shows then, and who hears of it. Of several, the last one on a session says so. */
export const makeRunEnds = Effect.fn("makeRunEnds")(function* (
  isWorking: (id: Thread.ThreadId) => boolean,
  leaseOf: (id: Thread.ThreadId) => Effect.Effect<Pick<KeptLease, "guarded" | "gone">, LeaseLost, Scope.Scope>,
) {
  const engines = yield* Engines;
  const liveThreads = yield* LiveThreads;
  const subagents = yield* Subagents;
  const subscriptions = yield* Subscriptions;
  const threads = yield* Threads;
  const waits = yield* Waiting;
  const inbox = yield* ThreadInbox;
  const events = yield* ThreadEvents;
  const history = yield* History;
  const { hide } = yield* KnownSecrets;

  const sayState = (id: Thread.ThreadId, state: Thread.ThreadState) =>
    Effect.andThen(events.publish({ _tag: "State", threadId: id, state }), liveThreads.works(id, state === "running"));

  const setState = (id: Thread.ThreadId, state: Thread.ThreadState, lease: Writer) =>
    Effect.andThen(lease.guarded(threads.setState(id, state)), sayState(id, state));

  /** Reported first: a server that stops in between finds the thread running, and reports the same again. */
  const report = Effect.fnUntraced(function* (id: Thread.ThreadId, state: "idle" | "failed", lease: Writer) {
    if (state === "failed") {
      yield* lease.guarded(history.giveUp(id));
    }
    const thread = yield* Effect.orDie(threads.meta(id));
    const hasFailed = state === "failed";
    const answered = yield* subagents.report(thread, hasFailed, lease.guarded);
    if (answered) {
      yield* subscriptions.ended(thread, hasFailed);
    }
    return { thread, answered };
  });

  /**
   * The same for those at rest that have still to answer somebody: what they waited for may be gone without having woken
   * them, or take too long.
   */
  const reportWaiting = Effect.gen(function* () {
    const waiting = yield* ask(inbox.unanswered());
    for (const id of new Set(waiting.map(({ threadId }) => threadId))) {
      yield* Effect.gen(function* () {
        const lease = yield* leaseOf(id);
        const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(id)));
        if (thread !== undefined && thread.state !== "running" && thread.queuedAt === undefined) {
          yield* Effect.raceFirst(report(id, thread.state, lease), Deferred.await(lease.gone));
        }
      }).pipe(
        Effect.scoped,
        Effect.catchTag("LeaseLost", () => Effect.void),
      );
    }
  });

  const giveUp = Effect.fnUntraced(function* (id: Thread.ThreadId, lease: Writer) {
    // Another run may do better, and says how it ended.
    if (!isWorking(id)) {
      yield* report(id, "failed", lease);
    }
    // Also after that, which takes a while.
    if (!isWorking(id)) {
      yield* setState(id, "failed", lease);
    }
  });

  const resultOf = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "parent" | "startedBy">,
    ended: "done" | "failed" | "idle" | "stopped",
  ) {
    if (ended !== "done") {
      return ended === "stopped" ? ("stopped" as const) : undefined;
    }

    const [last] = yield* history.itemsBefore(thread.id, Number.MAX_SAFE_INTEGER, {
      kinds: ["User", "Wake", "Assistant"],
      most: 1,
    });
    const isSaid = last?.content._tag === "Assistant" && last.content.toolCalls.length > 0;
    const state = isSaid
      ? finishedIn([last, ...(yield* history.itemsAfter(thread.id, last.position))])?.state
      : undefined;
    if (isTasked(thread) || state === "blocked") {
      return state === "blocked" || state === "done" ? state : undefined;
    }
    return yield* waits.of(thread.id).pipe(
      Effect.map((all) => (isStillAtWork(all) ? undefined : ("done" as const))),
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logWarning("Could not check for unfinished work", { threadId: thread.id, defect }), undefined),
      ),
    );
  });

  /**
   * Asks an agent once that ended its turn without `status`. One that has work from another agent is asked where that gets
   * its answer, and only if nothing is to come. Answers whether it goes on with that.
   */
  const askStatus = Effect.fnUntraced(function* (id: Thread.ThreadId, lease: Writer) {
    const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: ENDS_WITH, most: 1 });
    if (last !== undefined && isStatusSaid(last.content)) {
      return false;
    }
    const thread = yield* Effect.orDie(threads.meta(id));
    const running = thread.engine === null ? undefined : yield* engines.find(thread.engine);
    if (isTasked(thread) || running?.engine.can.streamCalls !== true) {
      return false;
    }
    const items = yield* itemsSinceMessage(history, id);
    const text = statusToAsk(items);
    if (text === undefined) {
      return false;
    }
    return yield* lease
      .guarded(
        threads.enqueue(id, {
          source: "loft",
          text,
          note: "Asked how things stand",
          asksStatus: true,
          key: `status:${items.at(-1)?.position}`,
          begins: true,
        }),
      )
      .pipe(
        Effect.catchTag(["NotFound", "Rejected"], ({ _tag }) =>
          Effect.as(Effect.logWarning("Could not ask a thread how things stand", { id, why: _tag }), false),
        ),
      );
  });

  /** Answers whether there is nothing left to do for a run. */
  const end = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    ended: "done" | "failed" | "idle" | "stopped",
    lease: Writer,
  ) {
    const state = ended === "failed" ? "failed" : "idle";
    // A later run took a message this one did not see, and says how it ended.
    if (isWorking(id)) {
      return true;
    }
    if ((yield* pending(inbox, id)).some(beginsTurn)) {
      return false;
    }
    if (ended === "done" && (yield* askStatus(id, lease))) {
      return false;
    }
    const { thread, answered } = yield* report(id, state, lease);
    const result = !answered && ended === "done" ? undefined : yield* resultOf(thread, ended);
    const isAtRest = yield* lease.guarded(threads.rest(id, state, () => isWorking(id), result));
    if (isAtRest) {
      yield* sayState(id, state);
    }
    return isAtRest || isWorking(id);
  });

  /** Nothing runs the thread's agent now. Said once, however often it is tried. */
  const sayMissing = Effect.fnUntraced(function* (id: Thread.ThreadId, { text }: EngineMissing, lease: Writer) {
    const [last] = (yield* history.itemsAround(id, Number.MAX_SAFE_INTEGER, 1)).slice(-1);
    if (last?.content._tag !== "Failure" || last.content.text !== text) {
      yield* lease.guarded(history.note(id, { _tag: "Failure", text }));
    }
    yield* setState(id, "running", lease);
    yield* giveUp(id, lease);
  });

  /** The thread says why, as its person may not see the log. What broke the run may refuse this too. */
  const sayBroke = Effect.fnUntraced(
    function* (id: Thread.ThreadId, detail: string, lease: Writer) {
      if (!isWorking(id)) {
        yield* lease.guarded(
          history.note(id, {
            _tag: "Failure",
            text: `Loft itself broke here, not the agent: ${hide(detail)}`,
          }),
        );
      }
    },
    Effect.catchDefect((defect) => Effect.logWarning("A thread could not be told why its run broke", { defect })),
  );

  const sayLimit = Effect.fnUntraced(function* (id: Thread.ThreadId, lease: Writer) {
    yield* subagents.sayLimit(yield* threads.meta(id), lease.guarded);
  });

  const sayNotBegun = Effect.fnUntraced(function* (id: Thread.ThreadId, lease: Writer) {
    yield* subagents.sayNotBegun(yield* threads.meta(id), lease.guarded);
  });

  return { sayState, giveUp, end, sayMissing, sayBroke, sayLimit, sayNotBegun, reportWaiting };
});
