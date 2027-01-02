import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { AUTOMATIC } from "@loft/domain/Handover";
import { partsOf } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import { isProviderFailure } from "@loft/domain/ProviderHealth";
import type * as Thread from "@loft/domain/Thread";
import { failoverAt, hasBackup, MESSAGE_KINDS } from "@loft/domain/Thread";
import { hindranceOf, namedRoutes, profileIn } from "@loft/domain/whoRuns";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import { flow } from "effect/Function";

import { Engines } from "../engines/Engines.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { KeptInstead, ThreadChoice, ThreadMeta } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { makeEligibility, poolOf } from "../profiles/targets.ts";
import type { Known } from "../profiles/targets.ts";
import { Projects } from "../projects/Projects.ts";
import { ProviderHealth } from "../providers/ProviderHealth.ts";
import { afterFailure } from "./afterFailure.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";

/** Clocks differ, and a provider that is asked too early says no again. */
const AFTER_RESET = Duration.toMillis("1 minute");
/** Where nobody says for how long it cannot. */
const A_WHILE = Duration.toMillis("15 minutes");
/** What a run may have ended with, or what came after it. All else are notes. */
const TELLING = [...MESSAGE_KINDS, "Assistant", "Failure"] as ReadonlyArray<Thread.ItemContent["_tag"]>;

const withRoute = (choice: ThreadChoice, { id, engine }: Pick<Model, "id" | "engine">): ThreadChoice => ({
  ...choice,
  model: id,
  engine,
});
const isSame = (one: ThreadChoice, other: ThreadChoice) =>
  one.model === other.model && one.engine === other.engine && one.profileId === other.profileId;

/** What runs one after the other cannot, that first which the thread was given. What is gone is left out. */
const orderFrom = (first: ThreadChoice, known: Known, all: ReadonlyArray<Profile>): ReadonlyArray<ThreadChoice> => {
  const { settings, models } = known;
  if (first.profileId === null) {
    return settings.failover.profiles.length === 0
      ? [first, ...namedRoutes(settings, models, first.model).map((route) => withRoute(first, route))]
      : [];
  }

  const own = all.find(({ id }) => id === first.profileId);
  if (own === undefined) {
    return [first];
  }
  const pool = poolOf(own, all, known);
  if ((own.strategy ?? "failover") === "failover") {
    return pool;
  }
  const start = pool.findIndex((one) => isSame(one, first)) + 1;
  return [...pool.slice(start), ...pool.slice(0, start)];
};

/** Another provider, model or profile for a thread while its own cannot: `docs/internals/models.md`. */
export const makeFallingBack = Effect.fn("makeFallingBack")(function* () {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const engines = yield* Engines;
  const history = yield* History;
  const profiles = yield* Profiles;
  const projects = yield* Projects;
  const health = yield* ProviderHealth;
  const eligibility = yield* makeEligibility();
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { meta, turn } = yield* makeOneThread();
  const { post } = yield* makePosting();
  const { checkThread } = yield* makeModelChoice();

  /** What goes on where what runs the thread now cannot. */
  const nextFor = Effect.fnUntraced(function* (
    { choice, insteadOf }: { readonly choice: ThreadChoice; readonly insteadOf: KeptInstead | null },
    known: Known,
  ) {
    const { settings } = known;
    const running = choice.engine ?? (yield* engines.offering(settings, choice.model));
    const eligible = yield* eligibility(known, { model: choice.model, engine: running ?? null });
    const all = (yield* profiles.list).filter((one) => profileIn(settings, one));
    const own = insteadOf?.choice ?? choice;
    const order = orderFrom(own, known, all);
    const start = insteadOf === null ? 0 : order.findIndex((one) => isSame(one, choice)) + 1;
    const backups = settings.failover.profiles.flatMap((id) => {
      const profile = all.find((one) => one.id === id);
      return profile === undefined || id === own.profileId ? [] : poolOf(profile, all, known);
    });

    for (const next of [...order.slice(start), ...backups]) {
      if (isSame(next, choice)) {
        continue;
      }
      const allowed = yield* eligible(next);
      if (allowed !== undefined) {
        return { next, ...allowed };
      }
    }
    return undefined;
  });

  const lastFailure = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const items = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: TELLING, most: 2 });
    const [failure, before] = items.toReversed().map(({ content }) => content);
    return failure?._tag === "Assistant" || failure?._tag === "Failure"
      ? {
          failure,
          hadAnswered: before?._tag === "Assistant" && before.error === null,
          // Also where another server has asked once more, and this one went on with it.
          wentRoundBefore: before?._tag === "Restart" && before.wentRound === true,
        }
      : undefined;
  });

  const switchTo = Effect.fnUntraced(function* (
    thread: ThreadMeta,
    now: { readonly choice: ThreadChoice; readonly insteadOf: KeptInstead | null },
    { next, handoff }: { readonly next: ThreadChoice; readonly handoff: boolean },
    blocked: boolean,
    trace: ReadonlyArray<string>,
    why: string,
    reset: number | null | undefined,
  ) {
    const { id, model } = thread;
    if (next.profileId !== null) {
      yield* ask(store.choose(id, next));
    } else {
      const until = reset ?? (yield* Clock.currentTimeMillis) + A_WHILE;
      yield* ask(store.standIn(id, next, now.insteadOf ?? { choice: now.choice, why, until }));
    }
    if ((blocked || handoff) && (yield* history.lastTurn(id)) !== undefined) {
      yield* ask(store.setHandover(id, { way: AUTOMATIC }));
    }
    if (!blocked) {
      yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [], insteadOf: model } }));
    }
    return { _tag: "Next" as const, model: next.model, trace, waits: 0 };
  });

  const watching = (pending: Thread.PendingFailover) =>
    Effect.map(health.restore(pending), (issue) => ({ _tag: "Waiting" as const, pending, issue }));

  const resumeFailover: Threads["Service"]["resumeFailover"] = Effect.fn("Threads.resumeFailover")(function* (id) {
    yield* turn(id);
    const { pendingFailover } = yield* meta(id);
    return pendingFailover === undefined ? undefined : yield* watching(pendingFailover);
  }, transaction);

  const fallBack: Threads["Service"]["fallBack"] = Effect.fn("Threads.fallBack")(function* (
    id,
    status,
    { model, reservation, retried, trace, waits: waitedBefore },
  ) {
    yield* ask(store.lockFailovers(partsOf(model).provider));
    yield* turn(id);
    const thread = yield* meta(id);
    const now = yield* ask(store.choiceOf(id));
    if (thread.pendingFailover !== undefined) {
      return yield* watching(thread.pendingFailover);
    }
    const state = status();
    if (state === "working") {
      return "gone" as const;
    }
    if (state === "stopped" || now === undefined) {
      return "end" as const;
    }

    const blocked = reservation._tag === "Blocked";
    const {
      failure,
      hadAnswered = false,
      wentRoundBefore = false,
    } = (blocked ? undefined : yield* lastFailure(id)) ?? {};
    if (failure?._tag === "Failure" && failure.goesOn === true) {
      yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [] } }));
      return { _tag: "Next" as const, model: now.choice.model, trace, waits: waitedBefore };
    }
    if (now.choice.model !== model) {
      return "end" as const;
    }
    const current = blocked ? yield* health.blocked(model) : undefined;
    if (blocked && current === undefined) {
      return { _tag: "Next" as const, model, trace, waits: waitedBefore };
    }
    const waits = hadAnswered ? 0 : waitedBefore;
    const kind = blocked ? current?.reason : (failure?.failureKind ?? (failure?.isUnable ? "overloaded" : undefined));
    const label = now.choice.setup?.profile ?? model;
    const tried = waits > 0 ? ` (waited ${Plural.count(waits, "time")})` : retried ? " (retried)" : "";
    const reason = `${label}: ${kind?.replaceAll("_", " ") ?? "failed"}${tried}`;
    const resetsAt = current?.resetsAt ?? failure?.limit?.resetsAt;
    const exhausted = history.note(id, {
      isFailover: true,
      _tag: "Failure",
      text: `Couldn't continue. ${[...trace, reason].join(" → ")}. Check Settings → Models.`,
      ...(resetsAt === undefined ? {} : { limit: { resetsAt } }),
    });
    const tryAgain = (why: Pick<Thread.RestartItem, "wentRound"> = {}) =>
      post(thread, { source: "restart", restart: { calls: [], said: [], after: "transient", ...why } }).pipe(
        Effect.orDie,
        Effect.as("retry" as const),
      );
    if (failure?._tag === "Assistant" && failure.wentRound === true) {
      return retried || wentRoundBefore ? "end" : yield* tryAgain({ wentRound: true });
    }
    if (!isProviderFailure(kind)) {
      if (trace.length > 0 && kind !== "cancelled") {
        yield* exhausted;
      }
      return "end" as const;
    }

    if (
      !blocked &&
      kind === "transient" &&
      !retried &&
      !(failure?._tag === "Assistant" && failure.retriesHandled) &&
      (failure?.retryAfter ?? 0) <= Duration.toMillis("1 second")
    ) {
      return yield* tryAgain();
    }
    const issue = blocked
      ? current
      : ((yield* reservation.failed(kind, { retryAfter: failure?.retryAfter, resetsAt: failure?.limit?.resetsAt })) ??
        (yield* health.blocked(model)));
    const { settings } = yield* projects.equipped(thread.projectId);
    const found =
      trace.length >= settings.failover.maxFailoversPerTurn
        ? undefined
        : yield* nextFor(now, { settings, models: yield* engines.models });

    const time = yield* Clock.currentTimeMillis;
    const cause = issue?.reason ?? kind;
    const isTriedByAnother = issue?.state === "half_open";
    const step = afterFailure({
      reason: cause,
      left: isTriedByAnother ? 0 : (issue?.until ?? time) - time,
      waits,
      hasBackup: found !== undefined,
      settings: settings.failover,
    });
    const attempts = [...trace, reason];
    const pend = Effect.fnUntraced(function* (
      phase: "countdown" | "waiting",
      next: ThreadChoice,
      more: Pick<Thread.PendingFailover, "deadline" | "waits">,
    ) {
      const pending: Thread.PendingFailover = {
        id: String(yield* Random.nextInt),
        model,
        target: next.model,
        profileId: next.profileId,
        name: next.profileId === now.choice.profileId ? next.model : (next.setup?.profile ?? next.model),
        reason: cause,
        until:
          issue === undefined
            ? time
            : issue.until !== null && resetsAt !== undefined
              ? Math.max(issue.until, resetsAt + AFTER_RESET)
              : issue.until,
        phase,
        trace: attempts,
        blocked,
        ...more,
      };
      yield* ask(store.setPendingFailover(id, pending));
      return { _tag: "Waiting" as const, pending, issue };
    });

    if (step === "wait") {
      return yield* pend("waiting", found?.next ?? now.choice, {
        deadline: time,
        waits: isTriedByAnother ? waits : waits + 1,
      });
    }
    if (found === undefined) {
      if (blocked || retried || waits > 0 || trace.length > 0 || settings.failover.profiles.length > 0) {
        yield* exhausted;
      }
      return "end" as const;
    }

    const { delaySeconds } = settings.failover;
    if (delaySeconds > 0) {
      return yield* pend("countdown", found.next, { deadline: time + delaySeconds * 1000, waits });
    }
    const why = failure?._tag === "Failure" ? failure.text : (failure?.error ?? reason);
    const until = failure?.limit === undefined ? issue?.until : failure.limit.resetsAt + AFTER_RESET;
    return yield* switchTo(thread, now, found, blocked, attempts, why, until);
  }, transaction);

  const decideFailover: Threads["Service"]["decideFailover"] = Effect.fn("Threads.decideFailover")(function* (
    id,
    pendingId,
    decision,
  ) {
    yield* turn(id);
    const { pendingFailover: pending } = yield* meta(id);
    const now = yield* Clock.currentTimeMillis;
    const isOpen =
      pending?.id === pendingId &&
      ((pending.phase === "countdown" && now < pending.deadline) ||
        (pending.phase === "waiting" && (decision === "stop" || (decision === "switch" && hasBackup(pending)))));
    if (!isOpen) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "This choice is no longer pending." });
    }
    yield* ask(
      store.setPendingFailover(
        id,
        decision === "wait"
          ? { ...pending, phase: "waiting", waits: (pending.waits ?? 0) + 1 }
          : { ...pending, phase: decision },
      ),
    );
  }, transaction);

  const cancelFailover = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    yield* ask(store.takePositions(id, 0));
    const pending = (yield* ask(store.meta(id)))?.pendingFailover;
    if (pending !== undefined && pending.phase !== "stop") {
      yield* ask(store.setPendingFailover(id, { ...pending, phase: "stop" }));
    }
    return pending !== undefined;
  }, transaction);

  const finishFailover: Threads["Service"]["finishFailover"] = Effect.fn("Threads.finishFailover")(function* (
    id,
    pendingId,
  ) {
    yield* turn(id);
    const thread = yield* meta(id);
    const pending = thread.pendingFailover;
    if (pending?.id !== pendingId) {
      return "gone" as const;
    }

    const at = failoverAt(pending, thread.model);
    if (at === null || at > (yield* Clock.currentTimeMillis)) {
      return "pending" as const;
    }

    const { phase, model, trace, blocked, until, waits = 0 } = pending;
    // Only one thread tries a model after its pause. The others wait on for what comes of that.
    if (phase === "waiting" && thread.model === model && (yield* health.blocked(model))?.state === "half_open") {
      return "pending" as const;
    }
    yield* ask(store.setPendingFailover(id, null));
    if (phase === "stop") {
      yield* ask(inbox.hold(id));
      return "stopped" as const;
    }
    const isOther = thread.model !== model;
    if (phase === "waiting" || isOther) {
      // It may have waited for days, and settings say something else by now.
      const refusal = yield* checkThread(thread).pipe(
        Effect.as(undefined),
        Effect.catchTag("Rejected", ({ detail }) => Effect.succeed(detail)),
      );
      if (refusal !== undefined) {
        yield* ask(inbox.hold(id));
        yield* history.note(id, { _tag: "Failure", isFailover: true, text: refusal });
        return "failed" as const;
      }
      if (!blocked) {
        yield* Effect.orDie(post(thread, { source: "restart", restart: { calls: [], said: [], after: "failed" } }));
      }
      // Whoever has chosen another model meanwhile does not wait for this one any more.
      if (isOther) {
        return { _tag: "Next" as const, model: thread.model, trace: [], waits: 0 };
      }
      return { _tag: "Next" as const, model, trace: trace.slice(0, -1), waits };
    }

    const now = yield* ask(store.choiceOf(id));
    const { settings } = yield* projects.equipped(thread.projectId);
    const found =
      now === undefined || trace.length > settings.failover.maxFailoversPerTurn
        ? undefined
        : yield* nextFor(now, { settings, models: yield* engines.models });
    if (now === undefined || found?.next.model !== pending.target || found.next.profileId !== pending.profileId) {
      yield* ask(inbox.hold(id));
      yield* history.note(id, {
        _tag: "Failure",
        isFailover: true,
        text: `Couldn't switch to ${pending.name}. Check Settings → Models.`,
      });
      return "failed" as const;
    }
    return yield* switchTo(thread, now, found, blocked, trace, trace.at(-1) ?? pending.reason, until);
  }, transaction);

  const resetHealth: Threads["Service"]["resetHealth"] = Effect.fn("Threads.resetHealth")(
    function* (key) {
      yield* ask(store.lockFailovers(key.provider));
      yield* ask(store.resetFailovers(key, yield* Clock.currentTimeMillis));
      return yield* health.resetWithWaits(key);
    },
    transaction,
    Effect.flatten,
  );

  const goBack: Threads["Service"]["goBack"] = Effect.fn("Threads.goBack")(function* (id) {
    yield* turn(id);
    const thread = yield* meta(id);
    const { insteadOf = null } = (yield* ask(store.choiceOf(id))) ?? {};
    const now = yield* Clock.currentTimeMillis;
    if (insteadOf === null || insteadOf.until > now || (yield* history.lastTurn(id)) === "running") {
      return;
    }
    const { choice } = insteadOf;
    const { settings } = yield* projects.equipped(thread.projectId);
    // The profile may say something else by now. One that is deleted leaves what it had.
    const own =
      choice.profileId === null
        ? choice
        : yield* profiles
            .choose({ profile: choice.profileId }, { settings, effort: null })
            .pipe(Effect.catchTag("NotFound", () => Effect.succeed({ ...choice, profileId: null })));
    if (
      (yield* health.blocked(own.model)) === undefined &&
      hindranceOf(settings, yield* engines.models, own) === undefined
    ) {
      yield* ask(store.choose(id, own));
    }
  }, transaction);

  return { fallBack, goBack, resumeFailover, decideFailover, finishFailover, cancelFailover, resetHealth };
});
