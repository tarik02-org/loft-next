import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { StorageId } from "@loft/domain/Storage";
import * as Template from "@loft/domain/Template";
import { foldersThatStay } from "@loft/domain/templateUpdate";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Blobs } from "../blobs/Blobs.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { makeWorkplaces } from "../environments/workplaces.ts";
import type { Workplace } from "../environments/workplaces.ts";
import type { Archive } from "../environments/MachineArchive.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineChange, MachineRecord } from "../environments/MachineStore.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import { makeArchives } from "./archive.ts";
import { makeImageLogins } from "./imageLogins.ts";
import { lookAtCheckouts } from "./leftCheckouts.ts";
import type { MachineLimits } from "./machineLimits.ts";
import { AFRESH, ARRIVED, phase } from "./machinePhase.ts";
import { fits, withFailure, wouldLoseWork } from "./makingRoom.ts";
import { restOf } from "./retention.ts";
import { roomOf } from "./room.ts";

const SETUP_TIMEOUT = Duration.minutes(20);
const STAYS_BEHIND = "An older archive of a machine was left behind";

const afterAttempts = (attempts: number) => Math.min(10 * 60_000, 5000 * 2 ** attempts);

const refused = (detail: string) => new ProviderError({ reason: "Refused", detail });
const tail = (text: string) => text.trim().split("\n").slice(-10).join("\n").slice(-1000);

const seenAs = (provider: EnvironmentProvider, id: EnvironmentId) =>
  Effect.map(provider.list, (all) => all.find(({ label }) => label === id));

/** All that may have something of it. */
const storagesOf = ({ storage, alsoIn }: Archive): ReadonlyArray<StorageId> =>
  alsoIn === undefined ? [storage] : [storage, alsoIn];

/** Of one that is on its way to be made anew, also those that it gets. */
const foldersToKeep = ({ spec, renewing }: MachineRecord) => foldersThatStay(spec, renewing?.spec ?? spec);

/** What one step does to bring a machine to where it should be, and what becomes of it if that fails. */
export const makeMachineSteps = Effect.fn("makeMachineSteps")(function* (limits: MachineLimits) {
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const records = yield* MachineRecords;
  const atomically = yield* makeAtomically();
  const blobs = yield* Blobs;
  const archives = yield* makeArchives();
  const workIn = yield* makeWorkplaces();
  const accessTo = yield* makeImageLogins();
  const checkouts = yield* CheckoutStore;
  const machines = yield* MachineStore;

  /** What is only in its checkouts, for when it cannot be asked any more without waking it. */
  const pathsOf = (id: EnvironmentId) =>
    Effect.map(ask(checkouts.at([id])), (rows) => [...new Set(rows.map(({ path }) => path))]);
  const check = Effect.fnUntraced(function* (record: MachineRecord, provider: EnvironmentProvider, ref: string) {
    return yield* lookAtCheckouts(workIn({ provider, ref }, record), yield* pathsOf(record.id), foldersToKeep(record));
  });

  /** Makes it ready to work in. All of it may run again after it was cut off. */
  const prepare = Effect.fnUntraced(function* (
    at: Workplace,
    { id, archive, spec: { setup, folders } }: MachineRecord,
  ) {
    const missing = yield* at.missing(["bash", "tar", "gzip"]);
    if (missing.length > 0) {
      return yield* refused(`The image has no ${missing.join(" and no ")}, which Loft needs there`);
    }
    const made = yield* at.run(["mkdir", "-p", "--", ...folders.map(at.pathOf)]);
    if (made.exitCode !== 0) {
      return yield* refused(`Couldn't create its folders: ${tail(made.error)}`);
    }
    if (archive !== null) {
      yield* archives.restore(id, at, archive);
    }
    if (setup.trim() !== "") {
      const ran = yield* at.run(["bash", "-c", setup], SETUP_TIMEOUT);
      if (ran.exitCode !== 0) {
        const said = tail(ran.error) || tail(ran.text);
        return yield* refused(`The setup script ended with exit code ${ran.exitCode}: ${said}`);
      }
    }
    return undefined;
  });

  const make = Effect.fnUntraced(function* (record: MachineRecord, provider: EnvironmentProvider) {
    const { id, spec } = record;
    const seen = yield* seenAs(provider, id);
    const { coolAfterMinutes, longestRunHours } = yield* limits.settingsOf(record);
    const ref =
      seen?.ref ??
      (yield* provider.create({
        label: id,
        image: spec.image,
        access: yield* accessTo(record),
        ...Template.sizeOf(spec),
        abandonedAfter: Duration.sum(Duration.hours(longestRunHours), Duration.minutes(2 * coolAfterMinutes)),
      }));
    yield* records.change(id, () => ({ ref }));
    if (seen?.state === "cold") {
      yield* provider.start(ref);
    }
    yield* Effect.scoped(Effect.flatMap(workIn({ provider, ref }, record), (at) => prepare(at, record)));
  });

  /**
   * To be said before a provider takes a machine away from who works there. Answers whether it may: whoever wanted
   * something else before keeps the machine, and whoever comes later waits until it was started again. It also stays if it
   * was given other folders meanwhile, which its archive does not have.
   */
  const leave = (record: MachineRecord, change: MachineChange) =>
    records.change(record.id, (now) =>
      now.wanted === record.wanted && Equal.equals(foldersToKeep(now), foldersToKeep(record)) ? change : undefined,
    );

  /** Removes a machine whose archive is known to be whole, however often it takes. */
  const giveUp = Effect.fnUntraced(function* (
    id: EnvironmentId,
    provider: EnvironmentProvider,
    ref: string,
    archive: Archive,
    storages: ReadonlyArray<StorageId> = storagesOf(archive),
  ) {
    yield* connections.forget(id);
    yield* provider.destroy(ref);
    yield* records.change(id, ({ wanted, renewing }) => {
      const archived = { ...ARRIVED, state: "archived", ref: null } as const;
      if (!renewing || wanted === "deleted") {
        return { ...archived, wanted: wanted === "cold" ? "archived" : wanted };
      }
      const { wakes, ...template } = renewing;
      return { ...archived, ...template, renewing: null, wanted: wakes ? "hot" : "archived" };
    });
    // An older one that stays behind is in nobody's way, and goes with the machine.
    for (const storage of storages) {
      yield* Effect.ignore(archives.clear(id, storage, archive), { log: "Warn", message: STAYS_BEHIND });
    }
  });

  /** What is known of the room of its provider, if it is archived for that. */
  const roomFor = Effect.fnUntraced(function* ({ id, spec, wanted }: MachineRecord) {
    const room =
      wanted === "archived" ? (yield* ask(machines.rooms)).find((one) => one.provider === spec.provider) : undefined;
    return room !== undefined && room._tag !== "Idle" && room.going?.id === id ? room.going : undefined;
  });

  /** One that is woken takes more room for a while. */
  const mayWake = Effect.fnUntraced(function* (record: MachineRecord, provider: EnvironmentProvider) {
    if (record.state !== "cold" || record.leaving !== null || provider.keepsFree === undefined) {
      return;
    }
    const going = yield* roomFor(record);
    const room = yield* roomOf(provider);
    if (
      room === undefined ||
      (going === undefined && room.free >= room.marks.below && room.toWake >= room.marks.below)
    ) {
      return;
    }
    const { takes, toWake: needs = takes } = (yield* seenAs(provider, record.id)) ?? {};
    if (needs !== undefined && !fits(needs, room.toWake)) {
      return yield* refused("There is too little room left to wake it, which it takes to archive it");
    }
  });

  /** Stores the folders, reads them back, and only then gives up the machine. */
  const store = Effect.fnUntraced(function* (record: MachineRecord, provider: EnvironmentProvider, ref: string) {
    const { id, state } = record;
    const folders = foldersToKeep(record);
    yield* mayWake(record, provider);
    // If this server stood still, another one may have archived it by now.
    const isAsItWas = Effect.map(
      records.get(id),
      (now) => now?.leaving === record.leaving && now.ref === ref && now.archive?.id === record.archive?.id,
    );
    // What a server left that was killed in the middle of one takes the room of the next.
    yield* Effect.ignore(archives.clear(id, yield* blobs.fresh, record.archive ?? undefined, isAsItWas), {
      log: "Warn",
      message: "What was left of an earlier archive is still there",
    });
    if (state === "cold") {
      // Its programs end, which is not to be in vain.
      yield* archives.check(id);
    }
    if (!(yield* leave(record, { leaving: "stopping" }))) {
      return;
    }
    yield* connections.forget(id);
    yield* provider.start(ref);
    yield* records.change(id, () => ({ keepsPrograms: false }));
    const { archive, left } = yield* Effect.gen(function* () {
      if (provider.endPrograms !== undefined) {
        yield* Effect.ignore(provider.endPrograms(ref), { log: "Warn", message: "Programs ran on beside an archive" });
      }
      const at = yield* workIn({ provider, ref }, record);
      // What still writes would leave halves of files in it.
      yield* at.endTerminals;
      const paths = yield* pathsOf(id);
      const leaves = yield* lookAtCheckouts(Effect.succeed(at), paths, folders);
      const isUnseen = leaves === null || paths.some((path) => !leaves.some((one) => one.path === path));
      // Its programs ran on for a moment, before it slept and now.
      if ((isUnseen || wouldLoseWork(leaves, folders)) && (yield* roomFor(record)) !== undefined) {
        yield* records.change(id, () => ({ checkouts: leaves }));
        return yield* refused("It has work that its archive would lose");
      }
      return { archive: yield* archives.save(id, at, folders), left: leaves ?? record.checkouts };
    }).pipe(
      Effect.scoped,
      // It is tried again later, and costs no more until then than it did before.
      Effect.tapError(() =>
        state === "cold"
          ? Effect.ignore(provider.cool(ref), { log: "Warn", message: "A machine was left awake" })
          : Effect.void,
      ),
    );
    // Before anything is lost it is known where the rest is.
    yield* records.change(id, () => ({ archive, checkouts: left }));
    // Otherwise it is still there: somebody needs it after all, or it is archived once more.
    if (yield* leave(record, { leaving: "destroying" })) {
      const older = record.archive === null ? [] : storagesOf(record.archive);
      yield* giveUp(id, provider, ref, archive, [...storagesOf(archive), ...older]);
    }
  });

  const arrive = (id: EnvironmentId, state: MachineRecord["state"], more: MachineChange) =>
    records.change(id, () => ({ ...ARRIVED, state, ...more }));

  const step = Effect.fnUntraced(function* (record: MachineRecord, provider: EnvironmentProvider) {
    const { id, ref, wanted, leaving, archive } = record;
    if (leaving === "destroying" && wanted !== "deleted" && ref !== null && archive !== null) {
      return yield* giveUp(id, provider, ref, archive);
    }
    switch (wanted) {
      case "hot":
        // One that is awake comes here only if it may have been stopped.
        if (phase(record).canStart && ref !== null) {
          yield* provider.start(ref);
        } else {
          yield* make(record, provider);
        }
        return yield* arrive(id, "hot", { lastActiveAt: "now", checkouts: null, archivedEarly: false });
      case "archived":
      case "cold": {
        if (ref === null) {
          return yield* new ProviderError({ reason: "Missing", detail: "It has no name" });
        }
        if (wanted === "archived") {
          return yield* store(record, provider, ref);
        }
        // One that was cut off on its way may sleep already.
        const left = leaving === null ? yield* check(record, provider, ref) : record.checkouts;
        if (!(yield* leave(record, { leaving: "stopping", checkouts: left }))) {
          return undefined;
        }
        // Whoever still has a connection open would keep it awake, or be cut off in the middle of something.
        yield* connections.forget(id);
        const kept = yield* provider.cool(ref);
        // One that was to be archived, and sleeps on, may have lost them for that.
        const hadPrograms = record.state !== "cold" || record.keepsPrograms;
        return yield* arrive(id, "cold", { keepsPrograms: kept === "programs" && hadPrograms });
      }
      case "deleted": {
        yield* connections.forget(id);
        // One whose making was cut off has no name here yet. If the provider cannot tell, one that it has after all is
        // destroyed once it is seen there, as nothing is known of it any more.
        const left = ref ?? (yield* Effect.orElseSucceed(seenAs(provider, id), () => undefined))?.ref;
        if (left !== undefined) {
          yield* provider.destroy(left);
        }
        if (archive !== null) {
          yield* Effect.forEach(storagesOf(archive), (storage) => archives.clear(id, storage), { discard: true });
        } else {
          // A server that was killed in the middle of the first one has left parts of it.
          yield* Effect.ignore(archives.clear(id, yield* blobs.fresh), { log: "Warn", message: STAYS_BEHIND });
        }
        yield* Effect.andThen(
          catalog.retireEnvironment(id),
          arrive(id, "deleted", { ref: null, keepsPrograms: false, archive: null }),
        ).pipe(atomically, orDieAway);
        return yield* records.changed(id);
      }
    }
  });

  /** The provider does not have it, and nothing here can bring it back. */
  const lose = Effect.fnUntraced(function* ({ id, name, archive }: MachineRecord) {
    yield* connections.forget(id);
    yield* Effect.logWarning("A machine is gone at its provider", { environmentId: id, environment: name });
    const rest = archive === null ? ("cold" as const) : ("archived" as const);
    yield* records.change(id, ({ wanted }) => ({
      ...ARRIVED,
      state: archive === null ? "lost" : "archived",
      wanted: wanted === "deleted" ? wanted : rest,
      ref: null,
      keepsPrograms: false,
      renewing: null,
      problem:
        archive === null
          ? "Its provider no longer has this sandbox, and its contents are lost"
          : `Its provider no longer has this sandbox. Its folders are kept as of ${Iso.of(archive.at)}`,
    }));
  });

  const fail = Effect.fnUntraced(function* (
    record: MachineRecord,
    provider: EnvironmentProvider,
    error: ProviderError,
  ) {
    const { reason, detail } = error;
    const { id, name, wanted, leaving, attempts } = record;
    if (reason === "Missing" && phase(record).canStart && wanted !== "deleted") {
      return yield* lose(record);
    }
    yield* Effect.logWarning("A machine is not where it should be", {
      environmentId: id,
      environment: name,
      wanted,
      reason,
      error,
    });
    // Once its archive is whole, which may be since this began, it only has to go.
    const latest = (yield* records.get(id)) ?? record;
    if (latest.leaving !== "destroying" && (yield* roomFor(record)) !== undefined) {
      yield* ask(machines.changeRoom(record.spec.provider, (room) => room && withFailure(room, id, detail)));
      // It sleeps on, and another one has its turn: this may be tried again only once there is room for it.
      return yield* records.change(id, (now) =>
        now.wanted === wanted ? { ...AFRESH, wanted: "cold", archivedEarly: false } : undefined,
      );
    }
    if (wanted !== "hot" || leaving !== null) {
      // It may cost something for as long as it is there, so this is tried for ever. One that somebody came for and that
      // does not start may still run, and goes back to where it was going.
      const tryAt = (yield* Clock.currentTimeMillis) + afterAttempts(attempts);
      return yield* records.change(id, (now) =>
        // Who came meanwhile is not to be told of it, as the machine is started for them now.
        now.wanted === wanted
          ? {
              problem: detail,
              attempts: now.attempts + 1,
              tryAt,
              wanted: wanted === "hot" ? restOf(provider.can) : wanted,
            }
          : undefined,
      );
    }
    // Whoever needed it is told now, and nobody waits for it any more: it is woken again when somebody asks.
    if (phase(record).canStart) {
      return yield* records.change(id, (now) =>
        now.wanted === "hot" && (now.state === "hot" || now.state === "cold")
          ? { problem: detail, wanted: now.state }
          : undefined,
      );
    }
    const { ref } = latest;
    if (ref !== null) {
      yield* provider
        .destroy(ref)
        .pipe(
          Effect.andThen(records.change(id, () => ({ ref: null }))),
          Effect.ignore({ log: "Warn", message: "A machine that did not start is still at its provider" }),
        );
    }
    return yield* records.change(id, (now) =>
      now.wanted === "hot"
        ? { problem: detail, tryAt: null, wanted: now.state === "archived" ? "archived" : "hot" }
        : undefined,
    );
  });

  return { step, lose, fail, check };
});
export type MachineSteps = Effect.Success<ReturnType<typeof makeMachineSteps>>;
