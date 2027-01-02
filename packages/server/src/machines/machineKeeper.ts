import { asked, orDieAway } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Stopping } from "../site/Stopping.ts";
import { Changes } from "../changes/Changes.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import { makeMachineComparing } from "./machineComparing.ts";
import type { MachineHolds } from "./machineHolds.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH, phase } from "./machinePhase.ts";
import { makeMachineSteps } from "./machineSteps.ts";
import { isDue, makeMachineWork, mayGoOn } from "./machineWork.ts";
import { makeRoomKeeper } from "./roomKeeper.ts";

export interface Snapshot {
  readonly all: ReadonlyArray<EnvironmentProvider>;
  readonly alive: Effect.Effect<ReadonlyArray<MachineRecord>>;
}

const LOOK_AGAIN = Duration.minutes(1);

/** Whether its project is gone, and nobody wants it for itself. */
const isAbandoned = ({ projectId, kept, wanted }: MachineRecord) => projectId === null && !kept && wanted !== "deleted";

/**
 * Brings machines to where they should be, in the background: one step after another, in rounds, and by comparing them
 * with what their providers have.
 */
export const makeMachineKeeper = Effect.fn("makeMachineKeeper")(function* (holds: MachineHolds, limits: MachineLimits) {
  const stopping = yield* Stopping;
  const store = yield* MachineStore;
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const changes = yield* Changes;
  const steps = yield* makeMachineSteps(limits);
  const work = yield* makeMachineWork(steps);

  const stirred = yield* Queue.sliding<void>(1);
  const changed = Queue.offer(stirred, undefined);
  const stir = Effect.suspend(() => {
    machines.at = 0;
    return changed;
  });
  const comparing = yield* makeMachineComparing(steps, work, stir);
  const room = yield* makeRoomKeeper(limits, stir);

  const rest = Effect.fnUntraced(function* (
    record: MachineRecord,
    now: number,
    nextBy: Effect.Success<MachineLimits["nextOfMany"]>,
    provider?: EnvironmentProvider,
  ) {
    // Several that are archived at once would fill a disk that is almost full.
    const isHeldUp = record.state === "cold" && provider !== undefined && room.isTight(provider);
    if (isHeldUp || holds.isInUse(record.id, now)) {
      return;
    }
    const nextOf = yield* nextBy(record);
    const dueOf = (one: MachineRecord) => {
      const next = nextOf(one);
      return next !== null && next.at <= now ? next.state : undefined;
    };
    if (dueOf(record) === undefined || (record.state === "hot" && (yield* holds.inTurn(record.id, now)))) {
      return;
    }
    yield* records.change(record.id, (latest) => {
      // Somebody may have come back to it since it was read, or have it kept, or its provider may have come back, whose
      // time away is not counted yet.
      const isAsRead = latest.awaySince === null && latest.lastActiveAt <= record.lastActiveAt;
      const due = isAsRead ? dueOf(latest) : undefined;
      return due === undefined ? undefined : { ...AFRESH, wanted: due };
    });
  });

  const check = Effect.fnUntraced(function* (record: MachineRecord) {
    const { id, ref, lastActiveAt } = record;
    const now = yield* Clock.currentTimeMillis;
    if (!isAwake(record) || record.checkouts !== null || ref === null || holds.isInUse(id, now)) {
      return;
    }
    const provider = (yield* providers.all).find((one) => one.id === record.spec.provider);
    if (provider === undefined || provider.away !== undefined) {
      return;
    }
    holds.beforeCheck(id);
    const left = yield* steps.check(record, provider, ref);
    // Even an unsuccessful look counts as an attempt. Missing paths still hold the project.
    yield* records.change(id, (latest) =>
      isAwake(latest) && latest.lastActiveAt === lastActiveAt && latest.checkouts === null
        ? { checkouts: left ?? [] }
        : undefined,
    );
  });

  const snapshot = Effect.all({ all: providers.all, alive: Effect.cached(records.alive) });
  const round = Effect.fnUntraced(function* ({ all, alive: before }: Snapshot) {
    for (const { id } of (yield* before).filter(isAbandoned)) {
      yield* records.change(id, (now) => (isAbandoned(now) ? { ...AFRESH, wanted: "deleted" } : undefined));
    }

    // A provider may come later than this server starts. Until then nothing is wrong with its machines, and while one is
    // away, time stands still for what it made: nothing is to be deleted as soon as it is back.
    const known = new Map(all.map((provider) => [provider.id, provider]));
    // A socket closed by Loft itself is not evidence of an outage on the next start.
    if (!stopping.isStopping()) {
      const present = all.flatMap(({ id, away, connecting }) => (away === undefined || connecting ? [id] : []));
      yield* orDieAway(asked(store.notePresent(present)));
    }
    const now = yield* Clock.currentTimeMillis;
    const nextBy = yield* limits.nextOfMany;
    for (const record of yield* records.alive) {
      yield* rest(record, now, nextBy, known.get(record.spec.provider));
    }
    const alive = yield* records.alive;
    const tightBusy = new Set(
      alive.flatMap((one) => (phase(one).sleepingArchive && one.leaving !== null ? [one.spec.provider] : [])),
    );
    for (const record of alive) {
      const provider = known.get(record.spec.provider);
      if (isDue(record, now) && mayGoOn(record, provider)) {
        if (phase(record).sleepingArchive && provider !== undefined && room.queuePace(provider) !== "free") {
          if (record.leaving === null && tightBusy.has(provider.id)) {
            continue;
          }
          tightBusy.add(provider.id);
        }
        yield* work.start(record.id);
      }
    }
  });

  // What time passed while no server ran is not time that nobody needed them.
  for (const { id } of yield* records.alive) {
    yield* records.change(id, ({ wanted }) => (wanted === "hot" ? { lastActiveAt: "now" } : undefined));
  }

  // One alarm, independent deadlines. A slow provider must not block a wake, nor should a wake poll every provider.
  const scope = yield* Effect.scope;
  const machines = { run: round, at: 0, busy: false };
  const comparison = { run: comparing.compareAll, at: 0, busy: false };
  const jobs = [machines, comparison, { run: room.look, at: 0, busy: false }];
  const poll = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const read = yield* Effect.cached(snapshot);
    const due = jobs.filter((job) => !job.busy && job.at <= now);
    // Remember even a request that comes while the snapshot is being read.
    for (const job of due) {
      job.at = Infinity;
      job.busy = true;
    }
    for (const job of due) {
      const done = Effect.flatMap(Clock.currentTimeMillis, (end) => {
        job.busy = false;
        job.at = Math.min(job.at, end + Duration.toMillis(LOOK_AGAIN));
        return changed;
      });
      yield* read.pipe(
        Effect.flatMap((data) => job.run(data)),
        Effect.catchDefect((defect) => Effect.logError("Machines were not looked at", { defect })),
        Effect.ensuring(done),
        Effect.forkIn(scope),
      );
    }
    const next = Math.min(...jobs.filter((job) => !job.busy).map(({ at }) => at));
    return Duration.millis(Math.max(0, next - (yield* Clock.currentTimeMillis)));
  });
  yield* keepLooking({
    round: poll,
    news: Queue.take(stirred),
    broken: "Machines were not looked at",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  let known: ReadonlySet<EnvironmentProvider> = new Set();
  yield* providers.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* () {
        const now = yield* providers.all;
        for (const provider of now.filter((one) => !known.has(one))) {
          comparing.forget(provider);
          comparison.at = 0;
        }
        known = new Set(now);
        yield* changes.tell("environmentProviders");
        yield* stir;
      }),
    ),
    Effect.forkScoped,
  );

  return {
    /** Has it look now. */
    stir,
    /** Does what is due, and compares all with what providers have. */
    look: Effect.gen(function* () {
      yield* round(yield* snapshot);
      yield* room.look(yield* snapshot);
      yield* comparing.compareAll(yield* snapshot, true);
    }),
    standingOf: comparing.standingOf,
    takenBy: comparing.takenBy,
    queuePace: room.queuePace,
    queueHeldBy: room.queueHeldBy,
    alone: work.alone,
    checkOnSettle: (id: EnvironmentId) => work.alone(id, check).pipe(Effect.ensuring(stir)),
  };
});
export type MachineKeeper = Effect.Success<ReturnType<typeof makeMachineKeeper>>;
