import * as NodeServices from "@effect/platform-node/NodeServices";
import type { News } from "@loft/domain/Change";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { NotFound, Rejected } from "@loft/domain/error";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import * as Settings from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { TemplateId } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { projectOf } from "@loft/domain/testing/threads";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { changeIn } from "../../../src/blobs/StorageStoreTest.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { ComputerLinksLive } from "../../../src/environments/ComputerLinksLive.ts";
import { ProgramFilesLive } from "../../../src/environments/ProgramFiles.ts";
import { SupportProgramsLive } from "../../../src/environments/SupportProgramsLive.ts";
import { ReleaseAddress } from "../../../src/environments/ReleaseAddress.ts";
import {
  computerStoreTest,
  makeComputerRows,
  ticketStoreTest,
  withoutEnvironment,
} from "../../../src/environments/ComputerStoreTest.ts";
import type { ComputerRows } from "../../../src/environments/ComputerStoreTest.ts";
import { EnvironmentConnectionsLive } from "../../../src/environments/EnvironmentConnectionsLive.ts";
import { KnownHostFilesAlone } from "../../../src/credentials/KnownHostFilesLive.ts";
import { EnvironmentProgramsLive } from "../../../src/environments/EnvironmentProgramsLive.ts";
import { EnvironmentShellsLive } from "../../../src/environments/EnvironmentShellsLive.ts";
import { EnvironmentProvidersLive } from "../../../src/environments/EnvironmentProvidersLive.ts";
import type { EnvironmentInMemory } from "../../../src/environments/MachineStoreTest.ts";
import { EnvironmentFilesLive } from "../../../src/environments/EnvironmentFilesLive.ts";
import { SshIdentitiesLive } from "../../../src/environments/SshIdentitiesLive.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { makeAttachments } from "../../../src/files/AttachmentsLive.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { makeMachines } from "../../../src/machines/MachinesLive.ts";
import { MachineTemplates } from "../../../src/machines/MachineTemplates.ts";
import { AtWork } from "../../../src/projects/AtWork.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { makeFolderRows } from "../../../src/folders/FolderStoreTest.ts";
import { checkoutStoreTest } from "../../../src/repositories/CheckoutStoreTest.ts";
import { OwnTls } from "../../../src/secrets/OwnTls.ts";
import { StoppingLive } from "../../../src/site/Stopping.ts";
import { makeBytesPlace } from "./bytesHere.ts";

const found = <Id extends string, A>(entity: NotFound["entity"], all: ReadonlyMap<Id, A>, id: Id) =>
  Effect.suspend(() => {
    const one = all.get(id);
    return one === undefined ? Effect.fail(new NotFound({ entity, id })) : Effect.succeed(one);
  });

/** Zones, projects and templates in memory, as far as machines ask for them. */
const setUpHere = (
  environments: Map<EnvironmentId, EnvironmentInMemory>,
  computers: ComputerRows,
  /** What servers hear of what was written. */
  news: PubSub.PubSub<ReadonlyArray<News>>,
  /** What a person has turned off, by the page and the row. */
  off: Set<string>,
  /** Projects whose threads work, or will soon. */
  busy: ReadonlySet<ProjectId>,
) => {
  const shown = ({ isRetired: _isRetired, ...environment }: EnvironmentInMemory) =>
    environment.target._tag === "Ssh" && off.has(`${ENVIRONMENTS} ${environment.id}`)
      ? { ...environment, isTurnedOff: true as const }
      : environment;
  const isTaken = (name: string) =>
    [...environments.values()].some((one) => one.name === name && one.isRetired !== true)
      ? Effect.fail(new Rejected({ reason: { _tag: "NameTaken" }, detail: `There is an environment ${name} already` }))
      : Effect.void;
  let settings: Settings.Settings = {};
  const zones = new Map<ZoneId, Zone>();
  const projects = new Map<ProjectId, ReturnType<typeof projectOf>>();
  const templates = new Map<TemplateId, Template>();
  const settingsIn = (id: ProjectId) =>
    Effect.map(found("Project", projects, id), (own) =>
      Settings.resolve(Settings.layersOf(settings, zones.get(own.zoneId), [own])),
    );

  return Layer.mergeAll(
    Layer.mock(Catalog, {
      zones: Effect.sync(() => [...zones.values()]),
      createZone: (input) =>
        Effect.sync(() => {
          const zone = { id: ZoneId.make(crypto.randomUUID()), isUsual: zones.size === 0, ...input };
          zones.set(zone.id, zone);
          return zone;
        }),
      updateZone: (id, change) =>
        Effect.map(found("Zone", zones, id), (zone) => {
          const changed = {
            ...zone,
            name: change.name ?? zone.name,
            settings: changedBy(zone.settings, change.settings ?? {}),
          };
          zones.set(id, changed);
          return changed;
        }),
      settings: Effect.sync(() => settings),
      defaults: Effect.sync(() => ({ settings, presets: [], hasAgents: false })),
      changeSettings: (change) =>
        Effect.sync(() => {
          settings = changedBy(settings, change);
        }),
      environments: Effect.sync(() =>
        [...environments.values()].filter(({ isRetired }) => isRetired !== true).map(shown),
      ),
      environment: (id) => Effect.map(found("Environment", environments, id), shown),
      createEnvironment: (input, newId) =>
        Effect.map(isTaken(input.name), () => {
          const environment = { id: EnvironmentId.make(newId ?? crypto.randomUUID()), ...input };
          environments.set(environment.id, environment);
          return environment;
        }),
      updateEnvironment: (id, input) =>
        Effect.map(found("Environment", environments, id), () => {
          const environment = { id, ...input };
          environments.set(id, environment);
          return environment;
        }),
      removeEnvironment: (id) =>
        Effect.suspend(() => {
          environments.delete(id);
          withoutEnvironment(computers, id);
          return Effect.asVoid(PubSub.publish(news, ["computers"]));
        }),
      retireEnvironment: (id) =>
        Effect.sync(() => {
          changeIn(environments, id, () => true, { isRetired: true });
        }),
    }),
    Layer.succeed(AtWork, { projects: Effect.sync(() => busy) }),
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects.values()]),
      make: ({ name, zoneId = [...zones.keys()][0], settings: own }) =>
        Effect.sync(() => {
          const project = projectOf(crypto.randomUUID(), {
            settings: own,
            ...(name === undefined ? {} : { name }),
            ...(zoneId === undefined ? {} : { zoneId }),
          });
          projects.set(project.id, project);
          return project;
        }),
      get: (id) => found("Project", projects, id),
      bring: (id) => Effect.asVoid(found("Project", projects, id)),
      settingsIn,
      settingsOfMany: Effect.succeed(settingsIn),
    }),
    Layer.mock(MachineTemplates, {
      get: (id) => found("Template", templates, id),
      create: (input) =>
        Effect.sync(() => {
          const template = { id: TemplateId.make(crypto.randomUUID()), ...input };
          templates.set(template.id, template);
          return template;
        }),
      update: (id, input) =>
        Effect.map(found("Template", templates, id), () => {
          const template = { id, ...input };
          templates.set(id, template);
          return template;
        }),
      remove: (id) => Effect.sync(() => void templates.delete(id)),
    }),
    Layer.mock(Instances, { register: () => Effect.void }),
    Layer.mock(MarkStore, { of: () => Effect.succeed(null) }),
    Layer.succeed(TurnedOff, {
      list: Effect.sync(() =>
        [...off].map((one) => {
          const [page = "", row = ""] = one.split(" ");
          return { page: PluginId.make(page), row };
        }),
      ),
      has: ({ page, row }) => Effect.sync(() => off.has(`${page} ${row}`)),
      changes: Stream.succeed(undefined).pipe(
        Stream.concat(
          Stream.fromPubSub(news).pipe(
            Stream.filter((told) => told.includes("turnedOff")),
            Stream.map(() => {}),
          ),
        ),
      ),
      set: ({ page, row }, isOff) =>
        Effect.suspend(() => {
          if (isOff) {
            off.add(`${page} ${row}`);
          } else {
            off.delete(`${page} ${row}`);
          }
          return Effect.asVoid(PubSub.publish(news, ["turnedOff"]));
        }),
    }),
    computerStoreTest(computers),
    ticketStoreTest(computers),
    Layer.mock(OwnTls, { offered: Effect.undefined, now: Effect.undefined, changedFrom: () => Effect.never }),
    Layer.mock(Changes, {
      server: "here",
      tell: (topic) => Effect.asVoid(PubSub.publish(news, [topic])),
      topics: Stream.fromPubSub(news),
    }),
  );
};

const makePlace = Effect.gen(function* () {
  const { rows, server, bucket, keychain, zoned, uses, ownDisk } = yield* makeBytesPlace();
  const computers = makeComputerRows();
  const checkouts = makeFolderRows();
  const news = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const off = new Set<string>();
  const busy = new Set<ProjectId>();
  return {
    busy,
    rows,
    checkouts,
    bucket,
    keychain,
    zoned,
    uses,
    ownDisk,
    server: Layer.effect(Attachments, makeAttachments()).pipe(
      Layer.provideMerge(EnvironmentFilesLive),
      Layer.provideMerge(Layer.provideMerge(Layer.effect(Machines, makeMachines()), checkoutStoreTest(checkouts))),
      Layer.provideMerge(EnvironmentProgramsLive),
      Layer.provideMerge(EnvironmentShellsLive),
      Layer.provideMerge(EnvironmentConnectionsLive),
      Layer.provideMerge(KnownHostFilesAlone),
      Layer.provideMerge(SshIdentitiesLive),
      Layer.provideMerge(EnvironmentProvidersLive),
      Layer.provideMerge(Layer.provideMerge(ComputerLinksLive, ProgramFilesLive)),
      Layer.provideMerge(Layer.provide(SupportProgramsLive, Layer.succeed(ReleaseAddress, { now: Effect.undefined }))),
      Layer.provideMerge(Layer.merge(setUpHere(rows.environments, computers, news, off, busy), StoppingLive)),
      Layer.provideMerge(server),
    ),
  };
});
class Place extends Context.Service<Place, Effect.Success<typeof makePlace>>()("@loft/server/test/MachinesPlace") {}

/** Where machines are kept, for tests that start and stop what looks after them, with `inServerHere`. */
export const MachinesPlace = Layer.provideMerge(Layer.effect(Place, makePlace), NodeServices.layer);
/** One server there. */
export const machinesServer = Layer.unwrap(Effect.map(Place, ({ server }) => server));
/**
 * Machines, their archives and the storages of these, without a server of Loft: the services as they are, over rows in
 * memory. The machines are those of `machinery.ts`, with programs that really run.
 */
export const MachinesHere = Layer.provideMerge(machinesServer, MachinesPlace);

/** Another server in the same place, until the scope closes. */
export const anotherHere = Layer.build(Layer.fresh(machinesServer));
/** Has a server of its own do this, which stops as it ends. */
export const inServerHere = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.scoped(Effect.flatMap(anotherHere, (server) => Effect.provideContext(effect, server)));

/** A bucket that answers within this process, and what signs in to it. */
export const bucketHere = (...how: Parameters<Effect.Success<typeof makePlace>["bucket"]>) =>
  Effect.flatMap(Place, ({ bucket }) => bucket(...how));
/** The credentials that are stored here, and what was used of them. */
export const keychainHere = Effect.map(Place, ({ keychain, zoned, uses }) => ({ keychain, zoned, uses }));
/** Has a project work in a checkout of a machine, as if an agent had been seen there. */
export const seesCheckout = (projectId: ProjectId, environmentId: EnvironmentId, path: string) =>
  Effect.map(Place, ({ checkouts: { projects, seen } }) => {
    projects.set(projectId, {
      zoneId: ZoneId.make("a-zone"),
      parentId: null,
      environmentIds: new Set([environmentId]),
    });
    seen.push({ projectId, environmentId, path, remote: null });
  });
/** The disk of the server of Loft itself. */
export const ownDiskHere = Effect.map(Place, ({ ownDisk }) => ownDisk);
/** Projects whose threads work, or will soon. */
export const busyHere = Effect.map(Place, ({ busy }) => busy);
/** What the tables would say. */
export const rowsHere = Effect.map(Place, ({ rows }) => rows);
