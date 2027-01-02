import type { AgentId } from "@loft/domain/AgentId";
import type { ChangedRows } from "@loft/domain/Change";
import type { Reason } from "@loft/utils/Reason";
import type { Arrangement } from "@loft/domain/Glance";
import type { Panels } from "@loft/domain/Panels";
import type { PresetId } from "@loft/domain/Preset";
import type * as Project from "@loft/domain/Project";
import { layersOf, resolve } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import { changeOf, changedBy } from "@loft/domain/SettingsChange";
import type { SaidView } from "@loft/domain/ThreadView";
import type { ZoneId } from "@loft/domain/Zone";
import { ask } from "@loft/plugin/host/ask";
import { SHOWN_HERE, useSteadyMutation } from "@loft/plugin/client/change";
import { queryOptions, useMutationState, useQueryClient } from "@tanstack/react-query";
import { makeSteady } from "@loft/utils/steady";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { editing } from "#/settings/editing.ts";
import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import type { Key } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { untilRead, useChange } from "#/queries/change.ts";
import type { Edited } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { projectRow } from "#/queries/rows.ts";
import { queries, usePresets, useSettings } from "#/queries/lists.ts";

/** Not one of the app's lists: only the page itself and its settings want it, and it changes with each step of a slider. */
export const appearanceQuery = queryOptions({
  ...toldBy(KEYS.appearance),
  queryFn: () => ask(loft["themes.appearance"]()),
});

/** Whose settings are being edited. */
export type Holder =
  | { readonly kind: "global"; readonly id: null }
  | { readonly kind: "zone"; readonly id: ZoneId }
  | { readonly kind: "preset"; readonly id: PresetId }
  | { readonly kind: "project"; readonly id: Project.ProjectId }
  | { readonly kind: "agent"; readonly id: AgentId };
const EVERYWHERE: Holder = { kind: "global", id: null };

interface EditedOf extends Edited<Settings.GlobalSettings> {
  readonly of: Holder;
}

/** Only what differs is sent, so two who change the same place do not write over each other. */
const saved = ({ of, shown, wanted }: EditedOf): Effect.Effect<Key | ChangedRows, Reason> => {
  switch (of.kind) {
    case "global":
      return Effect.as(loft["settings.change"](changeOf(shown, wanted)), KEYS.settings);
    case "preset":
      return Effect.as(loft["presets.configure"]({ presetId: of.id, settings: changeOf(shown, wanted) }), KEYS.presets);
    case "project":
      return Effect.as(
        loft["projects.configure"]({ projectId: of.id, settings: changeOf(shown, wanted) }),
        projectRow(of.id),
      );
    case "agent":
      return Effect.as(loft["agents.configure"]({ agentId: of.id, settings: changeOf(shown, wanted) }), KEYS.agents);
    case "zone":
      return Effect.as(loft["zones.update"]({ zoneId: of.id, settings: changeOf(shown, wanted) }), KEYS.zones);
  }
};

/** What a place says, each change of which is kept at once: as it is shown while it is saved, and why it was not. */
export function useSettingsOf(of: Holder, says: Settings.GlobalSettings, layers: ReadonlyArray<Settings.Layer>) {
  const place = editing(says, layers);
  const { kept, editable } = place;
  const save = useChange(saved, {
    reads: (key) => [key],
    scope: of.kind === "global" || of.kind === "zone" ? "settings" : `${of.kind} ${of.id}`,
  });
  const isOfThis = save.variables?.of.kind === of.kind && save.variables.of.id === of.id;
  const shown = save.isPending && isOfThis ? editable(save.variables.wanted) : kept;
  return {
    ...place,
    shown,
    local: shown === kept ? says : changedBy(says, changeOf(kept, shown)),
    change: (wanted: Settings.GlobalSettings) => {
      save.mutate({ of, shown, wanted: editable(wanted) }, { failed: SHOWN_HERE });
    },
    changed: (wanted: Settings.GlobalSettings) => save.mutateAsync({ of, shown, wanted: editable(wanted) }),
    problem: save.error === null || !isOfThis ? null : { message: `Not saved: ${save.error.message}` },
  };
}

/** The same of what holds everywhere. */
export const useGeneralSettings = () =>
  useSettingsOf(EVERYWHERE, useSettings(), layersOf({}, undefined, [], usePresets()));

interface SaveGlance {
  /** Everywhere without it. */
  readonly place: Project.ProjectId | undefined;
  /** Nothing to say no more about it there. */
  readonly glance: Arrangement | undefined;
}

const GLANCE_KEY = ["glance"];

/** How tabs open, for what is not drawn, such as where one goes. */
export const panelsNow = (): Panels => {
  const settings = queryClient.getQueryData(queries.settings.queryKey) ?? {};
  const presets = queryClient.getQueryData(queries.presets.queryKey);
  return resolve(layersOf(settings, undefined, [], presets)).panels?.value ?? {};
};

/** Arranges the blocks beside threads. Each change goes after the one before, or the older one might be the last. */
export function useSaveGlance() {
  const cache = useQueryClient();
  return useSteadyMutation({
    mutationKey: GLANCE_KEY,
    scope: { id: "glance" },
    mutationFn: ({ place, glance }: SaveGlance): Promise<unknown> => {
      const settings = { glance: glance ?? null };
      return place === undefined
        ? ask(loft["settings.change"](settings))
        : ask(loft["projects.configure"]({ projectId: place, settings }));
    },
    // Until then `useGlanceOnItsWay` has it.
    onSettled: (_answer, error, { place }) =>
      untilRead(
        error,
        cache.invalidateQueries({ queryKey: (place === undefined ? queries.settings : queries.projects).queryKey }),
      ),
  });
}

/** What is being saved: it is shown before the server has it, and what that says meanwhile is older. */
export const useGlanceOnItsWay = (): ReadonlyArray<SaveGlance> =>
  useMutationState<SaveGlance | undefined>({
    filters: { mutationKey: GLANCE_KEY, status: "pending" },
    // SAFETY: only `useSaveGlance` has this key.
    select: ({ state }) => state.variables as SaveGlance | undefined,
  }).filter((one) => one !== undefined);

interface SaveView {
  readonly projectId: Project.ProjectId | undefined;
  readonly view: SaidView | null;
}

const VIEW_KEY = ["view of threads"];

/** Keeps what of an agent's work threads show, one change after the other as above. */
export function useSaveView() {
  const cache = useQueryClient();
  return useSteadyMutation({
    mutationKey: VIEW_KEY,
    scope: { id: "view of threads" },
    mutationFn: ({ projectId, view }: SaveView): Promise<unknown> =>
      projectId === undefined
        ? ask(loft["settings.change"]({ view: view === null || Object.keys(view).length === 0 ? null : view }))
        : ask(loft["projects.configure"]({ projectId, settings: { view } })),
    // Until then `useSaidView` has it.
    onSettled: (_answer, error, { projectId }) =>
      untilRead(
        error,
        cache.invalidateQueries({ queryKey: (projectId === undefined ? queries.settings : queries.projects).queryKey }),
      ),
  });
}

const NOTHING_SAID: SaidView = {};
/**
 * What is said of it, with what is being saved: it is shown before the server has it, and what that says is older. It is
 * the same object until it says something else, so that nobody takes the answer of the server for another change.
 */
export function useSaidView(projectId: Project.ProjectId | undefined, view = NOTHING_SAID): SaidView {
  const [steady] = useState(makeSteady<SaidView>);
  const onItsWay = useMutationState<SaveView | undefined>({
    filters: { mutationKey: VIEW_KEY, status: "pending" },
    // SAFETY: only `useSaveView` has this key.
    select: ({ state }) => state.variables as SaveView | undefined,
  });
  return steady(onItsWay.findLast((one) => one?.projectId === projectId)?.view ?? view);
}
