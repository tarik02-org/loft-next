import type { Request } from "@loft/domain/Request";
import { agentsOf } from "@loft/domain/Profile";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { groupsAmong } from "@loft/domain/projectTree";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useSuspenseQueries, useSuspenseQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";

import type { ToldKey } from "#/connection/keys.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { projectIn, requestIndex, threadIndex, threadInList, waitsByThread } from "#/projects/indexes.ts";
import { readThreads } from "#/queries/rows.ts";

// The lists of the app are there before anything is drawn, or the page says what is wrong. What is asked for later is a
// query, whose hook gives all of it where a page says that there is nothing: a list that failed must not look empty. A
// hook that gives only `data`, or `?? []`, is for what stands beside something else, and is missed without a word.

type Client = typeof loft;
type Result<Tag extends keyof Client> = ReturnType<Client[Tag]>;

type Answers = {
  [Tag in keyof Client as Client[Tag] extends () => Effect.Effect<unknown, unknown> ? Tag : never]: Effect.Success<
    Result<Tag>
  >;
};

const requests: { [Tag in keyof Answers]: () => Effect.Effect<Answers[Tag], Effect.Error<Result<Tag>>> } = loft;

const list = <const Key extends readonly [ToldKey[0], ...string[]], Tag extends keyof Answers>(
  key: Key,
  tag: Tag,
  read?: (all: () => Promise<Answers[Tag]>) => Promise<Answers[Tag]>,
) => {
  const all = () => ask(requests[tag]());
  return Object.assign(queryOptions({ ...toldBy(key), queryFn: read ? () => read(all) : all }), { tag });
};

export const queries = {
  zones: list(KEYS.zones, "zones.list"),
  environments: list(KEYS.environments, "environments.list"),
  models: list(KEYS.models, "providers.models"),
  profiles: list(KEYS.profiles, "profiles.list"),
  settings: list(KEYS.settings, "settings.get"),
  presets: list(KEYS.presets, "presets.list"),
  policies: list(KEYS.policies, "policies.list"),
  levels: list(KEYS.levels, "levels.list"),
  providers: list(KEYS.providers, "providers.list"),
  harnesses: list([...KEYS.providers, "harnesses"], "harnesses.list"),
  keychain: list(KEYS.keychain, "credentials.list"),
  mcpServers: list(KEYS.mcpServers, "mcp.list"),
  skills: list(KEYS.skills, "skills.list"),
  turnedOff: list(KEYS.turnedOff, "turnedOff.list"),
  equipment: list(KEYS.equipment, "equipment.list"),
  projects: list(KEYS.projects, "projects.list"),
  threads: list(KEYS.threads, "threads.list", readThreads),
  /** Which projects have threads that `threads` has not. */
  older: list([...KEYS.threads, "older"], "threads.older"),
  waits: list(KEYS.waits, "threads.waits"),
  outcomes: list(KEYS.outcomes, "projects.outcomes"),
  subscriptions: list(KEYS.subscriptions, "subscriptions.list"),
  machines: list(KEYS.machines, "machines.list"),
  computers: list(KEYS.computers, "computers.list"),
  templates: list(KEYS.machineTemplates, "machines.templates"),
  environmentProviders: list(KEYS.environmentProviders, "machines.providers"),
  requests: list(KEYS.requests, "requests.open"),
};

/**
 * Asks for all lists together, or each would be waited for after the other, and holds them for as long as it is there:
 * so none is waited for afterwards. It is not drawn anew with them.
 */
export function useAllLists(): void {
  useSuspenseQueries({ queries: Object.values(queries), combine: () => undefined });
}

export const useZones = () => useSuspenseQuery(queries.zones).data;
export const useEnvironments = () => useSuspenseQuery(queries.environments).data;
export const useModels = () => useSuspenseQuery(queries.models).data;
/** Those that an agent can work with. */
export const useProfiles = () => useSuspenseQuery({ ...queries.profiles, select: agentsOf }).data;
export const useAllProfiles = () => useSuspenseQuery(queries.profiles).data;
export const useSettings = () => useSuspenseQuery(queries.settings).data;
/** Those that a person has made: `choosable` has those that came with Loft too. */
export const useLevels = () => useSuspenseQuery(queries.levels).data;
export const usePresets = () => useSuspenseQuery(queries.presets).data;
export const usePolicies = () => useSuspenseQuery(queries.policies).data;
export const useProviders = () => useSuspenseQuery(queries.providers).data;
/** Programs that a person has signed in to, whose models stand beside those of providers. */
export const useHarnesses = () => useSuspenseQuery(queries.harnesses).data;
export const useProjects = () => useSuspenseQuery(queries.projects).data;
/** What threads can be narrowed to. */
export const useGroups = () => groupsAmong(useProjects(), useThreads(), useOlder());
/** Those that a person may want something in: they have named also what has a single thread so far. */
export const useProjectsToPick = () => {
  const groups = new Set(useGroups());
  return useProjects()
    .filter((one) => one.isNamed || groups.has(one))
    .toSorted((one, other) => one.name.localeCompare(other.name));
};
export const useOlder = () => useSuspenseQuery(queries.older).data;
export const useThreads = () => useSuspenseQuery(queries.threads).data;
/** What is read of the threads: another thing only where that is, and not with each word that is said in any of them. */
export const useOfThreads = <Read>(select: (threads: ReadonlyArray<Thread.Thread>) => Read): Read =>
  useSuspenseQuery({ ...queries.threads, select }).data;
export const useOfProjects = <Read>(select: (projects: ReadonlyArray<Project.Project>) => Read): Read =>
  useSuspenseQuery({ ...queries.projects, select }).data;

const NO_THREADS: ReadonlyArray<Thread.Thread> = [];
const NO_REQUESTS: ReadonlyArray<Request> = [];

export const useProjectById = (id: string | null | undefined) => useOfProjects((projects) => projectIn(projects, id));

/** Only after asking for it with useBringThreads, or when absence means to show a fallback. */
export const useThreadAtHand = (id: string | null | undefined) => useOfThreads((threads) => threadInList(threads, id));

export const useThreadFamily = (thread: Thread.Thread) =>
  useOfThreads((threads) => ({
    parent: threadInList(threads, thread.parent?.threadId),
    startedBy: threadInList(threads, thread.startedBy?.threadId),
    forkedFrom: threadInList(threads, thread.forkedFrom?.threadId),
    subagents: threadIndex(threads).byParent.get(thread.id) ?? NO_THREADS,
  }));

/** Open ones of this thread alone, unlike useThreadRequests. */
export const useRequestsOf = (id: Thread.ThreadId) =>
  useSuspenseQuery({ ...queries.requests, select: (all) => requestIndex(all).byThread.get(id) ?? NO_REQUESTS }).data;

/** What will wake threads by themselves. One that is not among them is done, or waits for the person. */
export const useWaits = () => useSuspenseQuery(queries.waits).data;
/** What plugins know of the work of projects: whether it is done, or not yet. */
export const useOutcomes = () => useSuspenseQuery(queries.outcomes).data;
const NONE: ReadonlyArray<WaitsFor> = [];
export const useWaitsOf = (id: Thread.ThreadId): ReadonlyArray<WaitsFor> =>
  useSuspenseQuery({ ...queries.waits, select: (all) => waitsByThread(all).get(id) ?? NONE }).data;
/** What agents wait for the person with. */
export const useRequests = () => useSuspenseQuery(queries.requests).data;
export const useCredentials = () => useSuspenseQuery(queries.keychain).data.credentials;
/** Where a new credential can be kept, Loft itself first. */
export const useStores = () => useSuspenseQuery(queries.keychain).data.stores;
export const useMcpServers = () => useSuspenseQuery(queries.mcpServers).data;
export const useSkills = () => useSuspenseQuery(queries.skills).data;
/** What threads want to hear of, with those that ended lately. */
export const useSubscriptions = () => useSuspenseQuery(queries.subscriptions).data;
/** What is behind the environments that Loft made, by the same ID. */
export const useMachines = () => useSuspenseQuery(queries.machines).data;
export const useTemplates = () => useSuspenseQuery(queries.templates).data;
export const useComputers = () => useSuspenseQuery(queries.computers).data;
export const useEnvironmentProviders = () => useSuspenseQuery(queries.environmentProviders).data;
/** The connections that a person has turned off, by their rows in the settings. */
export const useTurnedOffList = () => useSuspenseQuery(queries.turnedOff).data;
/** All that threads can work with, whatever it is. */
export const useEquipment = () => useSuspenseQuery(queries.equipment).data;
