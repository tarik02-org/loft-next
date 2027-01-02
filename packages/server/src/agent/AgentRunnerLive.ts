import { passingOver, throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { outermost } from "@loft/domain/CallId";
import { NotFound, Rejected } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { Requests } from "../access/Requests.ts";
import { Changes } from "../changes/Changes.ts";
import { routeWake } from "../cluster/threads.ts";
import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Machines } from "../machines/Machines.ts";
import { Stopping } from "../site/Stopping.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { AgentRunner } from "./AgentRunner.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { makeCompaction } from "./compaction.ts";
import { makeResting } from "./resting.ts";
import { makeDelivery } from "./delivery.ts";
import { serveEnded } from "./ending.ts";
import { makeEndings, untilOver } from "./endings.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { LiveThreads } from "./LiveThreads.ts";
import { LeftCalls } from "./LeftCalls.ts";
import { makeLeftWork } from "./leftWork.ts";
import { onSettle } from "./onSettle.ts";
import { makeStartQueue } from "./startQueue.ts";
import { Subagents } from "./Subagents.ts";
import { makeThreadOrders } from "./threadOrders.ts";
import type { ThreadOrder } from "./threadOrders.ts";
import { makeThreadRuns } from "./threadRuns.ts";

/** What a plugin has threads wait for may be over without a word, and waiting takes too long at some time. */
const LOOK_FOR_WAITING = Duration.minutes(5);
/** What another server asks is said at once, but a word is lost while the connection for these is made anew. */
const LOOK_FOR_ORDERS = Duration.seconds(5);

const inUse = (detail: string) => () => Effect.fail(new Rejected({ reason: { _tag: "InUse" }, detail }));

export const makeAgentRunner = Effect.fn("makeAgentRunner")(function* () {
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const requests = yield* Requests;
  const history = yield* History;
  const changes = yield* Changes;
  const engines = yield* Engines;
  const live = yield* LiveThreads;
  const leftCalls = yield* LeftCalls;
  const sessions = yield* AgentSessions;
  const subagents = yield* Subagents;
  const wakes = yield* ThreadWakes;
  const stopping = yield* Stopping;
  const machines = yield* Machines;
  const scope = yield* Effect.scope;
  const delivery = yield* makeDelivery();
  const local = yield* makeThreadRuns(delivery);
  const runs = { ...local, wake: yield* routeWake(local.wake) };
  const compact = yield* makeCompaction(delivery);
  const going = yield* GoingCalls;
  const { signals } = changes;
  const left = yield* makeLeftWork(runs);
  const endings = yield* makeEndings(runs);

  /** With what the agent had asked there, and gone on without. */
  const endStrays = (id: Thread.ThreadId) =>
    Effect.andThen(
      leftCalls.endStrays(id),
      requests.forgetLeft(id, (callId) => Effect.map(history.callAt(id, outermost(callId)), (at) => at !== undefined)),
    );

  const orders = yield* makeThreadOrders((id) =>
    Effect.andThen(
      left.goOnForOthers,
      untilOver(
        Effect.gen(function* () {
          const isComing = runs.isRunning(id) && !runs.isWorking(id);
          return isComing || (yield* leftCalls.unknown).has(id);
        }),
      ),
    ),
  );

  const startQueue = yield* makeStartQueue(runs.wake);
  const stopWithCalls = (id: Thread.ThreadId): Effect.Effect<void> =>
    Effect.andThen(
      threads.holdSpoken(id),
      Effect.flatMap(startQueue.stop(id), (hadNotBegun) =>
        hadNotBegun
          ? Effect.void
          : Effect.andThen(orders.ask(id, { _tag: "Stop" }, endings.stop(id)), machines.needsNone(id)),
      ),
    );

  const stopAll = Effect.fn("AgentRunner.stop")(function* (id: Thread.ThreadId) {
    yield* Effect.all([stopWithCalls(id), subagents.stopAll(id)], { concurrency: 2, discard: true });
  });
  yield* wakes.serve({ wake: runs.wake, stop: stopWithCalls, stopAll });

  yield* makeResting({ compact });
  yield* serveEnded;

  yield* left.goOn;
  const goOn = throughOutages(left.goOn).pipe(passingOver("It was not looked for threads that are to go on"));
  // A message may have been stored without an answer, so that nobody woke its thread. Others wait less for the database.
  yield* changes.threads.pipe(
    Stream.filter((written) => written === "all"),
    Stream.runForEach(() => goOn),
    Effect.forkScoped,
  );
  // Threads whose messages waited for it.
  yield* engines.arrivals.pipe(
    Stream.runForEach(() => goOn),
    Effect.forkScoped({ startImmediately: true }),
  );

  /** What another server asks for here, as a person did it there. */
  const obey = (order: ThreadOrder, id: Thread.ThreadId): Effect.Effect<void> => {
    switch (order._tag) {
      case "Stop":
        return endings.stop(id);
      case "Rest":
        return endings.rest(id);
      case "GiveUp":
        return endings.giveUp(id);
      case "EndStrays":
        return endStrays(id);
      case "Compact":
        return runs.isRunning(id) || going.hasSome(id)
          ? // It is told in the thread, and whoever asked does not wait for that.
            Effect.asVoid(Effect.forkIn(Effect.ignore(compact(id, order.keep), { log: "Info" }), scope))
          : sessions.drop(id);
      case "EndCall":
        return Effect.asVoid(leftCalls.endOne(id, order.callId, { _tag: order.isAwaited ? "Now" : "Later" }));
    }
  };
  yield* onSettle((id, callId) => {
    const order = { _tag: "EndCall", callId, isAwaited: false } as const;
    return orders.ask(id, order, obey(order, id));
  });
  yield* Effect.forkScoped(left.watch);
  /** One that takes long holds up no other. */
  const obeyAll = (id: Thread.ThreadId) =>
    Effect.asVoid(
      Effect.forkIn(
        orders.obey(id, (order) => obey(order, id)),
        scope,
      ),
    );
  yield* Effect.flatMap(orders.asked, Effect.forEach(obeyAll, { discard: true })).pipe(
    // BOUNDARY: One failed poll must not stop the background worker from taking later orders.
    Effect.ignoreCause({ log: "Debug" }),
    Effect.repeat(Schedule.spaced(LOOK_FOR_ORDERS)),
    Effect.forkScoped,
  );

  const ended = yield* Queue.sliding<void>(1);
  yield* changes.topics.pipe(
    // One may be over without a word to who has it.
    Stream.filter((news) => news.includes("subscriptions")),
    Stream.runForEach(() => Queue.offer(ended, undefined)),
    Effect.forkScoped,
  );
  yield* keepLooking({
    round: Effect.as(runs.reportWaiting, LOOK_FOR_WAITING),
    news: Queue.take(ended),
    broken: "Those who wait for threads at rest were not told",
    afterBroken: LOOK_FOR_WAITING,
  }).pipe(Effect.forkScoped);
  const others = yield* signals;
  yield* others.next.pipe(
    Effect.flatMap((said) => {
      switch (said.kind) {
        case "retry":
          return live.retryNow(said.id, said.wait);
        case "wake":
          return runs.wakeAsked(said.id);
        case "ordered":
          return obeyAll(said.id);
        case "free":
          return left.look;
        case "obeyed":
        case "signedOut":
        case "limited":
        case "terminalFree":
        case "pluginTurned":
        case "pluginUpdated":
        case "terminalWanted":
          return Effect.void;
      }
    }),
    Effect.forever,
    Effect.forkScoped,
  );

  /** Has another server close what it has open of a thread that rests. */
  const closeElsewhere = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    // With calls that go on it would be summed up there instead, and those keep it there anyway.
    if (yield* sessions.isElsewhere(id)) {
      const thread = yield* threads.get(id);
      if (thread.state !== "running" && thread.leftCalls === undefined) {
        yield* orders.ask(id, { _tag: "Compact" }, Effect.void);
      }
    }
  });

  const wake = runs.wake;
  const pause = Effect.andThen(runs.pause, stopping.free);
  const giveCalls = sessions.giveCalls;

  const whileClosed: AgentRunner["Service"]["whileClosed"] = Effect.fnUntraced(function* (ids, change) {
    return yield* Effect.andThen(
      Effect.forEach(ids, closeElsewhere, { discard: true }),
      // What fails in the change itself is no matter of who has the thread.
      Effect.flatten(
        sessions.whileClosed(ids, Effect.exit(change)).pipe(
          Effect.catchTags({
            CannotPause: inUse("Couldn't pause the agent. Try again."),
            CannotClose: inUse(
              "A call of the agent still runs and can't be interrupted. Wait until it's done, or end it.",
            ),
            LeaseLost: inUse("Another server of Loft still works with this thread. Try again in a minute."),
          }),
        ),
      ),
    ).pipe(Effect.ensuring(goOn), Effect.uninterruptible);
  });

  const rest: AgentRunner["Service"]["rest"] = Effect.fnUntraced(function* (id) {
    return yield* orders.ask(id, { _tag: "Rest" }, endings.rest(id));
  });

  const giveUp: AgentRunner["Service"]["giveUp"] = Effect.fnUntraced(function* (id) {
    return yield* orders.ask(id, { _tag: "GiveUp" }, endings.giveUp(id));
  });

  const endStraysInRunner: AgentRunner["Service"]["endStrays"] = Effect.fn("AgentRunner.endStrays")((id) =>
    orders.ask(id, { _tag: "EndStrays" }, endStrays(id)),
  );

  const endCall: AgentRunner["Service"]["endCall"] = Effect.fn("AgentRunner.endCall")(function* (id, callId) {
    const { state, parent, startedBy } = yield* threads.meta(id);
    // One that rests is not woken for it, unless somebody waits for what it has to say in the end.
    const isAwaited =
      state === "running" ||
      parent !== null ||
      startedBy?.isAwaited === true ||
      (yield* ask(inbox.questions(id))).length > 0;
    yield* orders.ask(
      id,
      { _tag: "EndCall", callId, isAwaited },
      Effect.filterOrFail(
        leftCalls.endOne(id, callId, { _tag: isAwaited ? "Now" : "Later" }),
        (wasGoing) => wasGoing,
        () => new NotFound({ entity: "Call", id: callId }),
      ).pipe(Effect.asVoid),
    );
  });

  const goOnInRunner: AgentRunner["Service"]["goOn"] = Effect.fn("AgentRunner.goOn")(function* (id, newId) {
    if ((yield* threads.meta(id)).state !== "running") {
      yield* threads.goOn(id, newId);
    }
    yield* runs.wake(id);
  }, Effect.uninterruptible);

  const compactInRunner: AgentRunner["Service"]["compact"] = Effect.fn("AgentRunner.compactAnywhere")(
    function* (id, keep) {
      yield* threads.meta(id);
      yield* orders.ask(id, { _tag: "Compact", ...(keep === undefined ? {} : { keep }) }, Effect.void);
      // The one that has it still is at work there, and puts it in place after its next step.
      return (yield* sessions.isElsewhere(id)) || (yield* compact(id, keep));
    },
  );

  const forget: AgentRunner["Service"]["forget"] = Effect.fn("AgentRunner.forget")(function* (ids) {
    yield* Effect.forEach(ids, stopWithCalls, { concurrency: "unbounded", discard: true });
    yield* untilOver(Effect.sync(() => ids.some(runs.isRunning)));
    yield* subagents.giveUp(ids);
    yield* Effect.forEach(ids, (id) => sessions.drop(id), { discard: true });
  });

  return AgentRunner.of({
    wake,
    pause,
    giveCalls,
    whileClosed,
    rest,
    giveUp,
    endStrays: endStraysInRunner,
    endCall,
    goOn: goOnInRunner,
    compact: compactInRunner,
    forget,
    stop: stopAll,
  });
});

export const AgentRunnerLive = Layer.effect(AgentRunner, makeAgentRunner());
