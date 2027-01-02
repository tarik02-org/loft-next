import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { PluginId } from "@loft/domain/Plugin";
import type { PluginInfo } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { Access } from "../../../src/access/Access.ts";
import { Approving } from "../../../src/access/Approving.ts";
import { Requests } from "../../../src/access/Requests.ts";
import { SideModels } from "../../../src/asking/SideModels.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { InstanceNames } from "../../../src/catalog/InstanceNames.ts";
import { SaidByHand } from "../../../src/access/SaidByHand.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import type { Signal } from "../../../src/changes/Changes.ts";
import { Connections } from "../../../src/credentials/Connections.ts";
import { CredentialPlaces } from "../../../src/credentials/CredentialPlaces.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { GivenCredentials } from "../../../src/credentials/GivenCredentials.ts";
import { Drafts } from "../../../src/drafts/Drafts.ts";
import { Engines } from "../../../src/engines/Engines.ts";
import { Handovers } from "../../../src/engines/Handovers.ts";
import { EnvironmentConnections } from "../../../src/environments/EnvironmentConnections.ts";
import { SshPlaces } from "../../../src/environments/SshPlaces.ts";
import { EnvironmentFiles } from "../../../src/environments/EnvironmentFiles.ts";
import { ComputerLinks } from "../../../src/environments/ComputerLinks.ts";
import { EnvironmentPorts } from "../../../src/environments/EnvironmentPorts.ts";
import { EnvironmentPrograms } from "../../../src/environments/EnvironmentPrograms.ts";
import { StorageStore } from "../../../src/blobs/StorageStore.ts";
import { EnvironmentProviders } from "../../../src/environments/EnvironmentProviders.ts";
import { EnvironmentTerminals } from "../../../src/environments/EnvironmentTerminals.ts";
import { MachineRecords } from "../../../src/environments/MachineRecords.ts";
import { ProgramFiles } from "../../../src/environments/ProgramFiles.ts";
import { SshIdentities } from "../../../src/environments/SshIdentities.ts";
import { Equipment } from "../../../src/equipment/Equipment.ts";
import { InstancesLive } from "../../../src/equipment/InstancesLive.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { PlaceFiles } from "../../../src/files/PlaceFiles.ts";
import { WorkspaceFiles } from "../../../src/files/WorkspaceFiles.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import { History } from "../../../src/history/History.ts";
import { ImageModels } from "../../../src/images/ImageModels.ts";
import { ItemStore } from "../../../src/history/ItemStore.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import { SessionStore } from "../../../src/history/SessionStore.ts";
import { ThreadInbox } from "../../../src/history/ThreadInbox.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { Profiles } from "../../../src/profiles/Profiles.ts";
import { KeyForwarding } from "../../../src/environments/KeyForwarding.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { MachineTemplates } from "../../../src/machines/MachineTemplates.ts";
import { NotificationStoreLive } from "../../../src/notifications/NotificationStoreLive.ts";
import { PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { Plugins } from "../../../src/plugins/Plugins.ts";
import { makePlugins } from "../../../src/plugins/PluginsLive.ts";
import { PluginStore } from "../../../src/plugins/PluginStore.ts";
import { PluginStoreTest } from "../../../src/plugins/PluginStoreTest.ts";
import { Projections } from "../../../src/projections/Projections.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Harnesses } from "../../../src/providers/Harnesses.ts";
import { Providers } from "../../../src/providers/Providers.ts";
import { References } from "../../../src/references/References.ts";
import { Places } from "../../../src/repositories/Places.ts";
import { Repositories } from "../../../src/repositories/Repositories.ts";
import { OwnTls } from "../../../src/secrets/OwnTls.ts";
import { Secrets } from "../../../src/secrets/Secrets.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import { OPEN_HOOKS } from "../../../src/site/openRoutes.ts";
import { Site } from "../../../src/site/Site.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { Stopping, StoppingLive } from "../../../src/site/Stopping.ts";
import { Skills } from "../../../src/skills/Skills.ts";
import { Speech } from "../../../src/speech/Speech.ts";
import { SpeechModels } from "../../../src/speech/SpeechModels.ts";
import { Terminals } from "../../../src/terminals/Terminals.ts";
import { TerminalStore } from "../../../src/terminals/TerminalStore.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { EndedThreads } from "../../../src/threads/EndedThreads.ts";
import { PutAway } from "../../../src/threads/PutAway.ts";
import { HappeningStore } from "../../../src/threads/HappeningStore.ts";
import { Resumes } from "../../../src/threads/Resumes.ts";
import { ThreadEvents } from "../../../src/threads/ThreadEvents.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { ThreadWakes } from "../../../src/threads/ThreadWakes.ts";
import { Waiting } from "../../../src/threads/Waiting.ts";
import { AllUpdates } from "../../../src/updates/AllUpdates.ts";
import { AllUpdatesLive } from "../../../src/updates/AllUpdatesLive.ts";
import { OwnApp } from "../../../src/updates/OwnApp.ts";
import { Views } from "../../../src/views/Views.ts";
import { equippedOf } from "../equipped.ts";

/** Now, and then never again. */
const always = <A>(value: A) => Stream.concat(Stream.succeed(value), Stream.never);

/** What a plugin reaches of Loft, each with nothing in it: what is asked of it beyond that fails by its name. */
const Nothing = Layer.mergeAll(
  Layer.mergeAll(
    Layer.mock(Access, {}),
    Layer.mock(Approving, { titleOf: () => undefined }),
    Layer.mock(Requests, {}),
    Layer.mock(SideModels, {}),
    Layer.mock(ImageModels, { register: () => Effect.void }),
    Layer.mock(Speech, {}),
    Layer.mock(SpeechModels, { register: () => Effect.void }),
    Layer.mock(Catalog, { defaults: Effect.succeed({ settings: {}, presets: [] }), settings: Effect.succeed({}) }),
    Layer.mock(InstanceNames, {}),
    Layer.mock(Connections, {}),
    Layer.mock(CredentialPlaces, { place: () => undefined }),
    Layer.mock(Credentials, {}),
    Layer.mock(CredentialUses, {}),
    Layer.mock(GivenCredentials, {}),
    Layer.mock(Drafts, {}),
    Layer.mock(Handovers, {}),
    Layer.mock(EnvironmentConnections, {}),
    Layer.mock(EnvironmentFiles, {}),
    Layer.mock(SshPlaces, {}),
    Layer.mock(EnvironmentPorts, {}),
    Layer.mock(ComputerLinks, { transport: () => () => Promise.reject(new Error("There are no computers here")) }),
    Layer.mock(EnvironmentPrograms, {}),
    Layer.mock(EnvironmentProviders, {}),
    Layer.mock(EnvironmentTerminals, {}),
    Layer.mock(MachineRecords, {}),
    Layer.mock(ProgramFiles, {}),
    Layer.mock(SshIdentities, {}),
    Layer.mock(Terminals, {}),
    Layer.mock(Equipment, {}),
  ),
  Layer.mergeAll(
    Layer.mock(TurnedOff, { list: Effect.succeed([]), changes: always(undefined) }),
    Layer.mock(Attachments, {}),
    Layer.mock(PlaceFiles, {}),
    Layer.mock(WorkspaceFiles, {}),
    Layer.mock(Folders, {}),
    Layer.mock(History, {}),
    Layer.mock(ItemStore, {}),
    Layer.mock(MarkStore, {}),
    Layer.mock(SessionStore, {}),
    Layer.mock(ThreadInbox, {}),
    Layer.mock(ThreadStore, {}),
    Layer.mock(Profiles, {}),
    Layer.mock(Machines, {}),
    Layer.mock(PutAway, {}),
    Layer.mock(KeyForwarding, {}),
    Layer.mock(MachineTemplates, {}),
    Layer.mock(Projections, { problems: always(new Map()) }),
    Layer.mock(Projects, {}),
    Layer.mock(Harnesses, {}),
    Layer.mock(Providers, { variables: [] }),
    Layer.mock(References, {}),
    Layer.mock(Places, {}),
    Layer.mock(Repositories, {}),
    Layer.mock(OwnTls, { offered: Effect.undefined }),
    Layer.mock(Secrets, {}),
    Layer.mock(StorageStore, {}),
    Layer.succeed(Site, makeSite({ origin: undefined, port: 0 })),
  ),
  Layer.mergeAll(
    Layer.mock(Skills, {}),
    Layer.mock(TerminalStore, {}),
    Layer.mock(Ceilings, {}),
    Layer.mock(EndedThreads, {}),
    Layer.mock(HappeningStore, {}),
    Layer.mock(Resumes, {}),
    Layer.mock(ThreadEvents, { stirs: Stream.never, begun: Stream.never, begins: Stream.never, settled: Stream.never }),
    Layer.mock(Threads, {}),
    Layer.mock(ThreadWakes, {}),
    Layer.mock(SaidByHand, {}),
    Layer.mock(Waiting, {}),
    Layer.mock(OwnApp, { root: () => undefined, name: () => undefined }),
    Layer.mock(Views, {}),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((_request, url) => Effect.die(new Error(`Nobody answers at ${url.href}`))),
    ),
  ),
  NotificationStoreLive,
  PluginRegistryLive,
);

interface Options {
  readonly store?: PluginStore["Service"];
  /** Environment variables. */
  readonly variables?: Readonly<Record<string, string>>;
  readonly openHooks?: typeof OPEN_HOOKS;
}

/**
 * Plugins without a Loft: the service as it is, over a store in memory that outlives each server. A plugin with tables
 * does not start here.
 */
export const makePluginsHere = Effect.gen(function* () {
  const dataDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const store = Context.get(yield* Layer.build(PluginStoreTest), PluginStore);
  const signals = yield* PubSub.unbounded<Signal>();
  let everywhere: Settings = {};
  const said = new Map<ProjectId, Settings>();
  const skills = new Set<string>();
  /** Engines whose agents have work. */
  const working = new Set<string>();
  const Said = Layer.mergeAll(
    Layer.mock(Engines, {
      whileComing: (_id, work) => work,
      atWork: (id) => Effect.sync(() => (working.has(id) ? 1 : 0)),
    }),
    Layer.mock(Catalog, {
      settings: Effect.sync(() => everywhere),
      defaults: Effect.sync(() => ({ settings: everywhere, presets: [] })),
      changeSettings: (change) =>
        Effect.sync(() => {
          everywhere = changedBy(everywhere, change);
        }),
    }),
    Layer.mock(Projects, {
      equipped: (id) =>
        Effect.sync(() => {
          const place = { source: { kind: "project" as const, id, name: id }, settings: said.get(id) ?? {} };
          return equippedOf(id, { settings: resolve([...layersOf(everywhere, undefined, []), place]) });
        }),
    }),
    Layer.mock(Skills, {
      bring: (_plugin, { name }) =>
        Effect.acquireRelease(
          Effect.sync(() => void skills.add(name)),
          () => Effect.sync(() => skills.delete(name)),
        ),
    }),
  );
  const Around = Layer.mergeAll(
    Layer.succeed(DataDirectory, { path: dataDir }),
    Layer.mock(Changes, {
      server: "here",
      ownListeners: Effect.succeed(0),
      signal: (signal) => Effect.asVoid(PubSub.publish(signals, signal)),
      signals: Effect.map(PubSub.subscribe(signals), (heard) => ({ next: PubSub.take(heard) })),
      watch: () => Effect.void,
      tell: () => Effect.void,
      tellOf: () => Effect.void,
    }),
    WithoutDatabase,
    NodeServices.layer,
    NodeCrypto.layer,
  );
  /** A server with these plugins, until it is stopped or the test is over. */
  const start = Effect.fnUntraced(function* (
    own: ReadonlyArray<ServerPlugin> = [],
    { variables = {}, openHooks = OPEN_HOOKS, store: here = store }: Options = {},
  ) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const live = Layer.effect(Plugins, makePlugins(own, openHooks)).pipe(
      Layer.provideMerge(AllUpdatesLive),
      Layer.provide(InstancesLive),
      Layer.provide(Layer.merge(Nothing, Said)),
      Layer.provide(Layer.succeed(PluginStore, here)),
      Layer.provide(Around),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(variables))),
    );
    const services = yield* Layer.buildWithScope(Layer.fresh(Layer.provideMerge(live, StoppingLive)), scope);
    const plugins = Context.get(services, Plugins);
    const infos = Effect.map(
      Stream.runHead(plugins.infos),
      Option.getOrElse((): ReadonlyArray<PluginInfo> => []),
    );
    return {
      plugins,
      updates: Context.get(services, AllUpdates),
      infos,
      info: (id: string) => Effect.map(infos, (all) => all.find((one) => one.id === PluginId.make(id))),
      /** Looks at a file, and has it run. */
      add: Effect.fnUntraced(function* (file: Uint8Array) {
        yield* plugins.take((yield* plugins.open(file)).hash, { isPerson: true });
      }),
      /** Another version is there in its place. */
      giveOver: Context.get(services, Stopping).giveOver,
      stop: Scope.close(scope, Exit.void),
    };
  });
  return {
    start,
    working,
    store,
    dataDir,
    /** The skills that plugins have brought and that are there now. */
    skills: Effect.sync(() => [...skills].toSorted()),
    /** What settings say in a project from now on, or everywhere without one. */
    say: (settings: Settings, id?: ProjectId) =>
      Effect.sync(() => {
        if (id === undefined) {
          everywhere = settings;
        } else {
          said.set(id, settings);
        }
      }),
  };
});
