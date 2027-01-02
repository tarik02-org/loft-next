import type { Request } from "@loft/domain/Request";
import type { Machine } from "@loft/domain/Machine";
import { templateUpdate } from "@loft/domain/templateUpdate";
import type { TemplateUpdate } from "@loft/domain/templateUpdate";
import { settingsFor } from "#/settings/settingsFor.ts";
import type * as Settings from "@loft/domain/Settings";
import { useSuspenseQueries } from "@tanstack/react-query";
import { useState } from "react";
import { useStore } from "zustand";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";

import { queryClient } from "#/connection/client.ts";
import { shownPlaces } from "#/projects/places.ts";
import { branchOf, everyBranch, standingOf, treesOf } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { attachedIn, environmentIn } from "#/equipment/environments.ts";
import {
  queries,
  useEnvironments,
  useTemplates,
  useEquipment,
  useComputers,
  useMachines,
  useOlder,
  useOutcomes,
  useProjects,
  usePresets,
  useRequests,
  useSettings,
  useSubscriptions,
  useThreads,
  useWaits,
  useZones,
} from "#/queries/lists.ts";
import { makeSteady } from "@loft/utils/steady";

// Lists that are of use only together. Whoever takes them is drawn anew when any of them changes.

/** What settings are read from: `settingsFor` says what they come to in one place. */
export const useConfigured = () => ({
  settings: useSettings(),
  presets: usePresets(),
  zones: useZones(),
  projects: useProjects(),
});

/** Search hits and open cards share the same snapshot of these three lists. */
const standings = new WeakMap<
  ReturnType<typeof useThreads>,
  {
    readonly requests: ReturnType<typeof useRequests>;
    readonly waits: ReturnType<typeof useWaits>;
    readonly standing: ReturnType<typeof standingOf<Request>>;
  }
>();

export function useStanding(): ReturnType<typeof standingOf<Request>> {
  const threads = useThreads();
  const requests = useRequests();
  const waits = useWaits();
  const known = standings.get(threads);
  if (known?.requests === requests && known.waits === waits) {
    return known.standing;
  }
  const standing = standingOf(threads, requests, waits);
  standings.set(threads, { requests, waits, standing });
  return standing;
}

/** What projects are listed by, as in the sidebar. */
export const useWorkLists = () => ({
  ...useConfigured(),
  threads: useThreads(),
  older: useOlder(),
  requests: useRequests(),
  subscriptions: useSubscriptions(),
  waits: useWaits(),
  outcomes: useOutcomes(),
  places: useStore(shownPlaces, ({ places }) => places),
});

const WORK_QUERIES = [
  queries.settings,
  queries.presets,
  queries.zones,
  queries.projects,
  queries.threads,
  queries.older,
  queries.requests,
  queries.subscriptions,
  queries.waits,
  queries.outcomes,
] as const;

/**
 * What is made of the same lists. As long as a part of it says the same, it is the same thing, so of many rows only those
 * are drawn anew that have changed. That is seen of plain data alone, and not of maps, sets and classes.
 */
export const useOfWork = <Made>(make: (lists: ReturnType<typeof useWorkLists>) => Made): Made => {
  const places = useStore(shownPlaces, (shown) => shown.places);
  return useSuspenseQueries({
    queries: WORK_QUERIES,
    combine: ([settings, presets, zones, projects, threads, older, requests, subscriptions, waits, outcomes]) =>
      make({
        settings: settings.data,
        presets: presets.data,
        zones: zones.data,
        projects: projects.data,
        threads: threads.data,
        older: older.data,
        requests: requests.data,
        subscriptions: subscriptions.data,
        waits: waits.data,
        outcomes: outcomes.data,
        places,
      }),
  });
};

/** A project with its threads, as the lists have it; nothing for one that is gone. */
export const useBranch = (id: ProjectId, now: number): Branch | undefined =>
  useOfWork((lists) => branchOf(lists, id, now));

/** What says which equipment there is in a place, and how usual it is there. */
export const useEquipmentLists = () => ({
  ...useConfigured(),
  environments: useEnvironments(),
  equipment: useEquipment(),
});

/** Its name, its machine if Loft made it, and whether it can be asked now. */
export function useEnvironment(id: EnvironmentId) {
  return environmentIn({ environments: useEnvironments(), machines: useMachines(), computers: useComputers() }, id);
}

/** What the template of one that Loft made says by now, if that is something else. */
export function useTemplateUpdate(machine: Machine): TemplateUpdate | undefined {
  const target = useEnvironments().find(({ id }) => id === machine.environmentId)?.target;
  const template = useTemplates().find(({ id }) => target?._tag === "Made" && id === target.templateId);
  return template === undefined ? undefined : templateUpdate(machine, template);
}

/** As `useEnvironment`, of all that a project has. */
export function useAttached(ids: ReadonlyArray<EnvironmentId>) {
  const lists = { environments: useEnvironments(), machines: useMachines(), computers: useComputers() };
  return attachedIn(lists.environments, ids).map(({ id }) => environmentIn(lists, id));
}

/** The same for who draws by it: it is another thing only when it says something else. */
export function useSettingsFor(
  place: Parameters<typeof settingsFor>[1],
  narrower?: ReadonlyArray<Settings.Layer>,
  agent?: Settings.WorkingAgent,
): Settings.Resolved {
  const [steady] = useState(makeSteady<Settings.Resolved>);
  return useSuspenseQueries({
    queries: [queries.settings, queries.presets, queries.zones, queries.projects],
    combine: ([settings, presets, zones, projects]) =>
      steady(
        settingsFor(
          { settings: settings.data, presets: presets.data, zones: zones.data, projects: projects.data },
          place,
          narrower,
          agent,
        ),
      ),
  });
}

/** What a message can speak of, as it is now: for who asks in an event, and is not to be drawn anew with each list. */
export const knownNow = () => ({
  presets: queryClient.getQueryData(queries.presets.queryKey) ?? [],
  settings: queryClient.getQueryData(queries.settings.queryKey) ?? {},
  zones: queryClient.getQueryData(queries.zones.queryKey) ?? [],
  environments: queryClient.getQueryData(queries.environments.queryKey) ?? [],
  projects: queryClient.getQueryData(queries.projects.queryKey) ?? [],
  threads: queryClient.getQueryData(queries.threads.queryKey) ?? [],
  older: queryClient.getQueryData(queries.older.queryKey) ?? [],
  requests: queryClient.getQueryData(queries.requests.queryKey) ?? [],
  subscriptions: queryClient.getQueryData(queries.subscriptions.queryKey) ?? [],
  waits: queryClient.getQueryData(queries.waits.queryKey) ?? [],
  outcomes: queryClient.getQueryData(queries.outcomes.queryKey) ?? [],
  equipment: queryClient.getQueryData(queries.equipment.queryKey) ?? [],
});

const workNow = () => ({ ...knownNow(), places: shownPlaces.getState().places });

/** A project as it is now, for who asks in an event. */
export const branchNow = (id: ProjectId): Branch | undefined => branchOf(workNow(), id, Date.now());

/** The entire branches behind a selection, including what the list left out. */
export function branchesNow(shown: ReadonlyArray<Branch>): ReadonlyArray<Branch> {
  if (shown.length === 0) {
    return shown;
  }

  const { open, done } = treesOf(workNow(), Date.now());
  const all = new Map(everyBranch([...open, ...done]).map((one) => [one.project.id, one]));
  return shown.map((one) => all.get(one.project.id) ?? one);
}
