import { ask } from "@loft/database/Store";
import { isInMoment, oncePerMoment } from "@loft/database/Moment";
import { ENV, inheritedIn, kindOf, nameOf, refOf } from "@loft/domain/Equipment";
import type { EquipmentWord, InstanceRef, WordsOfThread } from "@loft/domain/Equipment";
import { NotFound } from "@loft/domain/error";
import { isWithoutEnvironment, withThreadWords } from "@loft/domain/Instance";
import { sayingsIn } from "@loft/domain/Policy";
import type * as Project from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import * as Settings from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import { isIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { AgentStore } from "../agents/AgentStore.ts";
import { Catalog } from "../catalog/Catalog.ts";
import type { Equipped, Projects } from "./Projects.ts";
import { ProjectStore } from "./ProjectStore.ts";

const NONE: ReadonlyArray<EquipmentWord> = [];

/** What is said for a thread, with what it has from those that it was begun from. */
const inWork = (
  [its, ...above]: ReadonlyArray<WordsOfThread>,
  { own, attached }: Pick<Equipped, "own"> & { readonly attached: ReadonlyArray<InstanceRef> },
): ReadonlyArray<EquipmentWord> => {
  if (its === undefined) {
    return NONE;
  }
  const { words } = its;
  const ofProject = [...own.equipment, ...attached.map((ref) => ({ ref, isHere: true, by: "person" }) as const)];
  return [...words, ...inheritedIn({ ...its, ofProject }, above)];
};

const NO_AGENTS: Settings.AgentsOver = {
  line: [],
  isOwn: false,
  isWithinPlaces: true,
  takes: [],
  first: undefined,
};

/** A project with all that holds for it by those above it and its zone, and what policies say there. */
export const makeEquipped = Effect.fn("makeEquipped")(function* () {
  const store = yield* ProjectStore;
  const catalog = yield* Catalog;
  const agents = yield* AgentStore;

  const around = Effect.all({ zones: catalog.zones, defaults: catalog.defaults });
  const layersIn = (line: ReadonlyArray<Project.Project>, { zones, defaults }: Effect.Success<typeof around>) => {
    const zone = zones.find(({ id }) => id === line.at(-1)?.zoneId);
    return Settings.layersOf(defaults.settings, zone, line, defaults.presets);
  };

  /** What settings say there, for who needs nothing else. */
  const configured = oncePerMoment(
    Effect.fnUntraced(function* (id: Project.ProjectId) {
      const line = lineTo(byId(yield* ask(store.upFrom(id))), id);
      const parents = line.slice(0, -1);
      const own = line.at(-1) ?? (yield* new NotFound({ entity: "Project", id }));
      const read = yield* around;
      const layers = layersIn(line, read);
      return { own, parents, settings: Settings.resolve(layers), layers, hasAgents: read.defaults.hasAgents };
    }),
  );
  const askedOver = oncePerMoment((id: ThreadId) => ask(agents.over(id)));
  const agentsOver = ({ hasAgents }: { readonly hasAgents: boolean }, id: ThreadId) =>
    hasAgents ? askedOver(id) : Effect.succeed(NO_AGENTS);
  /** The same with the agents that hold a thread, and with what it says itself. */
  const configuredFor = Effect.fnUntraced(function* (
    id: Project.ProjectId,
    threadId: ThreadId,
    own: ReadonlyArray<Settings.Layer> = [],
  ) {
    const project = yield* configured(id);
    const over = yield* agentsOver(project, threadId);
    if (over.line.length === 0 && own.length === 0) {
      return project;
    }
    const { layers, within } = Settings.withAgents(project.layers, over);
    return { ...project, layers, settings: Settings.resolve([...layers, ...own], within) };
  });
  const settingsIn: Projects["Service"]["settingsIn"] = Effect.fn("Projects.settingsIn")((id) =>
    Effect.map(configured(id), ({ settings }) => settings),
  );
  const settingsOfMany = Effect.gen(function* () {
    const all = yield* Effect.cached(Effect.all({ projects: Effect.map(ask(store.list), byId), around }));
    const known = new Map<Project.ProjectId, Exit.Exit<Settings.Resolved, NotFound>>();
    return Effect.fnUntraced(function* (id: Project.ProjectId) {
      const before = known.get(id);
      if (before !== undefined) {
        return yield* before;
      }
      const read = yield* all;
      const line = lineTo(read.projects, id);
      // The list leaves out what is broken. Asked for alone, it says so, and is not taken for one that says nothing.
      const settings =
        line[0]?.parentId === null
          ? Exit.succeed(Settings.resolve(layersIn(line, read.around)))
          : yield* Effect.exit(settingsIn(id));
      known.set(id, settings);
      return yield* settings;
    });
  });
  /** All are kept for a moment, as many ask then. Else only those that count are read, and mostly there are none. */
  const environmentsOf = Effect.fnUntraced(function* (
    { environmentIds }: Project.Project,
    words: ReadonlyArray<EquipmentWord>,
  ) {
    const names = words.flatMap(({ ref }) => (kindOf(ref) === ENV ? [nameOf(ref)] : []));
    return (yield* isInMoment)
      ? yield* catalog.environments
      : yield* catalog.environmentsAmong({ ids: environmentIds, names });
  });
  /** Asked for by itself: a message needs none of it, and only what an agent does with one. */
  const saidIn: Projects["Service"]["saidIn"] = Effect.fn("Projects.saidIn")(function* (id) {
    const { own, parents } = yield* configured(id);
    return sayingsIn(yield* catalog.policies, {
      zoneId: own.zoneId,
      projectIds: [...parents, own].map((one) => one.id),
    });
  });
  const ofThread = oncePerMoment((id: ThreadId) => ask(store.wordsOf(id)));
  const ofAll = oncePerMoment((id: Project.ProjectId) => ask(store.wordsWithin(id)));

  const equipped: Projects["Service"]["equipped"] = Effect.fn("Projects.equipped")(function* (id, whose) {
    const threadId = whose === "any" ? undefined : whose;
    const project = threadId === undefined ? yield* configured(id) : yield* configuredFor(id, threadId);
    const { own, settings } = project;
    const all = whose === "any" ? yield* ofAll(id) : NONE;
    const line = whose === undefined || whose === "any" ? [] : yield* ofThread(whose);
    const environments = yield* environmentsOf(own, [
      ...all,
      ...line.flatMap((one) => [...one.words, ...one.ofProject]),
    ]);
    const attached = environments
      .filter((one) => own.environmentIds.includes(one.id))
      .map(({ name }) => refOf(ENV, name));
    const words = line.length === 0 ? all : inWork(line, { own, attached });
    // What is from the work is no choice of a zone: an environment that would be one stays behind.
    const strange = new Set<string>(
      environments.flatMap(({ name, zones }) => (isIn(zones, own.zoneId) ? [] : [refOf(ENV, name)])),
    );
    const said = words.filter(({ ref }) => !strange.has(ref));
    const view = withThreadWords(
      { zoneId: own.zoneId, words: own.equipment, settings, attached: new Set(attached) },
      said,
    );
    const byHand = threadId === undefined ? [] : ((yield* ofThread(threadId))[0]?.words ?? []);
    const broughtByHand = {
      agentId: threadId === undefined ? undefined : (yield* agentsOver(project, threadId)).first,
      refs: new Set(byHand.filter(({ isHere, by }) => isHere && by === "person").map(({ ref }) => ref)),
    };
    const here = environments.filter(({ name, zones }) => {
      const ref = refOf(ENV, name);
      return (
        view.attached.has(ref) && isIn(zones, own.zoneId) && !isWithoutEnvironment({ ...view, broughtByHand }, ref)
      );
    });
    const answer: Equipped = {
      ...project,
      environments: here,
      view: { ...view, broughtByHand, attached: new Set(here.map(({ name }) => refOf(ENV, name))) },
    };
    return answer;
  });
  return { equipped, saidIn, configured, configuredFor, settingsIn, settingsOfMany };
});
