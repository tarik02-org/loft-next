import type { EnvironmentId } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import * as Settings from "@loft/domain/Settings";
import type { MachineSpec } from "@loft/domain/Template";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import type { MachineRecord, MachineWait } from "../environments/MachineStore.ts";
import { Projects } from "../projects/Projects.ts";
import { AskedBy } from "./AskedBy.ts";
import { inLine, inTheWay, isFirm, neverFits } from "./awakePlaces.ts";
import type { Sleeper, Wish } from "./awakePlaces.ts";
import { costsOf, SLEEPS, whyNever, whyNot } from "./limitWords.ts";
import { MachineTemplates } from "./MachineTemplates.ts";
import { nextOf } from "./retention.ts";

type Placed = Pick<MachineRecord, "projectId" | "zones">;
type Shared = Pick<Catalog["Service"], "defaults" | "zones">;
type Sized = Pick<MachineSpec, "provider" | "cpus" | "memoryMb">;

/** What holds for a machine: what its project has, or else its zone if it is of one alone. */
const settingsBy = (settingsIn: Projects["Service"]["settingsIn"], { defaults, zones: allZones }: Shared) =>
  Effect.fnUntraced(function* ({ projectId, zones }: Placed) {
    const own =
      projectId === null
        ? undefined
        : yield* settingsIn(projectId).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
    if (own !== undefined) {
      return own;
    }
    const { settings: shared, presets } = yield* defaults;
    const [zone] =
      zones._tag === "Only" && zones.zoneIds.length === 1 ? (yield* allZones).filter(({ id }) => isIn(zones, id)) : [];
    return Settings.resolve(Settings.layersOf(shared, zone, [], presets));
  });

/** What settings say of machines: how long each stays as it is, and how many may be awake. */
export const makeMachineLimits = Effect.fn("makeMachineLimits")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const providers = yield* EnvironmentProviders;
  const records = yield* MachineRecords;
  const store = yield* MachineStore;
  const templates = yield* MachineTemplates;

  const settingsAt = settingsBy(projects.settingsIn, catalog);
  /** For who asks of many: what settings say is read once, and not for each. */
  const settingsAtMany = Effect.gen(function* () {
    const shared = { defaults: yield* Effect.cached(catalog.defaults), zones: yield* Effect.cached(catalog.zones) };
    return settingsBy(yield* projects.settingsOfMany, shared);
  });
  const ofMachines = (at: typeof settingsAt) => (record: Placed & { readonly spec: Pick<MachineSpec, "retention"> }) =>
    Effect.map(at(record), (settings) => Settings.machineSettings(settings, record.spec.retention));
  const settingsOf = ofMachines(settingsAt);
  const settingsOfMany = Effect.map(settingsAtMany, ofMachines);

  /**
   * Says what becomes of a machine by itself, by what is known of it now and what settings say of it. Nothing while its
   * provider is away: that time does not count.
   */
  const nextOfMany = Effect.map(settingsOfMany, (settingsOfOne) =>
    Effect.fnUntraced(function* (record: MachineRecord) {
      const provider = yield* Effect.option(providers.get(record.spec.provider, { wait: false }));
      const settings = yield* settingsOfOne(record);
      return (latest: MachineRecord) =>
        provider._tag === "None" ? null : nextOf(latest, settings, provider.value.can);
    }),
  );

  /** Nobody could put one to sleep whose provider is away. */
  const present = Effect.map(
    providers.all,
    (all) => new Map(all.flatMap((one) => (one.away === undefined ? [[one.id, one] as const] : []))),
  );

  const wishOf = Effect.fnUntraced(function* (
    id: EnvironmentId | null,
    at: Placed,
    { provider, cpus, memoryMb }: Sized,
    settingsOfOne = settingsAt,
  ): Effect.fn.Return<Wish> {
    const { zone, projectIds, awakeShares } = yield* settingsOfOne(at);
    const zoneId = zone?.id ?? null;
    const inside = zoneId === null ? projectIds : [zoneId, ...projectIds];
    return { id, provider, cpus, memoryMb, inside, shares: awakeShares };
  });

  /**
   * Also those that are on their way to sleep: they have their memory until they do. In which places each is matters only
   * where one of the wishes has a share.
   */
  const awakeFor = Effect.fnUntraced(function* (wishes: ReadonlyArray<Wish>) {
    const there = yield* present;
    const awake = (yield* records.alive).filter(
      ({ state, wanted, problem, spec }) =>
        (wanted === "hot" || state === "hot") && problem === null && there.has(spec.provider),
    );
    const hasShares = wishes.some(({ shares }) => shares.length > 0);
    const settingsOfOne = yield* settingsAtMany;
    return yield* Effect.forEach(awake, (record): Effect.Effect<Sleeper & { readonly name: string }> => {
      const { id, name, spec } = record;
      const { provider, cpus, memoryMb } = spec;
      return hasShares
        ? Effect.map(wishOf(id, record, spec, settingsOfOne), (one) => ({ ...one, name }))
        : Effect.succeed({ id, name, provider, cpus, memoryMb, inside: [] });
    });
  });

  /** A new one is made as its template says by now. Of one that isn't known, its agent asks again, and it is counted then. */
  const waiting = Effect.fnUntraced(function* (wait: MachineWait) {
    const { environmentId, projectId, provider, templateId } = wait;
    const record = environmentId === null ? undefined : yield* records.get(environmentId);
    if (record !== undefined) {
      return { ...wait, wish: yield* wishOf(environmentId, record, record.spec) };
    }
    const template =
      templateId === undefined
        ? undefined
        : yield* Effect.catchTag(templates.get(templateId), "NotFound", () => Effect.undefined);
    const size = template ?? { provider, cpus: 0, memoryMb: 0 };
    return { ...wait, wish: yield* wishOf(null, { projectId, zones: NO_ZONE }, size) };
  });
  const waits = Effect.gen(function* () {
    const there = yield* present;
    const all = yield* Effect.forEach(yield* store.waits, waiting);
    return all.filter(({ wish }) => there.has(wish.provider));
  });

  /**
   * The agents for whom there is a machine now, of those that were refused one: who was refused first comes first, and
   * keeps its place from others until it has come for it.
   */
  const turns = Effect.gen(function* () {
    const there = yield* present;
    const all = yield* waits;
    const awake = yield* awakeFor(all.map(({ wish }) => wish));
    return inLine(all, awake, (id) => there.get(id)?.together).given;
  });

  /**
   * Refuses one more that is awake than its server takes, or its project or zone. Within a transaction, until whose end
   * nobody else counts. `anyway`: a person wants it past what is no firm limit.
   */
  const checkLimit = Effect.fnUntraced(function* (
    at: Placed & { readonly spec: Sized },
    { id = null, anyway = false }: { readonly id?: EnvironmentId | null; readonly anyway?: boolean } = {},
  ) {
    yield* store.lockCount;
    const wish = yield* wishOf(id, at, at.spec);
    const there = yield* present;
    const server = there.get(wish.provider);
    const limits = server?.together;
    const name = server?.name ?? wish.provider;
    if (neverFits(wish, limits)) {
      const detail = whyNever(name, inTheWay(wish, [], limits));
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail });
    }

    const asker = yield* AskedBy;
    const ahead = asker === undefined ? [] : yield* waits;
    const awake = yield* awakeFor([wish, ...ahead.map((one) => one.wish)]);
    const over = inTheWay(wish, awake, limits);
    const [first] = over;
    if (first !== undefined && (asker !== undefined || !anyway || over.some(isFirm))) {
      const mayPass = asker === undefined && !over.some(isFirm);
      const why = whyNot(name, first, { wish, awake });
      return yield* new Rejected(
        mayPass
          ? { reason: { _tag: "AtLimit", costs: costsOf(over) }, detail: why }
          : { reason: { _tag: "AtLimit" }, detail: `${why}. ${SLEEPS}` },
      );
    }
    // A person need not wait behind agents.
    if (asker === undefined) {
      return undefined;
    }

    const own = ahead.findIndex(
      ({ threadId, callId }) => threadId === asker.threadId && (callId === undefined || callId === asker.callId),
    );
    const { taken, held } = inLine(own === -1 ? ahead : ahead.slice(0, own), awake, (one) => there.get(one)?.together);
    if (held.has(wish.provider) || inTheWay(wish, taken, limits).length > 0) {
      return yield* new Rejected({
        reason: { _tag: "AtLimit" },
        detail: `As many sandboxes are awake with ${name} as it takes, or soon will be: other agents were refused one before you, and the next free places are theirs`,
      });
    }
    return undefined;
  });

  /** Refuses to make one larger that is awake, as `checkLimit` does. A person has said themselves how large it is to be. */
  const checkGrowth = Effect.fnUntraced(function* (record: MachineRecord, spec: Sized) {
    const { id, spec: before } = record;
    const isMoved = spec.provider !== before.provider;
    const isMore = { cpus: spec.cpus > before.cpus, memory: spec.memoryMb > before.memoryMb };
    if (record.wanted !== "hot" || record.problem !== null || !(isMoved || isMore.cpus || isMore.memory)) {
      return undefined;
    }

    const wish = { ...(yield* wishOf(id, record, spec)), shares: [] };
    const server = (yield* present).get(wish.provider);
    const awake = yield* awakeFor([wish]);
    const isAgent = (yield* AskedBy) !== undefined;
    const first = inTheWay(wish, awake, server?.together).find((one) => {
      const isMeant = isMoved || (one._tag === "Cpus" ? isMore.cpus : one._tag !== "Sandboxes" && isMore.memory);
      return isMeant && (isAgent || isFirm(one));
    });
    if (first !== undefined) {
      const detail = whyNot(server?.name ?? wish.provider, first, { wish, awake });
      return yield* new Rejected({ reason: { _tag: "AtLimit" }, detail });
    }
    return undefined;
  });

  return { settingsOf, settingsOfMany, nextOfMany, turns, checkLimit, checkGrowth };
});
export type MachineLimits = Effect.Success<ReturnType<typeof makeMachineLimits>>;
