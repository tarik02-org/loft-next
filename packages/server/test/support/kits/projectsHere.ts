import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import { NotFound } from "@loft/domain/error";
import type { Line } from "@loft/domain/Permission";
import { PluginId } from "@loft/domain/Plugin";
import { PolicyId } from "@loft/domain/Policy";
import type { Holding, Policy } from "@loft/domain/Policy";
import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Settings } from "@loft/domain/Settings";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import type { PluginInstance } from "@loft/plugin/server/Equipment";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Result from "effect/Result";

import { Access } from "../../../src/access/Access.ts";
import { previewMove } from "../../../src/actions/previewMove.ts";
import { makeThreadEquipment } from "../../../src/agent/threadEquipment.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { Equipment } from "../../../src/equipment/Equipment.ts";
import { makeEquipment } from "../../../src/equipment/EquipmentLive.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { InstancesLive } from "../../../src/equipment/InstancesLive.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { Machines } from "../../../src/machines/Machines.ts";
import { Plugins } from "../../../src/plugins/Plugins.ts";
import { makePluginEquipment } from "../../../src/plugins/equipment.ts";
import { PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { makeProjects } from "../../../src/projects/ProjectsLive.ts";
import { ProjectStore } from "../../../src/projects/ProjectStore.ts";
import { nothingAround, projectStoreTest } from "../../../src/projects/ProjectStoreTest.ts";
import { FoundServers } from "../../../src/mcp/FoundServers.ts";
import { Skills } from "../../../src/skills/Skills.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import type { ThreadGiven } from "../contracts/projectStore.ts";
import { makeAccessHere } from "./accessHere.ts";
import { NoAgents } from "./noAgents.ts";

/** A plugin whose accounts threads can work with. */
export const RADIO = PluginId.make("radio");
const PLAYS = "Play with `radio__play`.";

/**
 * Projects and their equipment without a Loft: `Projects`, `Equipment`, what plugins have of it and the tool of an agent as
 * they are, over stores, zones and environments in memory. Threads are only there, and nobody works in them.
 */
export const makeProjectsHere = Effect.gen(function* () {
  const around = nothingAround();
  /** The first one is the usual one. */
  const zones = new Map<ZoneId, Settings>();
  const radios: Array<PluginInstance> = [];
  /** Those of the account in each row. */
  const zonesOf = new Map<string, ReadonlyArray<ZoneId>>();
  let policies: ReadonlyArray<Policy> = [];
  const accessHere = yield* makeAccessHere();

  const zonesNow = () =>
    [...zones].map(([id, settings], index) => ({ id, name: `Zone ${id}`, isUsual: index === 0, settings }));
  const environments = () =>
    around.environments
      .map((one): Environment => Object.assign({ target: { _tag: "Local" } as const }, one))
      .toSorted((one, other) => (one.name < other.name ? -1 : 1));
  const outside = Layer.mergeAll(
    WithoutDatabase,
    projectStoreTest(around),
    NoAgents,
    PluginRegistryLive,
    Layer.mock(Plugins, {
      ofHost: () => undefined,
      hooks: { answer: () => Effect.succeed(HttpServerResponse.empty()), list: Effect.succeed([]) },
      usedIn: () => Effect.succeed(new Set([RADIO])),
    }),
    Layer.mock(Catalog, {
      zones: Effect.sync(zonesNow),
      usualZone: Effect.suspend(() => Effect.orDie(Effect.fromNullishOr(zonesNow()[0]))),
      settings: Effect.sync(() => around.settings),
      defaults: Effect.sync(() => ({ settings: around.settings, presets: [], hasAgents: false })),
      policies: Effect.sync(() => policies),
      environments: Effect.sync(environments),
      environmentsAmong: ({ ids, names }) =>
        Effect.sync(() => environments().filter((one) => ids.includes(one.id) || names.includes(one.name))),
      environment: (id) =>
        Effect.suspend(() => {
          const found = environments().find((one) => one.id === id);
          return found === undefined ? Effect.fail(new NotFound({ entity: "Environment", id })) : Effect.succeed(found);
        }),
    }),
    Layer.mock(ThreadStore, { cancelResumesIn: () => Effect.void }),
    Layer.mock(TurnedOff, { list: Effect.succeed([]) }),
    Layer.mock(Credentials, {
      list: Effect.sync(() =>
        radios.flatMap(({ credential, row }) =>
          credential === null
            ? []
            : [
                {
                  ref: credential,
                  kind: "secret" as const,
                  description: "",
                  zones: onlyIn(...(zonesOf.get(row) ?? [])),
                  createdAt: 0,
                  changedAt: null,
                  notRenewed: null,
                  threadId: null,
                },
              ],
        ),
      ),
    }),
    Layer.mock(FoundServers, { of: () => Effect.succeed([]) }),
    Layer.mock(Skills, { offered: () => Effect.succeed([]) }),
    Layer.mock(Folders, {}),
    Layer.mock(Machines, {}),
    Layer.succeed(Access, accessHere.access),
    Layer.succeed(Ceilings, accessHere.ceilings),
  );
  const context = yield* Layer.build(
    Layer.effect(Equipment, makeEquipment()).pipe(
      Layer.provideMerge(Layer.effect(Projects, makeProjects())),
      Layer.provideMerge(InstancesLive),
      Layer.provideMerge(outside),
    ),
  );
  const [projects, equipment, store] = [
    Context.get(context, Projects),
    Context.get(context, Equipment),
    Context.get(context, ProjectStore),
  ];
  // As `Machines` has them.
  yield* Context.get(context, Instances).register({
    list: Effect.sync(() =>
      environments().map(({ id, name, zones: own }) => ({
        ref: refOf(ENV, name),
        kindName: "Environment",
        about: "",
        zones: own,
        problem: null,
        usual: null,
        place: { page: "environments" as const, row: id },
        canBeMain: true,
        canRename: false,
        isTemporary: around.sandboxes.some(({ environmentId }) => environmentId === id),
      })),
    ),
  });
  const ofPlugins = yield* Effect.provide(makePluginEquipment(), context);

  const thread = Effect.fnUntraced(function* (
    projectId: ProjectId,
    { title = "Thread", parentId, startedBy, isWorking = false }: ThreadGiven = {},
  ) {
    const id = ThreadId.make(crypto.randomUUID());
    around.threads = [
      ...around.threads,
      { id, projectId, title, parentId: parentId ?? null, startedBy: startedBy ?? null, isBusy: isWorking },
    ];
    const all = byId(yield* projects.list);
    const { zoneId } = yield* Effect.orDie(projects.get(projectId));
    const place = {
      zoneId,
      projectIds: lineTo<ProjectId, Project>(all, projectId).map((one) => one.id),
    };
    accessHere.threads.set(id, place);
    return { id, projectId };
  });
  const addEnvironment = (zoneIds: ReadonlyArray<ZoneId>) => {
    const id = EnvironmentId.make(crypto.randomUUID());
    const made = { id, name: `env-${around.environments.length}`, zones: onlyIn(...zoneIds) };
    around.environments = [...around.environments, made];
    return { ...made, ref: refOf(ENV, made.name) };
  };
  const playing = (at: { readonly id: ThreadId; readonly projectId: ProjectId }) =>
    Effect.map(ofPlugins.serviceOf(RADIO).here(at.projectId, at.id), (all) => all.map(({ name }) => name));

  return {
    projects,
    equipment,
    /** For what else goes by all of this. */
    context,
    call: accessHere.call,
    /** What a project would have elsewhere. As nothing is taken back here, it is there from then on. */
    previewMove: (id: ProjectId, parentId: ProjectId | null) => Effect.provide(previewMove(id, parentId), context),
    /** What policies say there of the use of an account. */
    saidIn: projects.saidIn,
    zone: Effect.sync(() => {
      const id = ZoneId.make(crypto.randomUUID());
      zones.set(id, {});
      around.zones = [...around.zones, id];
      return id;
    }),
    /** What holds everywhere. */
    saySettings: (settings: Settings) =>
      Effect.sync(() => {
        around.settings = settings;
      }),
    sayIn: (id: ProjectId, settings: Settings) => Effect.orDie(store.setSettings(id, settings)),
    /** Has a place say this of what agents may do. */
    sayPolicy: (holding: Holding, ...lines: ReadonlyArray<Line>) =>
      Effect.andThen(
        Effect.sync(() => {
          const name = JSON.stringify(holding);
          policies = [
            ...policies.filter((one) => one.name !== name),
            { id: PolicyId.make(name), name, lines, holds: [holding] },
          ];
        }),
        accessHere.say(holding, ...lines),
      ),
    project: Effect.fnUntraced(function* (
      zoneId: ZoneId | null = null,
      {
        name = "Project",
        parentId = null,
        settings = {},
      }: Partial<Pick<Project, "name" | "parentId" | "settings">> = {},
    ) {
      return yield* projects.make({ parentId, ...(zoneId === null ? {} : { zoneId }), name, settings });
    }),
    thread,
    environment: (...zoneIds: ReadonlyArray<ZoneId>) => Effect.sync(() => addEnvironment(zoneIds)),
    /** One that Loft has made for a project, which goes with it. */
    sandbox: (projectId: ProjectId, ...zoneIds: ReadonlyArray<ZoneId>) =>
      Effect.sync(() => {
        const made = addEnvironment(zoneIds);
        around.sandboxes = [...around.sandboxes, { environmentId: made.id, projectId }];
        return made;
      }),
    /** Has an environment be in these zones, and no others. */
    putInto: (id: EnvironmentId, ...zoneIds: ReadonlyArray<ZoneId>) =>
      Effect.sync(() => {
        around.environments = around.environments.map((one) =>
          one.id === id ? Object.assign({}, one, { zones: onlyIn(...zoneIds) }) : one,
        );
      }),
    /** Has the plugin run, with all accounts that it has got, until the scope closes. */
    plugin: ofPlugins.register(RADIO, {
      list: Effect.sync(() => [...radios]),
      rename: (row, name) =>
        Effect.sync(() => {
          const at = radios.findIndex((one) => one.row === row);
          const before = radios[at];
          if (before !== undefined) {
            radios[at] = { ...before, name };
          }
        }),
    }),
    /** An account of the plugin. */
    radio: (name: string, zoneIds: ReadonlyArray<ZoneId>, problem: string | null = null) =>
      Effect.sync((): InstanceRef => {
        const row = `row-${radios.length}`;
        zonesOf.set(row, zoneIds);
        const credential = CredentialRef.make(`loft/${row}`);
        radios.push({ kind: RADIO, kindName: "Radio", name, about: "music", credential, problem, row });
        return refOf(RADIO, name);
      }),
    /** How all there is stands for a project, or for one of its threads. */
    standings: Effect.fnUntraced(function* (projectId: ProjectId, whose?: ThreadId) {
      return Object.fromEntries(
        (yield* equipment.of(projectId, whose)).map(({ instance, standing }) => [instance.ref, standing]),
      );
    }),
    playing,
    asked: accessHere.asked,
    answer: accessHere.answer,
    /** An agent that begins to work in a thread. */
    agent: Effect.fnUntraced(function* (at: { readonly id: ThreadId; readonly projectId: ProjectId }) {
      const refresh = Effect.map(playing(at), (all) => ({
        servers: [],
        plugins: all.length === 0 ? [] : [{ plugin: RADIO, name: "Radio", toolsets: [], instructions: PLAYS }],
      }));
      const own = yield* Effect.provide(makeThreadEquipment({ thread: at, refresh, hear: () => [] }), context);
      return {
        /** What its instructions list. */
        list: Effect.flatMap(refresh, (offer) => Effect.map(own.told(offer), ({ takeable }) => takeable)),
        news: Effect.flatMap(refresh, own.news),
        equip: Effect.fnUntraced(function* (what: string, why = "To see") {
          const callId = yield* accessHere.call;
          const came = yield* Effect.result(
            own.tool.run({ what, why }, { callId, inScript: false, output: () => undefined, resumes: () => false }),
          );
          if (Result.isFailure(came)) {
            return { text: came.failure.message, isError: true };
          }
          return { text: typeof came.success === "string" ? came.success : came.success.text, isError: false };
        }),
      };
    }),
  };
});
