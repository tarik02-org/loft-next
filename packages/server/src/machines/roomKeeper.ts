import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { ShownProvider } from "@loft/domain/Machine";
import type { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import { idle } from "../environments/MakingRoom.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";
import { AtWork } from "../projects/AtWork.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import type { Snapshot } from "./machineKeeper.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH, phase } from "./machinePhase.ts";
import { AT_ONCE } from "./machineQueue.ts";
import { fits, nextForRoom } from "./makingRoom.ts";
import type { Sleeping } from "./makingRoom.ts";
import { nextOf } from "./retention.ts";
import { roomOf } from "./room.ts";

const PACE = { Idle: "free", Archiving: "wait", Stuck: "one" } as const;
type Pace = (typeof PACE)[keyof typeof PACE];

/** Archives machines that sleep before the disk of their provider is full. */
export const makeRoomKeeper = Effect.fn("makeRoomKeeper")(function* (
  limits: MachineLimits,
  stir: Effect.Effect<unknown>,
) {
  const store = yield* MachineStore;
  const records = yield* MachineRecords;
  const providers = yield* EnvironmentProviders;
  const projects = yield* Projects;
  const atWork = yield* AtWork;
  const checkouts = yield* CheckoutStore;
  const atomically = yield* makeAtomically();

  const pace = new Map<ProviderId, Pace>();
  const paceOf = ({ id, keepsFree }: EnvironmentProvider): Pace =>
    keepsFree === undefined ? "free" : (pace.get(id) ?? "wait");
  /** Those where a few can be woken together, though Loft still makes more room there or has given up. */
  const roomy = new Set<ProviderId>();
  const queuePace = (provider: EnvironmentProvider): Pace => (roomy.has(provider.id) ? "free" : paceOf(provider));
  /** What holds up the queue of a person there, once that is known. */
  const queueHeldBy = (provider: EnvironmentProvider): ShownProvider["queue"] => {
    const held = pace.has(provider.id) ? queuePace(provider) : "free";
    return held === "free" ? undefined : held;
  };

  /** Those that somebody may need soon. */
  const spared = Effect.gen(function* () {
    const busy = yield* atWork.projects;
    const attached = new Set(
      (yield* projects.list).filter(({ id }) => busy.has(id)).flatMap(({ environmentIds }) => environmentIds),
    );
    return ({ id, projectId }: MachineRecord) => attached.has(id) || (projectId !== null && busy.has(projectId));
  });

  /** Nothing if it does not say how much room they take, as a program from before there was this. */
  const sleepingOn = Effect.fnUntraced(function* (
    provider: EnvironmentProvider,
    own: ReadonlyArray<MachineRecord>,
    { isShared, now }: { readonly isShared: boolean; readonly now: number },
  ) {
    const there = yield* provider.list;
    const seen = there.filter(({ state }) => state === "cold");
    if (seen.some(({ takes }) => takes === undefined)) {
      return undefined;
    }
    const taken = Arr.reduce(isShared ? there : seen, 0, (sum, { takes = 0 }) => sum + takes);
    const sizes = new Map(seen.map(({ label, takes = 0, toWake = takes }) => [label, { bytes: takes, needs: toWake }]));
    // As much as the queue wakes together, with one that is archived for the room.
    const largest = Arr.reduce(
      [...sizes.values()].toSorted((one, other) => other.needs - one.needs).slice(0, AT_ONCE + 1),
      0,
      (sum, { needs }) => sum + needs,
    );
    const isSpared = yield* spared;
    const asleep = own.filter((record) => phase(record).asleep && sizes.has(record.id));
    // Git said nothing of some, and others came to be known since.
    const known = Map.groupBy(yield* ask(checkouts.at(asleep.map(({ id }) => id))), (one) => one.environmentId);
    const settingsOf = yield* limits.settingsOfMany;
    const sleeping = yield* Effect.forEach(
      asleep,
      Effect.fnUntraced(function* (record): Effect.fn.Return<Sleeping> {
        const settings = yield* settingsOf(record);
        const next = nextOf(record, settings, provider.can);
        return {
          record,
          ...(sizes.get(record.id) ?? { bytes: 0, needs: 0 }),
          isDue: next?.state === "archived" && next.at <= now,
          isUnseen:
            known.get(record.id)?.some(({ path }) => !record.checkouts?.some((one) => one.path === path)) ?? false,
          // Somebody has said that it is never to be archived.
          isSpared: settings.archiveAfterDays === 0 || isSpared(record),
        };
      }),
    );
    return { taken, largest, sleeping };
  });

  const lookAt = Effect.fnUntraced(function* (
    provider: EnvironmentProvider,
    alive: Snapshot["alive"],
    isOpen: boolean,
  ) {
    const { id } = provider;
    const room = yield* roomOf(provider);
    const now = yield* Clock.currentTimeMillis;
    if (!room || (!isOpen && room.free >= room.marks.below)) {
      pace.set(id, "free");
      if (isOpen) {
        yield* ask(store.changeRoom(id, (known) => known && idle(known, now)));
      }
      return;
    }
    const own = (yield* alive).filter(({ spec }) => spec.provider === id);
    const found = yield* sleepingOn(provider, own, { isShared: room.isShared, now });
    if (!found) {
      pace.set(id, "free");
      return;
    }
    if (room.free >= room.marks.below && fits(found.largest, room.toWake)) {
      roomy.add(id);
    } else {
      roomy.delete(id);
    }
    if (pace.get(id) === "free") {
      pace.delete(id);
    }
    for (const record of own) {
      if (phase(record).retryingArchive) {
        yield* records.change(record.id, (latest) =>
          phase(latest).retryingArchive ? { ...AFRESH, wanted: "cold" } : undefined,
        );
      }
    }
    const result = yield* Effect.gen(function* () {
      // A second server must choose before or after this one, never beside it.
      yield* store.lockCount;
      const latest = (yield* store.alive).filter(({ spec }) => spec.provider === id);
      const byId = new Map(latest.map((one) => [one.id, one]));
      const known = (yield* store.rooms).find((one) => one.provider === id);
      const next = nextForRoom({
        provider: id,
        now,
        ...room,
        taken: found.taken,
        room: known,
        records: latest,
        sleeping: found.sleeping.flatMap((one) => {
          const record = byId.get(one.record.id);
          return record === undefined ? [] : [{ ...one, record }];
        }),
      });
      const chosen = next?.going?.id;
      if (chosen !== undefined) {
        const isDue = found.sleeping.some((one) => one.record.id === chosen && one.isDue);
        const changed = yield* store.change(chosen, (record) =>
          phase(record).asleep && !record.kept ? { ...AFRESH, wanted: "archived", archivedEarly: !isDue } : undefined,
        );
        if (!changed) {
          return { pace: known?._tag === "Stuck" ? "one" : "wait", chosen: undefined } as const;
        }
      }
      if (next) {
        yield* store.changeRoom(id, () => next);
      }
      return { pace: PACE[(next ?? known)?._tag ?? "Idle"], chosen };
    }).pipe(atomically, orDieAway);

    pace.set(id, result.pace);
    if (result.chosen !== undefined) {
      yield* records.changed(result.chosen);
      yield* stir;
    }
  });

  const look = Effect.fnUntraced(function* ({ all, alive }: Snapshot) {
    const present = all.filter(({ away }) => away === undefined);
    // One that was away may be full by now.
    for (const id of [...pace.keys(), ...roomy]) {
      if (!present.some((provider) => provider.id === id)) {
        pace.delete(id);
        roomy.delete(id);
      }
    }
    const open = new Set(
      (yield* ask(store.rooms)).filter((one) => one._tag !== "Idle").map(({ provider }) => provider),
    );
    yield* Effect.forEach(
      present,
      (provider) =>
        lookAt(provider, alive, open.has(provider.id)).pipe(
          Effect.catchTag("ProviderError", (error) =>
            Effect.logDebug("A provider did not say how much room it has", { provider: provider.id, error }),
          ),
          Effect.raceFirst(providers.gone(provider)),
        ),
      { concurrency: "unbounded", discard: true },
    );
  });

  return { look, queuePace, queueHeldBy, isTight: (provider: EnvironmentProvider) => paceOf(provider) !== "free" };
});
