import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { runMigrations } from "@loft/database/migrating";
import { oneAtATime } from "@loft/database/oneAtATime";
import { query } from "@loft/database/statements";
import { unwatched } from "@loft/database/unwatched";
import { runUpgrades } from "@loft/database/upgrades";
import type { PluginAction } from "@loft/domain/Access";
import { EngineId } from "@loft/domain/Engine";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { everywhere } from "@loft/domain/Settings";
import type { Added } from "@loft/plugin/Opening";
import { Self } from "@loft/plugin/Self";
import { makeUnderway } from "@loft/plugin/host/underway";
import { Addresses } from "@loft/plugin/server/Addresses";
import { Asked } from "@loft/plugin/server/Asker";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Folder } from "@loft/plugin/server/Folder";
import { Setup } from "@loft/plugin/server/Setup";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Passwords } from "@loft/plugin/server/Passwords";
import type { KeychainUses } from "@loft/plugin/server/Keychain";
import { makeProgramHost, ProgramHost } from "@loft/plugin/server/Cluster";
import { RelayBudget } from "@loft/plugin/server/Programs";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Projects as ProjectsOfPlugins } from "@loft/plugin/server/Projects";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import { Speech } from "@loft/plugin/server/Speech";
import { schemaOf } from "@loft/plugin/server/Tables";
import { Person } from "@loft/plugin/server/Person";
import { SshPlaces } from "@loft/plugin/server/SshPlaces";
import { TerminalNotOpened, Terminals } from "@loft/plugin/server/Terminals";
import { Threads } from "@loft/plugin/server/Threads";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Work } from "@loft/plugin/server/Work";
import * as Sharding from "effect/cluster/Sharding";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { Engines } from "../engines/Engines.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { SshPlaces as SshPlacesHere } from "../environments/SshPlaces.ts";
import { TurnedOff as TurnedOffHere } from "../equipment/TurnedOff.ts";
import { Projects } from "../projects/Projects.ts";
import { Folders } from "../folders/Folders.ts";
import { Places } from "../repositories/Places.ts";
import { Repositories } from "../repositories/Repositories.ts";
import type { OPEN_HOOKS } from "../site/openRoutes.ts";
import { asked } from "./asked.ts";
import { makeSetups } from "./setups.ts";
import { makePluginCredentials } from "./credentials.ts";
import { makePluginEquipment } from "./equipment.ts";
import { makeHooks } from "./hooks.ts";
import { makeOpenings } from "./openings.ts";
import { makePluginReach } from "./reach.ts";
import { makePluginReferences } from "./references.ts";
import { copyBefore } from "../database/copyBefore.ts";
import { isAloneBeside } from "../database/Database.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { Terminals as TerminalsHere } from "../terminals/Terminals.ts";
import { makePluginPasswords } from "./passwords.ts";
import { makeLentKeys } from "./lentKeys.ts";
import { makePluginSecrets } from "./secrets.ts";
import { makePluginFiles } from "./projectFiles.ts";
import { makePluginSpeech } from "./speech.ts";
import { makePluginPerson } from "./person.ts";
import { PutAway } from "../threads/PutAway.ts";
import { makePluginThreads } from "./threads.ts";
import { makeWaking } from "./waking.ts";
import { makePluginWork } from "./work.ts";

/** What plugins are given to build on, and what they have added to the server. */
export const makePluginHost = Effect.fn("makePluginHost")(function* ({
  installed,
  versionOf,
  usedIn,
  openHooks,
  isAlone,
}: {
  /** All that can run now. */
  readonly installed: () => ReadonlyArray<ServerPlugin>;
  readonly versionOf: Parameters<typeof makeOpenings>[0]["versionOf"];
  readonly usedIn: (id: ProjectId | null) => Effect.Effect<ReadonlySet<PluginId>>;
  readonly openHooks: typeof OPEN_HOOKS;
  /** Override for whether no other server uses the database; defaults to checking live PostgreSQL listeners. */
  readonly isAlone?: Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* Projects;
  const data = yield* DataDirectory;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const pglite = yield* Effect.serviceOption(PgliteClient.PgliteClient);
  const catalog = yield* Catalog;
  const folderOf = (id: PluginId) => `${data.path}/plugins/${id}`;
  const places = yield* Places;
  const turnedOff = yield* TurnedOffHere;
  const folders = yield* Folders;
  const repositories = yield* Repositories;
  const terminals = yield* TerminalsHere;
  const machines = yield* MachineRecords;
  const services = Context.make(SqlClient.SqlClient, sql).pipe(
    Context.addOrOmit(Sharding.Sharding, yield* Effect.serviceOption(Sharding.Sharding)),
    Context.add(RelayBudget, yield* RelayBudget),
    Context.add(ProgramHost, yield* makeProgramHost()),
    Context.add(HttpClient.HttpClient, yield* HttpClient.HttpClient),
    Context.add(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom),
    Context.add(Signature.Signature, yield* Signature.Signature),
    Context.add(Addresses, {
      get: (name) =>
        Effect.map(catalog.defaults, (defaults) => {
          const said = everywhere(defaults).pluginOptions.get(name)?.value;
          return typeof said === "string" ? said : undefined;
        }),
    }),
    Context.add(Asked, asked),
    Context.add(Checkouts, {
      ofProject: (id) => Effect.map(folders.list(id), (all) => all.filter(({ isRepository }) => isRepository)),
      beginOf: ({ threadId, projectId }, environment) =>
        Effect.map(folders.beginOf({ id: threadId, projectId }, environment), (begin) => begin?.path),
      inSandboxes: Effect.gen(function* () {
        // Of one that is lost, nothing is there to be lost.
        const sandboxes = new Map(
          (yield* machines.alive).filter(({ state }) => state !== "lost").map((one) => [one.id, one]),
        );
        return (yield* repositories.at([...sandboxes.keys()])).flatMap(
          ({ projectId, environmentId, path, isFolder }) => {
            const sandbox = sandboxes.get(environmentId);
            const left = sandbox?.checkouts?.find((one) => one.path === path);
            return sandbox === undefined || !isFolder ? [] : [{ projectId, path, environment: sandbox.name, left }];
          },
        );
      }),
      run: repositories.run,
    }),
    Context.add(Passwords, yield* makePluginPasswords()),
    Context.add(ProjectFiles, yield* makePluginFiles()),
    Context.add(Speech, yield* makePluginSpeech()),
    Context.add(Terminals, {
      open: (terminal) =>
        Effect.catchTag(
          terminals.openOwn(terminal),
          "EnvironmentUnavailable",
          ({ detail }) => new TerminalNotOpened({ detail }),
        ),
      get: terminals.own,
      close: terminals.closeOwn,
    }),
  );
  const putAway = yield* PutAway;
  const projectsOf = (plugin: PluginId): ProjectsOfPlugins["Service"] => ({
    whereabouts: places.of,
    repositories: places.repositories,
    list: projects.list,
    make: Effect.fnUntraced(function* (name, zoneId, newId) {
      const before = newId === undefined ? undefined : (yield* projects.list).find(({ id }) => id === newId);
      const wanted = { parentId: null, name, ...(zoneId === undefined ? {} : { zoneId }), settings: {} };
      return before ?? (yield* Effect.orDie(projects.make(wanted, newId)));
    }),
    settled: putAway.settled,
    zones: catalog.zones,
    option: (id, name) =>
      projects.equipped(id).pipe(
        Effect.map(({ settings }) => settings.pluginOptions.get(name)?.value),
        Effect.catchTag("NotFound", () => Effect.undefined),
      ),
    hasPlugin: (id) => Effect.map(usedIn(id), (used) => used.has(plugin)),
  });
  const sshPlaces = yield* SshPlacesHere;
  const threadsOf = yield* makePluginThreads();
  const references = yield* makePluginReferences();
  const asking = yield* makeWaking();
  const workOf = yield* makePluginWork(asking);
  const reach = yield* makePluginReach();
  const secretsOf = yield* makePluginSecrets();
  const credentialsOf = yield* makePluginCredentials();
  const keysOf = yield* makeLentKeys();
  const equipment = yield* makePluginEquipment();
  const hooks = yield* makeHooks(openHooks);
  const setups = yield* makeSetups();
  const changes = yield* Changes;
  const alone = isAlone ?? isAloneBeside(changes.ownListeners);
  const underway = yield* makeUnderway();
  const engines = yield* Engines;
  const { openings, offers, contexts, mentioned, answering, programs, hosts, requested } = yield* makeOpenings({
    underway,
    hooks,
    usedIn,
    versionOf,
  });
  /** What the keychain has to know of those that run. */
  const secrets = new Set<Added<KeychainUses>>();

  const isByPlace = (id: PluginId) => [...offers(), ...contexts.values()].some(({ plugin }) => plugin === id);
  /** A set may be offered in parts. */
  const toolsOf = (id: PluginId): PluginInfo["tools"] =>
    [
      ...Map.groupBy(
        offers().filter(({ plugin }) => plugin === id),
        ({ set }) => set,
      ),
    ].map(([set, all]) => ({
      set,
      tools: all.flatMap(({ tools }) =>
        tools.map(({ name, category, asks }) => ({
          name,
          category,
          ...(asks?.areInstances === true ? { isForInstances: true as const } : {}),
        })),
      ),
    }));
  const actionsOf = (id: PluginId): ReadonlyArray<PluginAction> => [
    ...new Map(
      offers()
        .filter(({ plugin }) => plugin === id)
        .flatMap(({ tools }) => tools.flatMap(({ asks }) => (asks === undefined ? [] : [asks.action])))
        .map((action) => [action.kind, action]),
    ).values(),
  ];

  const personOf = yield* makePluginPerson(
    asking,
    Effect.sync(() => installed().flatMap(({ id }) => actionsOf(id))),
  );

  return {
    /** For the runner of plugins. */
    host: {
      rest: underway.rest,
      prepare: Effect.fnUntraced(function* ({ id, tables, upgrades }: ServerPlugin) {
        if (tables !== undefined) {
          const schema = schemaOf(id);
          yield* sql`CREATE SCHEMA IF NOT EXISTS ${sql(schema)}`.pipe(
            oneAtATime(schema),
            Effect.provideService(SqlClient.SqlClient, sql),
            query,
          );
          const table = `${schema}.migrations`;
          if (Option.isSome(pglite)) {
            yield* copyBefore({
              dataDir: data.path,
              table,
              migrations: Object.keys(tables.migrations),
              plugin: id,
            }).pipe(
              Effect.provideService(PgliteClient.PgliteClient, pglite.value),
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, paths),
              Effect.orDie,
            );
          }
          yield* runMigrations(table, unwatched(schema, tables.migrations), {
            takingAway: tables.takingAway ?? [],
            isAlone: alone,
          }).pipe(
            Effect.catchTag(["SqlError", "MigrationError"], (error) => Effect.die(error)),
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          yield* changes.watch(id, tables.topics ?? {});
        }
        if (upgrades !== undefined && upgrades.length > 0) {
          yield* runUpgrades({ _tag: "Plugin", id }, upgrades, { isAlone: alone }).pipe(Effect.orDie);
        }
      }),
      // Rules would else be asked about a tool that nobody has said anything of.
      check: ({ id }: Pick<ServerPlugin, "id">) => {
        const tools = new Set(
          offers().flatMap((offer) =>
            offer.plugin === id ? offer.tools.map(({ name }) => `${offer.set}/${name}`) : [],
          ),
        );
        const wrong = [...mentioned].find(([key, { like }]) => key.startsWith(`${id}/`) && !tools.has(like));
        return wrong === undefined
          ? Effect.void
          : Effect.die(
              new Error(
                `What messages speak of as ${wrong[0]} is read like ${wrong[1].like}, and there is no such tool`,
              ),
            );
      },
      hostOf: ({ id, name }: ServerPlugin) => {
        underway.begin(id);

        const tell = Effect.fnUntraced(function* (topic: string) {
          return yield* changes.tellOf(id, topic);
        });

        const self = Self.of({ id, name, tell });
        return Context.merge(services, openings).pipe(
          Context.add(Self, self),
          Context.add(Folder, {
            path: Effect.suspend(() => {
              const path = folderOf(id);
              return Effect.as(Effect.orDie(fs.makeDirectory(path, { recursive: true })), path);
            }),
          }),
          Context.add(Setup, setups.of(id)),
          Context.add(ProjectsOfPlugins, projectsOf(id)),
          Context.add(Threads, { ...threadsOf(id), ...references }),
          Context.add(Person, personOf(id)),
          Context.add(Work, { ...workOf(id), ...reach }),
          Context.add(Keychain, {
            ...credentialsOf(name),
            ...keysOf(name),
            ...secretsOf(id),
            add: (uses) => {
              const added = { by: id, thing: uses };
              return Effect.acquireRelease(
                Effect.sync(() => secrets.add(added)),
                () => Effect.sync(() => secrets.delete(added)),
              );
            },
          }),
          Context.add(TurnedOff, {
            has: (row, page = id) => turnedOff.has({ page, row }),
            changes: turnedOff.changes,
            forget: (row, page = id) => turnedOff.set({ page, row }, false),
          }),
          Context.add(SshPlaces, {
            add: (added) => sshPlaces.register(id, added),
            renew: sshPlaces.renew(id),
            environmentsOf: (row) => sshPlaces.environmentsOf(id, row),
          }),
          Context.add(Equipment, {
            ...equipment.serviceOf(id),
            add: (instances) => equipment.register(id, instances),
          }),
        );
      },
    },
    folderOf,
    /** How many agents on this server would lose something if it stopped now, at least. */
    agentsAt: (id: PluginId) =>
      Effect.zipWith(underway.isAtWork(id), engines.atWork(EngineId.make(id)), (hasCalls, agents) =>
        Math.max(agents, hasCalls ? 1 : 0),
      ),
    underway,
    setups,
    hooks,
    equipment,
    offers,
    contexts,
    mentioned,
    answering,
    programs,
    hosts,
    requested,
    secrets,
    isByPlace,
    actionsOf,
    toolsOf,
  };
});
