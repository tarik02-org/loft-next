import { usualFor } from "@loft/domain/howModelsWork";
import { defaultChoice, modelOption } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type * as Zone from "@loft/domain/Zone";

import { useModels, useOfThreads, useProfiles } from "#/queries/lists.ts";
import { useSettingsFor } from "#/queries/together.ts";
import { choiceOf, firstOffered, modelFor, offeredBy } from "#/models/modelChoice.ts";
import type { ModelChoice, Offered } from "#/models/modelChoice.ts";
import { rowOf } from "#/choosing/picking.ts";

/** The one used last, by who may write there. */
const lastOf = (threads: ReadonlyArray<Thread.Thread>): ReadonlyArray<ModelChoice> =>
  threads
    .filter(({ parent }) => parent === null)
    .toSorted((one, other) => other.updatedAt - one.updatedAt)
    // Which engine runs it was chosen for that thread alone.
    .map((thread) => {
      const { model, effort } = choiceOf(thread);
      return { model, effort };
    });

/** So many are the last ones. */
const MOST_LAST = 8;
/** The models that a person has used last, by what `rowOf` calls them. */
export function useLastModels(): ReadonlyArray<string> {
  const models = useModels();
  const used = useOfThreads((threads) =>
    lastOf(threads).flatMap(({ model }) => (typeof model === "string" ? [model] : [])),
  );
  const rows = used.flatMap((id) => {
    const model = modelFor(models, id, undefined);
    return model === undefined ? [] : [rowOf(model)];
  });
  return [...new Set(rows)].slice(0, MOST_LAST);
}

/**
 * What may be used where the settings are these. By itself, so that it stays the same until one of these changes: all rows
 * of a conversation hold it.
 */
export function useOffered(settings: Settings.Resolved): Offered {
  return offeredBy({ models: useModels(), profiles: useProfiles() }, settings);
}

/**
 * What a new thread may use, and what it would: what the person chose, then what the settings say, then what they used
 * last. `also` is an option of a plugin that comes before the setting for all new threads.
 */
export function useModelChoice(
  { id, parentId }: Pick<Project.NewPlace, "parentId"> & Partial<Pick<Project.Project, "id">>,
  zoneId: Zone.ZoneId,
  chosen: ModelChoice | undefined,
  also?: string,
  /** Whose model and limits count there. */
  agent?: Settings.WorkingAgent,
) {
  const models = useModels();
  const last = useOfThreads(lastOf);
  const settings = useSettingsFor({ ...(id === undefined ? {} : { id }), parentId, zoneId }, undefined, agent);
  const offered = useOffered(settings);
  const configured = [also === undefined ? undefined : modelOption(settings, also), settings.model].map((said) =>
    said === undefined ? undefined : defaultChoice(settings, said.value),
  );
  const [first] = offered.models;
  /** Where settings say how long a model thinks, what was chosen for the last thread was for that one alone. */
  const hasUsualEffort = ({ model }: ModelChoice) => {
    const known = typeof model === "string" ? modelFor(models, model, undefined) : undefined;
    return known !== undefined && usualFor(settings, known, undefined).effort !== undefined;
  };
  const choice = firstOffered(offered, [
    chosen,
    ...configured,
    ...last.map((one) => (hasUsualEffort(one) ? { model: one.model, effort: null } : one)),
    first === undefined ? undefined : { model: first.id, effort: null },
  ]);
  return { offered, choice, settings };
}
