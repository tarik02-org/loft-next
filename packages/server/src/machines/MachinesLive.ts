import { ask, asked, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { NotFound, Rejected } from "@loft/domain/error";
import type * as Machine from "@loft/domain/Machine";
import type { ShownRoom } from "@loft/domain/Room";
import { sizeOf } from "@loft/domain/Template";
import type { ThreadId } from "@loft/domain/Thread";
import { isIn, isInNone, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { ProjectId } from "@loft/domain/Project";
import type { EnvironmentProvider, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Catalog } from "../catalog/Catalog.ts";
import { whyOff } from "../environments/mayBeUsed.ts";
import { closedBecause, deleted } from "../environments/door.ts";
import { unavailable } from "../environments/failures.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import type { LeftCheckout } from "../environments/LeftCheckout.ts";
import { sizeOf as sizeOfArchive } from "../environments/MachineArchive.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore, machineCallKey as keyOf } from "../environments/MachineStore.ts";
import type { MachineCall, MachineChange, MachineRecord } from "../environments/MachineStore.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import { MachineStoreLive } from "../environments/MachineStoreLive.ts";
import { Instances } from "../equipment/Instances.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { CheckoutStore } from "../repositories/CheckoutStore.ts";
import type { PlacedCheckout } from "../repositories/CheckoutStore.ts";
import { CheckoutStoreLive } from "../repositories/CheckoutStoreLive.ts";
import { AskedBy } from "./AskedBy.ts";
import { isMade, makeMachineHolds } from "./machineHolds.ts";
import { makeMachineKeeper } from "./machineKeeper.ts";
import { makeMachineLimits } from "./machineLimits.ts";
import { Machines } from "./Machines.ts";
import { phase, transition } from "./machinePhase.ts";
import { makeMachineQueue } from "./machineQueue.ts";
import type { StillWaits } from "./machineQueue.ts";
import { isTooMuch, makeRenewing } from "./renewing.ts";
import { makeResizing } from "./resizing.ts";
import { makeRestOnSettle } from "./restOnSettle.ts";
import { restOf } from "./retention.ts";
import { checkRoom } from "./room.ts";
import { MachineTemplates } from "./MachineTemplates.ts";

const ABOUT = {
  Ssh: { about: "a server of the person's" },
  Local: { about: "the server that Loft itself runs on", shownAs: "Loft's server" },
  Made: { about: "made by Loft from a template", shownAs: "Sandbox" },
  Computer: {
    about: "the person's own computer, on which they choose the folders that agents may work in",
    shownAs: "Loft Link",
  },
};

const TOLD_LATER =
  "You are told here as soon as you can have it, and woken for that. So don't try again and set no timer: go on with something else, or end your turn";

/** Its days in the archive may be over long since, and it would be deleted at once. */
const released = (state: MachineRecord["state"]) => ({
  kept: false,
  ...(state === "archived" || state === "lost" ? { since: "now" as const } : {}),
});
const CHANGED_AGAIN = "Its template changed again, and it would have to be made anew for that";

const gone = (id: string) => new NotFound({ entity: "Environment", id });

/** What was only there in its checkouts as it was put to sleep, of all that are known to be there. */
const unsavedIn = (
  looked: ReadonlyArray<LeftCheckout>,
  known: ReadonlyArray<Pick<PlacedCheckout, "path">>,
): ReadonlyArray<Machine.UnsavedWork> => [
  ...looked.flatMap(({ path, hasChanges, commits, hasNoRemote }) =>
    hasChanges || commits.length > 0 || hasNoRemote
      ? [{ path, hasChanges, unpushed: commits.length, ...(hasNoRemote ? { hasNoRemote } : {}) }]
      : [],
  ),
  ...Array.from(new Set(known.map(({ path }) => path)))
    .filter((path) => !looked.some((one) => one.path === path))
    .map((path) => ({ path, hasChanges: false, unpushed: null })),
];

const shownRoom = (room: MakingRoom): ShownRoom => ({
  ...Struct.pick(room, ["since", "until", "archived", "bytes"]),
  stuck: room.stuck && Struct.pick(room.stuck, ["why", "detail", "unsaved"]),
});

export const makeMachines = Effect.fn("makeMachines")(function* () {
  const store = yield* MachineStore;
  const atomically = yield* makeAtomically();
  const catalog = yield* Catalog;
  const providers = yield* EnvironmentProviders;
  const records = yield* MachineRecords;
  const templates = yield* MachineTemplates;
  const projects = yield* Projects;
  const random = yield* SecureRandom.SecureRandom;
  const marks = yield* MarkStore;
  const checkouts = yield* CheckoutStore;

  yield* (yield* Instances).register({
    list: Effect.gen(function* () {
      const kept = new Set((yield* records.alive).filter((record) => record.kept).map(({ id }) => id));
      return (yield* catalog.environments).map(({ id, name, target, zones, isTurnedOff }): Instance => ({
        ref: refOf(ENV, name),
        kindName: "Environment",
        about: ABOUT[target._tag].about,
        shownAs: target._tag === "Ssh" ? target.host : ABOUT[target._tag].shownAs,
        zones,
        problem: isTurnedOff === true ? whyOff({ target }) : null,
        usual: null,
        place: { page: "environments", row: id },
        canBeMain: true,
        canRename: false,
        isTemporary: target._tag === "Made" && !kept.has(id),
      }));
    }),
  });

  const limits = yield* makeMachineLimits();
  const holds = yield* makeMachineHolds();
  const keeper = yield* makeMachineKeeper(holds, limits);

  /** For a person, or an agent: that it is away is nothing they did wrong. */
  const providerOf = ({ provider }: Pick<MachineRecord["spec"], "provider">, wait = true) =>
    Effect.catchTag(
      providers.get(provider, { wait }),
      "ProviderError",
      ({ detail }) => new Rejected({ reason: { _tag: "Unavailable" }, detail }),
    );
  /** What agents were refused that this server knows to wait, so that not each use of a machine asks for it. */
  const waiting = new Map(
    (yield* orDieAway(asked(store.waits)))
      .filter((wait) => wait.callId === undefined)
      .map((one) => [one.threadId, one.environmentId]),
  );
  /** Why it is refused. An agent is told that it hears once it can have it after all, if that comes by itself. */
  const refusedBecause = Effect.fnUntraced(function* (
    { reason, detail }: Pick<Rejected | ProviderError, "reason" | "detail">,
    { spec, projectId }: Pick<MachineRecord, "projectId"> & { readonly spec: Pick<MachineRecord["spec"], "provider"> },
    environmentId: EnvironmentId | null,
  ) {
    const asker = yield* AskedBy;
    const { provider } = spec;
    const isAway = (yield* providers.all).some(({ id, away }) => id === provider && away !== undefined);
    if (asker === undefined || ((typeof reason === "string" || reason._tag !== "AtLimit") && !isAway)) {
      return detail;
    }
    const { threadId } = asker;
    const ceiling = yield* ask(marks.of(asker));
    yield* orDieAway(asked(store.wait({ threadId, environmentId, projectId, provider, ceiling })));
    waiting.set(threadId, environmentId);
    return `${detail}. ${TOLD_LATER}`;
  });
  const hasIt = Effect.fnUntraced(function* (environmentId: EnvironmentId | null) {
    const { threadId } = (yield* AskedBy) ?? {};
    if (threadId !== undefined && waiting.get(threadId) === environmentId) {
      yield* orDieAway(asked(store.endWait(threadId)));
      waiting.delete(threadId);
    }
  });
  const refuse = (
    environment: Environment,
    record: MachineRecord,
    reason: EnvironmentUnavailable["reason"]["_tag"],
    error: Rejected | ProviderError,
  ) =>
    // One that never was there is given up, and another one asked for.
    Effect.flatMap(refusedBecause(error, record, record.state === "requested" ? null : record.id), (detail) =>
      Effect.fail(unavailable(environment, reason, detail, error)),
    );
  const makerOf = (environment: Environment, record: MachineRecord) =>
    Effect.catchTag(providers.get(record.spec.provider), "ProviderError", (error) =>
      refuse(environment, record, "Unreachable", error),
    );
  const find = Effect.fnUntraced(function* (id: EnvironmentId) {
    const record = yield* records.get(id);
    return record === undefined || record.state === "deleted" || record.wanted === "deleted" ? yield* gone(id) : record;
  });

  /** Has it awake again, or for the first time. */
  const wake = Effect.fnUntraced(function* (
    record: MachineRecord,
    more: Pick<MachineChange, "kept" | "heldUntil" | "since"> = {},
    anyway = false,
  ) {
    yield* providerOf(record.spec);
    yield* Effect.gen(function* () {
      // One that did not start is not counted among those that are awake.
      if (record.wanted !== "hot" || record.problem !== null) {
        yield* limits.checkLimit(record, { id: record.id, anyway });
      }
      yield* records.change(record.id, (now) => transition(now, "hot", more));
    }).pipe(atomically, orDieAway);
    // Heard of before it was stored, it would not be seen.
    yield* records.changed(record.id);
    yield* keeper.stir;
  });

  const resizing = yield* makeResizing(keeper, limits);
  const renewing = yield* makeRenewing(keeper, resizing, limits);

  const update = Effect.fn("Machines.update")(function* (
    id: EnvironmentId,
    { wanted, kept, heldUntil, anyway }: Machine.UpdateMachine,
    isStill?: StillWaits,
  ) {
    const record = yield* find(id);
    // A queued request may have been met already, e.g. by archiving for room.
    if (isStill && (record.state === "archived" || (wanted === "archived" && phase(record).archiving))) {
      return undefined;
    }
    if (kept === false && record.projectId === null) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: `${record.name} has no project that it could go with`,
      });
    }
    const said = {
      ...(kept === undefined ? {} : kept ? { kept } : released(record.state)),
      ...(heldUntil === undefined ? {} : { heldUntil }),
    };
    // All of it or nothing: whoever is refused one thing has changed none.
    if (wanted === "hot") {
      yield* wake(record, said, anyway);
    } else if (wanted === undefined) {
      yield* records.change(id, () => said);
    } else {
      const provider = yield* providerOf(record.spec);
      const to = wanted === "cold" ? restOf(provider.can) : "archived";
      const could = yield* records.change(id, (now) =>
        isStill && !isStill(now) ? undefined : transition(now, to, said),
      );
      if (!could) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `${record.name} isn't awake` });
      }
      yield* keeper.stir;
    }
    return undefined;
  });
  const renew = Effect.fn("Machines.renew")(function* (
    id: EnvironmentId,
    change: Machine.RenewMachine,
    isStill?: StillWaits,
  ) {
    const record = yield* find(id);
    const { target } = yield* Effect.orDie(catalog.environment(id));
    const template = target._tag === "Made" ? yield* templates.get(target.templateId) : yield* gone(id);
    return yield* renewing(record, template, change, isStill);
  });
  const remove = Effect.fn("Machines.remove")(function* (id: EnvironmentId, isStill: StillWaits = () => true) {
    yield* find(id);
    yield* records.change(id, (now) => (isStill(now) ? transition(now, "deleted") : undefined));
    yield* keeper.stir;
  });
  const queue = yield* makeMachineQueue(
    Effect.fnUntraced(function* (id, { to, may = "restart" }, stillWaits) {
      switch (to) {
        case "cold":
        case "archived":
          return yield* update(id, { wanted: to }, stillWaits);
        case "deleted":
          return yield* remove(id, stillWaits);
        case "renewed":
          return isTooMuch(yield* renew(id, { may }, stillWaits), may)
            ? yield* new Rejected({ reason: { _tag: "Invalid" }, detail: CHANGED_AGAIN })
            : undefined;
      }
    }),
    keeper.queuePace,
  );

  const create = Effect.fn("Machines.create")(function* (
    { templateId, projectId, threadId, anyway }: Machine.NewMachine,
    by?: MachineCall,
    newId?: string,
  ) {
    // A program needs the database to sign in. Never wait for it inside the creation transaction.
    if ((yield* providers.all).some((one) => one.connecting)) {
      const template = yield* Effect.option(templates.get(templateId));
      if (template._tag === "Some") {
        yield* Effect.ignore(providers.get(template.value.provider));
      }
    }

    const id = yield* Effect.gen(function* () {
      const mine = by === undefined ? undefined : yield* store.madeBy(by);
      if (mine !== undefined) {
        return mine;
      }
      const template = yield* templates.get(templateId);
      const { name, zones: open, id: _id, growsTo: _growsTo, follows: _follows, ...spec } = template;
      yield* checkRoom(yield* providerOf(spec, false), sizeOf(spec));
      // What it comes to know there must not reach the other zones of the template.
      const own = projectId === null ? undefined : (yield* projects.get(projectId)).zoneId;
      const zones = own === undefined ? open : isIn(open, own) ? onlyIn(own) : NO_ZONE;
      if (isInNone(zones)) {
        return yield* new Rejected({ reason: { _tag: "OutsideZone" }, detail: `${name} isn't available in this zone` });
      }
      if (by !== undefined) {
        // Another server may have committed the same call while we checked the provider.
        yield* store.lockCount;
        const made = yield* store.madeBy(by);
        if (made !== undefined) {
          return made;
        }
      }
      yield* limits.checkLimit({ projectId, zones, spec }, { anyway: anyway ?? false });
      const created = yield* Effect.gen(function* () {
        const suffix = (yield* random.uuidV4()).slice(0, 4);
        const target = { _tag: "Made", templateId } as const;
        return yield* catalog.createEnvironment({ name: `${name}-${suffix}`, target, zones }, newId);
      }).pipe(
        Effect.retry({ times: 5, while: (error) => error._tag === "Rejected" && error.reason._tag === "NameTaken" }),
      );
      yield* store.add({ id: created.id, spec, projectId, kept: projectId === null, by });
      if (projectId !== null) {
        yield* projects.bring(projectId, {
          environmentIds: [created.id],
          by: by === undefined ? "person" : "agent",
          threadId: by?.threadId ?? threadId,
        });
      }
      return created.id;
    }).pipe(atomically, orDieAway);
    yield* records.changed(id);
    yield* keeper.stir;
    return yield* Effect.orDie(catalog.environment(id));
  });

  const refusal = (input: Machine.NewMachine) =>
    Effect.fnUntraced(function* (error: Rejected) {
      const spec = yield* templates.get(input.templateId);
      const detail = yield* refusedBecause(error, { spec, projectId: input.projectId }, null);
      return yield* new Rejected({ reason: error.reason, detail });
    });

  const turns = new Map<string, Queue.Queue<void>>();

  const waitToCreate: Machines["Service"]["waitToCreate"] = Effect.fn("Machines.waitToCreate")(
    function* (by, input, leave) {
      const turn = yield* Queue.sliding<void>(1);
      const key = keyOf(by);
      let queued = false;
      return yield* Effect.gen(function* () {
        turns.set(key, turn);
        for (;;) {
          const made = create(input, by).pipe(Effect.catchReason("Rejected", "AtLimit", () => Effect.undefined));
          const result = yield* queued ? made : made.pipe(Effect.catchTag("Rejected", refusal(input)));
          if (result !== undefined) {
            yield* hasIt(null);
            return result;
          }
          if (!queued) {
            const { templateId, projectId } = input;
            const { provider } = yield* templates.get(templateId);
            yield* leave(ask(store.queueCreation(by, { templateId, provider }, projectId)));
            queued = true;
          }
          yield* Queue.take(turn);
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (turns.get(key) === turn) {
              turns.delete(key);
            }
          }),
        ),
      );
    },
  );

  const giveTurn = Effect.fn("Machines.giveTurn")((by: MachineCall) =>
    Effect.suspend(() => {
      const turn = turns.get(keyOf(by));
      return turn === undefined ? Effect.succeed(false) : Queue.offer(turn, undefined);
    }),
  );

  const resumeCreation = Effect.fnUntraced(function* (by: MachineCall) {
    const request = yield* ask(store.creation(by));
    if (request !== undefined) {
      // Plugins register after calls have already been taken up.
      yield* providers.changes.pipe(
        Stream.filterEffect(() => Effect.isSuccess(providers.get(request.provider))),
        Stream.runHead,
      );
    }
    return request;
  });

  const endCreation = Effect.fnUntraced(function* (by: MachineCall, cancel: boolean) {
    if (cancel) {
      const id = yield* ask(store.madeBy(by));
      if (id !== undefined) {
        yield* Effect.ignore(remove(id));
      }
    }
    yield* ask(store.endCreation(by));
  });

  const providersInMachines = Effect.gen(function* () {
    const alive = yield* records.alive;
    const rooms = yield* ask(store.rooms);
    const shown =
      (isOff: boolean) =>
      (provider: EnvironmentProvider): Machine.ShownProvider => {
        const { id, name, can, most, gives, copies = "always" } = provider;
        const heldBy = keeper.queueHeldBy(provider);
        const made = alive.filter(({ spec }) => spec.provider === id).length;
        const room = rooms.find((one) => one.provider === id);
        return {
          id,
          name,
          ...(isOff ? { isOff } : {}),
          can,
          ...(most === undefined ? {} : { most }),
          gives,
          copies,
          made,
          ...keeper.standingOf(id),
          ...(room === undefined ? {} : { room: shownRoom(room) }),
          ...(heldBy === undefined ? {} : { queue: heldBy }),
        };
      };
    return [...(yield* providers.all).map(shown(false)), ...(yield* providers.off).map(shown(true))];
  });

  const createInMachines: Machines["Service"]["create"] = Effect.fnUntraced(function* (input, by, newId) {
    return yield* create(input, by, newId).pipe(Effect.tap(hasIt(null)), Effect.catchTag("Rejected", refusal(input)));
  });

  const listInMachines = Effect.gen(function* () {
    const all = yield* providers.all;
    const off = new Set((yield* providers.off).map(({ id }) => id));
    const alive = yield* records.alive;
    const looked = alive.filter((record) => record.state !== "hot" && record.checkouts !== null).map(({ id }) => id);
    const places = Map.groupBy(yield* ask(checkouts.at(looked)), ({ environmentId }) => environmentId);
    const nextOf = yield* limits.nextOfMany;
    return yield* Effect.forEach(
      alive,
      Effect.fnUntraced(function* (record) {
        const { id: environmentId, spec, state, archive } = record;
        const { shown, early } = phase(record);
        const { can, away } = all.find(({ id }) => id === spec.provider) ?? {};
        return {
          environmentId,
          ...Struct.pick(record, ["spec", "fromTemplate", "projectId", "kept", "wanted", "problem", "heldUntil"]),
          ...(record.renewing === null ? {} : { isRenewing: true as const }),
          state: shown,
          isAway: can === undefined || away !== undefined,
          ...(away === undefined ? {} : { whyAway: away }),
          ...(off.has(spec.provider) ? { isOff: true as const } : {}),
          keepsPrograms: state === "cold" ? record.keepsPrograms : (can?.suspend ?? false),
          archive: archive === null ? null : { at: archive.at, size: sizeOfArchive(archive) },
          ...(early ? { isEarly: true as const } : {}),
          next: (yield* nextOf(record))(record),
          ...(record.queued === null ? {} : { queued: { to: record.queued.to, refused: record.queued.refused } }),
          ...(record.checkouts === null || state === "hot"
            ? {}
            : { unsaved: unsavedIn(record.checkouts, places.get(environmentId) ?? []) }),
          ...(record.ref === null ? {} : keeper.takenBy(environmentId)),
        };
      }),
    );
  });

  /** Has it wake if it sleeps, and waits until it is awake or could not be. */
  const awaken = Effect.fnUntraced(function* (environment: Environment, record: MachineRecord) {
    const { id } = environment;
    const present = makerOf(environment, record);
    if (!isAwake(record)) {
      const reason = closedBecause(environment, record);
      if (reason?.reason._tag === "Gone") {
        return yield* reason;
      }
      yield* present;
      yield* wake(record);
    }
    const provider = yield* present;
    const settled = records.until(id, (now) => !now || phase(now).wakeResolved);
    const latest =
      (yield* Effect.raceFirst(
        settled,
        // If it was replaced while waking, only a fresh row can say whether the wake succeeded.
        Effect.andThen(providers.gone(provider), Effect.andThen(present, records.get(id))),
      )) ?? (yield* deleted(environment));
    const closed = closedBecause(environment, latest);
    return closed === undefined ? latest : yield* closed;
  });

  const use = Effect.fn("Machines.use")(function* (environment: Environment) {
    if (!isMade(environment)) {
      return;
    }
    const { id } = environment;
    const record = (yield* holds.touchAwake(id)) ?? (yield* deleted(environment));
    const latest = yield* Effect.catchTag(awaken(environment, record), "Rejected", (error) =>
      refuse(environment, record, "Asleep", error),
    );
    const { longestRunHours } = yield* limits.settingsOf(latest);
    yield* holds.hold(id, Duration.hours(longestRunHours));
    yield* hasIt(id);
  });

  const wakeInMachines: Machines["Service"]["wake"] = Effect.fn("Machines.wake")(function* (environment) {
    if (!isMade(environment)) {
      return { _tag: "Awake" };
    }
    const record = (yield* holds.touchAwake(environment.id)) ?? (yield* deleted(environment));
    // One on its way there has ended its programs already. One that only waits for its turn sleeps with them.
    if (record.wanted === "archived" && (record.state === "archived" || record.leaving !== null)) {
      return { _tag: "Archived" };
    }
    return yield* awaken(environment, record).pipe(
      Effect.as({ _tag: "Awake" } as const),
      Effect.catchReason("Rejected", "AtLimit", () => Effect.succeed({ _tag: "Full" } as const)),
      Effect.catchTag("Rejected", (error) => refuse(environment, record, "Asleep", error)),
    );
  });

  const mayBeReached = Effect.fn("Machines.mayBeReached")(function* (environment: Environment) {
    const record = isMade(environment) ? yield* records.get(environment.id) : undefined;
    yield* record === undefined ? Effect.void : makerOf(environment, record);
  });

  const gives: Machines["Service"]["gives"] = Effect.fn("Machines.gives")(function* ({ id, target }) {
    switch (target._tag) {
      case "Local":
      case "Ssh":
        return ["agent", "environment"];
      case "Computer":
        return ["environment"];
      case "Made": {
        const record = yield* records.get(id);
        const provider = (yield* providers.all).find((one) => one.id === record?.spec.provider);
        // The way for keys is Loft's own: over the daemon, whoever made the machine.
        return provider === undefined ? [] : ["agent", ...provider.gives];
      }
    }
  });

  const copiesInMachines = Effect.fn("Machines.copies")(function* ({ id, target, copies = "bySize" }: Environment) {
    if (target._tag !== "Made") {
      return copies;
    }
    const spec = (yield* records.get(id))?.spec;
    return (
      spec?.copies ?? (yield* providers.all).find((provider) => provider.id === spec?.provider)?.copies ?? "always"
    );
  });

  const watch = Effect.fn("Machines.watch")(function* (environment: Environment, projectId: ProjectId) {
    const record = isMade(environment) ? yield* records.get(environment.id) : undefined;
    if (record !== undefined) {
      const { longestRunHours } = yield* limits.settingsOf(record);
      yield* holds.hold(environment.id, Duration.hours(longestRunHours), projectId);
    }
  });

  const slept = Effect.fnUntraced(function* (environment: Environment) {
    return yield* isMade(environment)
      ? Effect.asVoid(records.until(environment.id, (record) => record === undefined || !isAwake(record)))
      : Effect.never;
  });

  const rested = Effect.fnUntraced(function* (environment: Environment) {
    return yield* isMade(environment)
      ? Effect.map(
          records.until(
            environment.id,
            (record) =>
              closedBecause(environment, record) === undefined ||
              closedBecause(environment, record)?.reason._tag === "Gone" ||
              (record?.state !== "hot" && record?.keepsPrograms !== true),
          ),
          (record) => record !== undefined && isAwake(record),
        )
      : Effect.succeed(true);
  });

  const updateInMachines: Machines["Service"]["update"] = Effect.fnUntraced(function* (id, change) {
    return yield* update(id, change);
  });

  const resize: Machines["Service"]["resize"] = Effect.fn("Machines.resize")(function* (id, change) {
    const record = yield* find(id);
    return yield* resizing(record, yield* providerOf(record.spec), change);
  });

  const renewInMachines: Machines["Service"]["renew"] = Effect.fnUntraced(function* (id, change) {
    return yield* renew(id, change);
  });

  const removeInMachines = Effect.fnUntraced(function* (id: EnvironmentId) {
    return yield* remove(id);
  });

  const changeMany: Machines["Service"]["changeMany"] = Effect.fn("Machines.changeMany")(function* ({
    environmentIds,
    to,
    may,
    newId,
  }) {
    const at = yield* Clock.currentTimeMillis;
    const change = ({ projectId, state, wanted, askedBy }: MachineRecord): MachineChange | undefined => {
      // Somebody may have woken it since the same request came first, and this would delete what is new in it.
      if (wanted === "deleted" || (newId !== undefined && askedBy === newId)) {
        return undefined;
      }
      const by = newId === undefined ? {} : { askedBy: newId };
      switch (to) {
        case "kept":
          return { ...by, kept: true };
        case "released":
          return projectId === null ? undefined : { ...by, ...released(state) };
        case "cold":
        case "archived":
        case "deleted":
        case "renewed":
          return { ...by, queued: { to, ...(may === undefined ? {} : { may }), at, refused: null } };
      }
    };
    yield* Effect.forEach(environmentIds, (id) => records.change(id, change), { discard: true });
    yield* queue.stir;
  });

  const stopMany = Effect.fn("Machines.stopMany")(function* (ids: ReadonlyArray<EnvironmentId>) {
    for (const id of ids) {
      yield* records.change(id, ({ queued }) => (queued === null ? undefined : { queued: null }));
    }
  });

  const isDeleted = Effect.fn("Machines.isDeleted")((projectId: ProjectId, name: string) =>
    orDieAway(asked(store.hadDeleted(projectId, name))),
  );

  const needsNone = Effect.fnUntraced(function* (id: ThreadId) {
    waiting.delete(id);
    yield* orDieAway(asked(store.endWait(id)));
  });

  const { restOnSettle, inUseOnSettle, checkOnSettle } = yield* makeRestOnSettle(holds, keeper);
  const { touch } = holds;
  const look = Effect.andThen(keeper.look, queue.stir);

  return Machines.of({
    waitToCreate,
    giveTurn,
    resumeCreation,
    endCreation,
    providers: providersInMachines,
    create: createInMachines,
    list: listInMachines,
    use,
    wake: wakeInMachines,
    mayBeReached,
    gives,
    copies: copiesInMachines,
    restOnSettle,
    inUseOnSettle,
    checkOnSettle,
    watch,
    touch,
    slept,
    rested,
    update: updateInMachines,
    resize,
    renew: renewInMachines,
    remove: removeInMachines,
    changeMany,
    stopMany,
    isDeleted,
    needsNone,
    look,
  });
});

export const MachinesLive = Layer.effect(Machines, makeMachines()).pipe(
  Layer.provide(Layer.mergeAll(MachineStoreLive, CheckoutStoreLive, MarkStoreLive)),
);
