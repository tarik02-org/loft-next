import { EngineId } from "@loft/domain/Engine";
import { Effort, Speed } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import { Chosen } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";
import { resolve } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { allowedIn, profilesWith, routesFor } from "@loft/domain/whoRuns";
import * as Schema from "effect/Schema";

/** What a person chose: a model with an effort, or a profile, which has its own. */
export const ModelChoice = Schema.Struct({
  model: Chosen,
  /** What settings say without one, or as is usual for the model. */
  effort: Schema.NullOr(Effort),
  speed: Schema.optionalKey(Speed),
  /** How much of the window is used, in tokens; what settings say without it. */
  context: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  /** For how long the provider keeps the conversation, in minutes; what settings say without it. */
  cache: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  /** The one that settings name for the model without it. */
  engine: Schema.optionalKey(EngineId),
});
export type ModelChoice = typeof ModelChoice.Type;

const catalogs = new WeakMap<ReadonlyArray<Model>, ReadonlyMap<ModelId, ReadonlyArray<Model>>>();

export function modelFor(models: ReadonlyArray<Model>, id: ModelId | undefined, engine: EngineId | undefined) {
  if (id === undefined) {
    return undefined;
  }
  let catalog = catalogs.get(models);
  if (catalog === undefined) {
    catalog = Map.groupBy(models, (one) => one.id);
    catalogs.set(models, catalog);
  }
  const routes = catalog.get(id);
  return routes?.find((one) => one.engine === engine) ?? routes?.[0];
}

/** What can be chosen somewhere. */
export interface Offered {
  readonly models: ReadonlyArray<Model>;
  readonly profiles: ReadonlyArray<Profile>;
  /** What says there which engine runs a model. */
  readonly settings?: Settings.Resolved;
}

/** What may be used where the settings are these. A profile is offered while its engine offers its model. */
export function offeredBy({ models, profiles }: Offered, settings: Settings.Resolved): Offered {
  const allowed = allowedIn(settings, models);
  return {
    models: allowed,
    profiles: profilesWith(settings, allowed, profiles),
    settings,
  };
}

const isOffered = ({ models, profiles }: Offered, chosen: Chosen | undefined): boolean =>
  typeof chosen === "string"
    ? models.some(({ id }) => id === chosen)
    : chosen !== undefined && profiles.some(({ id }) => id === chosen.profile);

/** The model that is asked by what somebody chose; nothing while nobody has, or once its profile is gone. */
export const modelIn = ({ profiles }: Pick<Offered, "profiles">, chosen: Chosen | undefined): ModelId | undefined =>
  typeof chosen === "string" ? chosen : profiles.find(({ id }) => id === chosen?.profile)?.model;

/** What a thread has. One whose profile was deleted has its model. */
export const choiceOf = ({
  model,
  engine,
  effort,
  speed,
  context,
  cache,
  profile,
}: Pick<Thread.Thread, "model" | "engine" | "effort" | "speed" | "context" | "cache" | "profile">): ModelChoice =>
  profile === undefined || profile.id === null
    ? {
        model,
        effort,
        ...(speed === undefined ? {} : { speed }),
        context: context ?? null,
        cache: cache ?? null,
        ...(engine === null ? {} : { engine }),
      }
    : { model: { profile: profile.id }, effort: null };

/** Where no place says anything. */
const NOTHING_SAID = resolve([]);

/** The first of these that may be used. Without an engine that may run its model there, it is as the settings say. */
export function firstOffered(
  offered: Offered,
  choices: ReadonlyArray<ModelChoice | undefined>,
): ModelChoice | undefined {
  const found = choices.find((choice) => isOffered(offered, choice?.model));
  if (found === undefined || offered.models.some(({ id, engine }) => id === found.model && engine === found.engine)) {
    return found;
  }
  const { engine: _, ...asUsual } = found;
  const { model } = found;
  const [way] = typeof model === "string" ? routesFor(offered.settings ?? NOTHING_SAID, offered.models, model) : [];
  return way === undefined ? asUsual : { ...asUsual, model: way.id, engine: way.engine };
}
