import { isOutage, OUTAGE, throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import type { ModelId } from "@loft/domain/Model";
import { writerOf } from "@loft/domain/Speaker";
import { failoverAt } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as References from "effect/References";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { History } from "../history/History.ts";
import { beginsTurn, pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ProviderHealth } from "../providers/ProviderHealth.ts";
import { Stopping } from "../site/Stopping.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import type { NextAttempt, Waiting } from "../threads/Threads.ts";
import { AgentSessions } from "./AgentSessions.ts";
import type { Delivery } from "./delivery.ts";
import { makeWithFreshSession } from "./freshSession.ts";
import type { KeptLease } from "./keptLeases.ts";
import { makeLeftStops } from "./leftStops.ts";
import { Measuring } from "./Measuring.ts";
import { makeRunCounts } from "./runCounts.ts";
import { makeRunEnds } from "./runEnds.ts";
import { TurnSlots } from "./TurnSlots.ts";

/** How often it is looked whether the thread that tries a model again has an answer. */
const LOOK_AT_PROBE = Duration.seconds(5);

/** Something in a run threw that nobody expected to. */
class RunBroke extends Schema.TaggedError<RunBroke>()("RunBroke", { cause: Schema.Defect() }) {}

/** What a turn begins with. */
const FIRST: Pick<NextAttempt, "trace" | "waits"> = { trace: [], waits: 0 };

const activeThreads = Metric.gauge("loft.runs.active", {
  description: "Threads whose agent works on this server now, each once",
});

/** Runs of threads' agents, each from the message that woke it until nothing waits any more. */
export const makeThreadRuns = Effect.fn("makeThreadRuns")(function* ({ deliver }: Pick<Delivery, "deliver">) {
  const sessions = yield* AgentSessions;
  const health = yield* ProviderHealth;
  const slots = yield* TurnSlots;
  const withFreshSession = yield* makeWithFreshSession();
  const measuring = yield* Measuring;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const threadStore = yield* ThreadStore;
  const events = yield* ThreadEvents;
  const history = yield* History;
  const leftStops = yield* makeLeftStops();
  const { isStopping } = yield* Stopping;
  const pausing = yield* Deferred.make<void>();
  const { signal, threads: written } = yield* Changes;
  const runs = yield* FiberSet.make<void>();
  /** What a server that stops does not begin waits for the next one, which finds it in the database. */
  const unlessStopping = Effect.suspend(() => (isStopping() ? Effect.never : Effect.void));

  /** Threads with runs: each message starts one, and they end together. */
  const running = makeRunCounts();
  /** Those with one that is on a session, and does not wait for the database to come back. */
  const working = makeRunCounts();
  const deciding = makeRunCounts();
  /** Those whose session is open for one: not while it waits for another server, or for this one to stop. */
  const active = makeRunCounts(activeThreads);
  const { sayState, giveUp, end, sayMissing, sayBroke, sayLimit, sayNotBegun, reportWaiting } = yield* makeRunEnds(
    working.has,
    sessions.lease,
  );

  /** Hands over what waits, sees it through, and says how that ended. Whoever stored a message has written already that its thread works. */
  const attempt = Effect.fnUntraced(function* (id: Thread.ThreadId, isShown: boolean, lease: KeptLease) {
    const stops = yield* sessions.stops(id);
    let before = 0;
    const left = { isStopped: false };
    /** Since before the session was asked for: a person's stop holds what waits, though it was read here before. */
    const isStopped = () => stops() !== before;
    yield* withFreshSession(
      id,
      Effect.fnUntraced(function* (session) {
        if (session.lease !== lease) {
          return yield* new LeaseLost({ threadId: id });
        }
        if (isShown) {
          yield* session.lease.check;
        } else {
          yield* session.lease.guarded(threads.setState(id, "running"));
        }
        yield* sayState(id, "running");
        yield* session.hurry;
        const handOver = Effect.gen(function* () {
          if ((yield* leftStops.obey(id, session)) && !(yield* pending(inbox, id)).some(beginsTurn)) {
            left.isStopped = true;
            return undefined;
          }
          return yield* deliver(id, session, isStopped);
        });
        const isStale = yield* Semaphore.withPermits(session.delivering, 1)(handOver);
        if (isStale === undefined) {
          return false;
        }
        yield* session.settled;
        return isStale;
      }, active.during(id)),
      Effect.andThen(
        unlessStopping,
        Effect.sync(() => {
          before = stops();
        }),
      ),
    );
    // However its last turn ended: what a person has stopped does not go on by itself.
    return left.isStopped ? "stopped" : yield* history.lastTurn(id);
  }, Effect.scoped);

  /** Whether the session of a run that failed is as good as before, with all that goes on there. */
  const staysOpen = Effect.fnUntraced(function* (id: Thread.ThreadId, error: { readonly _tag: string }) {
    // A lost lease retires only its own session, never its replacement.
    if (error._tag === "SessionReplaced" || error._tag === "LeaseLost") {
      return true;
    }
    // Where only this run did not reach the database, the session outlasts that by itself. One that broke says so itself.
    return error._tag !== "EngineFailed" && isOutage(error) && (yield* sessions.held(id)) !== undefined;
  }, Effect.scoped);

  const tryModel = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    chosen: ModelId,
    isShown: boolean,
    { trace, waits }: Pick<NextAttempt, "trace" | "waits">,
    mayWait: boolean,
    lease: KeptLease,
  ) {
    const stops = yield* sessions.stops(id);
    const before = stops();
    let model = chosen;
    let hasSlot = false;
    // A model that is paused needs no slot to be found so, and the thread that tries it again may need that one.
    if (mayWait && (yield* health.blocked(model)) === undefined) {
      const isPersons = (yield* pending(inbox, id)).some(
        (one) => beginsTurn(one) && one.message._tag === "User" && writerOf(one.message) === "person",
      );
      const taken = yield* slots
        .take(id, { model, turnFor: isPersons ? "person" : "others" }, lease)
        .pipe(deciding.during(id));
      if (taken._tag === "Left") {
        yield* lease.guarded(inbox.hold(id));
        yield* sayNotBegun(id, lease);
        return "stopped" as const;
      }
      ({ model } = taken);
      hasSlot = true;
    }
    let reservation = yield* health.reserve(model, id);
    // Wait for a simultaneous reset or for this thread’s probe on its previous server to expire.
    while (
      reservation._tag === "Blocked" &&
      reservation.issue.state === "half_open" &&
      (reservation.previousOwner || reservation.issue.resetsAt !== undefined)
    ) {
      yield* hasSlot ? Effect.void : Effect.sleep("1 second");
      if (stops() !== before) {
        return "stopped" as const;
      }
      if (hasSlot || (yield* health.blocked(model))?.state !== "half_open") {
        if (mayWait) {
          return { _tag: "Next", model: (yield* threads.meta(id)).model, trace, waits } as const;
        }
        reservation = yield* health.reserve(model, id);
      }
    }

    let retried = false;
    for (;;) {
      if (reservation._tag === "Reserved") {
        const state = yield* attempt(id, isShown && !retried, lease).pipe(
          working.during(id),
          Effect.catchTag("HandoverStopped", () => Effect.as(sessions.drop(id), "stopped" as const)),
        );
        if (state === "done") {
          yield* reservation.healthy;
        }
        if (state !== "failed" || stops() !== before) {
          return state === "done" && stops() === before ? ("done" as const) : ("stopped" as const);
        }
      } else if (working.has(id)) {
        return "gone" as const;
      }

      const next = yield* lease.guarded(
        threads.fallBack(id, () => (working.has(id) ? "working" : stops() !== before ? "stopped" : "ready"), {
          model,
          reservation,
          trace,
          waits,
          retried,
        }),
      );
      if (next === "end") {
        if (reservation._tag === "Blocked" && !working.has(id)) {
          yield* lease.guarded(inbox.hold(id));
        }
        return "failed" as const;
      }
      if (next !== "retry") {
        return next;
      }
      retried = true;
      yield* Effect.sleep("1 second");
      if (stops() !== before) {
        return "stopped" as const;
      }
    }
  }, Effect.scoped);

  const waitForChoice = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    { pending: seen, issue }: Waiting,
    lease: KeptLease,
  ) {
    const changed = yield* Queue.sliding<void>(1);
    yield* written.pipe(
      Stream.runForEach((ids) => (ids === "all" || ids.has(id) ? Queue.offer(changed, undefined) : Effect.void)),
      Effect.forkScoped({ startImmediately: true }),
    );

    let isSaid = false;
    for (;;) {
      const { pendingFailover: choice, model } = yield* threads.meta(id);
      if (choice?.id !== seen.id) {
        return "gone" as const;
      }
      if (choice.phase === "waiting" && !isSaid) {
        isSaid = true;
        yield* sayLimit(id, lease);
      }
      // A reset on another server releases only the issue that this decision was waiting for.
      if (choice.until !== seen.until && issue !== undefined) {
        yield* health.resetIfCurrent(issue);
      }
      const deadline = failoverAt(choice, model);
      const left = deadline === null ? Infinity : deadline - (yield* Clock.currentTimeMillis);
      if (left > 0) {
        yield* Queue.take(changed).pipe(Effect.timeoutOption(Math.min(left, 60_000)));
        continue;
      }
      const result = yield* lease.guarded(threads.finishFailover(id, choice.id));
      if (result === "stopped" && choice.blocked) {
        yield* sayNotBegun(id, lease);
      }
      if (result !== "pending") {
        return result;
      }
      yield* Queue.take(changed).pipe(Effect.timeoutOption(LOOK_AT_PROBE));
    }
  }, Effect.scoped);

  const workHere = Effect.fn("AgentRunner.run")(
    function* (id: Thread.ThreadId, lease: KeptLease) {
      yield* lease.check;
      const work = yield* ask(threadStore.workOf(id));
      if (!work.isUnfinished || work.model === undefined) {
        return;
      }
      let model = work.model;
      let waiting = work.pendingFailover === undefined ? undefined : yield* lease.guarded(threads.resumeFailover(id));
      if (work.pendingFailover !== undefined && waiting === undefined) {
        return;
      }
      if (work.standsIn && !waiting) {
        yield* lease.guarded(threads.goBack(id));
        model = (yield* threads.meta(id)).model;
      }
      let { isShown } = work;
      let before = FIRST;
      for (;;) {
        if (!work.hasAnswered) {
          yield* events.publish({ _tag: "Begun", threadId: id });
        }
        const result = yield* waiting
          ? waitForChoice(id, waiting, lease).pipe(deciding.during(id))
          : tryModel(id, model, isShown, before, work.mayWait, lease);
        if (result === "gone") {
          return;
        }
        waiting = undefined;
        if (typeof result !== "string" && result._tag === "Waiting") {
          waiting = result;
          continue;
        }
        isShown = false;
        if (typeof result !== "string") {
          ({ model } = result);
          before = result;
          continue;
        }
        yield* result === "failed" ? Effect.logWarning("A run ended without an answer") : Effect.logInfo("A run ended");
        yield* lease.check;
        if (yield* end(id, result, lease)) {
          return;
        }
        before = FIRST;
        model = (yield* threads.meta(id)).model;
      }
    },
    // A deleted thread needs neither another run nor a failure report.
    (effect, id) =>
      Effect.catchTag(effect, "NotFound", (missing) =>
        missing.entity === "Thread" && missing.id === id ? Effect.void : Effect.fail(missing),
      ),
    // Whatever broke, nobody waits here to hear of it, and the thread must not look as if it still worked.
    Effect.catchDefect((defect) => Effect.fail(new RunBroke({ cause: defect }))),
    // A failed session is dropped, so the next attempt opens it again from the database.
    (effect, id) =>
      Effect.tapError(effect, (error) =>
        Effect.flatMap(staysOpen(id, error), (stays) => (stays ? Effect.void : sessions.drop(id))),
      ),
    // An outage is waited out, and does not count as an attempt. Nor does what it does to the others on a session.
    Effect.retry({ while: (error) => isOutage(error) || error._tag === "SessionReplaced", schedule: OUTAGE }),
    Effect.retry({
      while: (error) => error._tag !== "LeaseLost" && error._tag !== "EngineMissing",
      times: 3,
      schedule: Schedule.exponential(Duration.seconds(1)),
    }),
    (effect, id, lease) =>
      effect.pipe(
        Effect.catchTags({
          EngineMissing: (missing) => throughOutages(sayMissing(id, missing, lease)),
        }),
        Effect.catchTag(
          ["EngineFailed", "SessionLost", "SessionReplaced", "EngineGone", "NotFound", "RunBroke"],
          (error) => {
            return Effect.logError("A run broke", { error }).pipe(
              Effect.andThen(lease.check),
              Effect.andThen(sayBroke(id, ErrorText.of(ErrorText.causesOf(error).at(-1) ?? error), lease)),
              Effect.andThen(throughOutages(giveUp(id, lease))),
            );
          },
        ),
      ),
  );

  // Keep the same epoch through model selection, delivery and the end, even without an open session.
  const runHere = Effect.fnUntraced(
    function* (id: Thread.ThreadId) {
      yield* unlessStopping;
      const lease = yield* sessions.lease(id);
      yield* Effect.raceFirst(workHere(id, lease), Deferred.await(lease.gone));
    },
    Effect.scoped,
    Effect.as(true),
    // Another server may already have finished, without closing its session.
    (effect, id) =>
      Effect.catchTag(effect, "LeaseLost", () => Effect.map(ask(threadStore.workOf(id)), (work) => !work.isUnfinished)),
    throughOutages,
  );

  /** Here, or by the server that has the thread. Once that gives it away, what is left to do is done here. */
  const run = (id: Thread.ThreadId, isAsked: boolean) =>
    Effect.gen(function* () {
      if (yield* runHere(id)) {
        return;
      }
      if (!isAsked) {
        yield* signal({ kind: "wake", id });
      }
      yield* Effect.andThen(throughOutages(sessions.free(id)), runHere(id)).pipe(
        Effect.repeat({ until: (done) => done }),
      );
    }).pipe(Effect.raceFirst(Deferred.await(pausing)), running.during(id));

  /** With a trace of its own, as it goes on long after whoever woke the thread was answered. */
  const followed = Effect.fnUntraced(function* (id: Thread.ThreadId, isAsked: boolean) {
    const span = yield* Effect.orDie(Effect.currentSpan);
    const names = { threadId: id, runId: span.spanId };
    yield* Effect.annotateCurrentSpan({ "loft.thread.id": id, "loft.run.id": span.spanId });
    yield* measuring.during(id, { span, names }, Effect.annotateLogs(run(id, isAsked), names));
  });
  const begin = (id: Thread.ThreadId, isAsked: boolean): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (isStopping()) {
        // Another server may be there already. If not, the next one finds it in the database.
        return yield* isAsked ? Effect.void : signal({ kind: "wake", id });
      }
      const by = yield* Effect.option(Effect.currentSpan);
      const links = Option.toArray(by).map((span) => ({ span, attributes: {} }));
      const own = followed(id, isAsked).pipe(
        Effect.withSpan("agent run", { root: true, links }),
        // Nor do its logs belong to a request or a plugin.
        Effect.provideService(References.CurrentLogAnnotations, {}),
      );
      return yield* Effect.asVoid(FiberSet.run(runs, own));
    });

  return {
    // Stopping bars new work. Existing agents are still at work until asked to pause.
    pause: Effect.andThen(Deferred.succeed(pausing, undefined), sessions.pause),
    wake: (id: Thread.ThreadId) => begin(id, false),
    /** The same, as another server asks for it, which waits for the thread as well. */
    wakeAsked: (id: Thread.ThreadId) => begin(id, true),
    reportWaiting,
    /** Whether there is a run, also one that waits for the database to come back. */
    isRunning: running.has,
    /** Whether one is on a session. */
    isWorking: (id: Thread.ThreadId) => working.has(id) || deciding.has(id),
  };
});
export type ThreadRuns = Effect.Success<ReturnType<typeof makeThreadRuns>>;
