import type { ModelId } from "@loft/domain/Model";
import { partsOf } from "@loft/domain/Model";
import { levelNamed } from "@loft/domain/Level";
import { NotFound } from "@loft/domain/error";
import type { Holding } from "@loft/domain/Policy";
import type { ChangePlace, SettingWanted } from "@loft/domain/Request";
import { knownSetting, saidBefore } from "@loft/domain/settingValues";
import type { Named, SettingValue } from "@loft/domain/settingValues";
import { changedBy } from "@loft/domain/SettingsChange";
import { layersOf, resolve, sourceName } from "@loft/domain/Settings";
import type { Layer, Source } from "@loft/domain/Settings";
import { profileIn } from "@loft/domain/whoRuns";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Catalog } from "../catalog/Catalog.ts";
import { Engines } from "../engines/Engines.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";

const isOf =
  (at: Holding) =>
  ({ kind, id }: Source): boolean => {
    switch (at._tag) {
      case "Everywhere":
        return kind === "global";
      case "Zone":
        return kind === "zone" && id === at.zoneId;
      case "Project":
        return kind === "project" && id === at.projectId;
    }
  };

/** What a setting says by these places together. */
export const valueIn = (
  { page, row }: Pick<SettingWanted, "page" | "row">,
  layers: ReadonlyArray<Layer>,
  named: Named,
): SettingValue | undefined => knownSetting(page, row)?.value(resolve(layers), named);

/** How a place is that a change could be for. */
export const placeIn = (
  { at, name }: Pick<ChangePlace, "at" | "name">,
  setting: SettingWanted,
  layers: ReadonlyArray<Layer>,
  named: Named,
): ChangePlace => {
  const { words = "", source } = valueIn(setting, layers, named) ?? {};
  const own = layers.find((layer) => isOf(at)(layer.source))?.settings ?? {};
  return { at, name, value: words, source: source ?? null, before: saidBefore(own, setting.change) };
};

/** Why a change would not count in a place, if it would not. */
export const whyNotIn = (
  { at, name }: Pick<ChangePlace, "at" | "name">,
  setting: SettingWanted,
  layers: ReadonlyArray<Layer>,
  named: Named,
): string | undefined => {
  const changed = layers.map((layer) =>
    isOf(at)(layer.source) ? { ...layer, settings: changedBy(layer.settings, setting.change) } : layer,
  );
  const { words, source } = valueIn(setting, changed, named) ?? {};
  return source !== undefined && source.enforced
    ? `${sourceName(source)} decides it in ${name}, so nothing would change there. Only the person can change that.`
    : words === setting.value
      ? undefined
      : `It can't be ${setting.value} in ${name}.`;
};

/** Whether a place is as it was shown. What it is called, and who says it there, may have another name. */
export const isAsShown = (shown: ChangePlace, now: ChangePlace): boolean =>
  shown.value === now.value &&
  shown.source?.kind === now.source?.kind &&
  shown.source?.id === now.source?.id &&
  Equal.equals(shown.before, now.before);

/** What counts in each place that has settings, and what people call what is in them. */
export const makeSettingsAt = Effect.fn("makeSettingsAt")(function* () {
  const catalog = yield* Catalog;
  const engines = yield* Engines;
  const profiles = yield* Profiles;
  const projects = yield* Projects;

  return {
    /** From the widest place to this one. */
    layers: Effect.fn("settingsAt.layers")(function* (at: Holding): Effect.fn.Return<ReadonlyArray<Layer>, NotFound> {
      if (at._tag === "Project") {
        return (yield* projects.equipped(at.projectId)).layers;
      }
      const { settings, presets } = yield* catalog.defaults;
      if (at._tag === "Everywhere") {
        return layersOf(settings, undefined, [], presets);
      }
      const zone =
        (yield* catalog.zones).find(({ id }) => id === at.zoneId) ??
        (yield* new NotFound({ entity: "Zone", id: at.zoneId }));
      return layersOf(settings, zone, [], presets);
    }),
    /** A profile has its name only where it can be chosen: elsewhere it is of another zone or project. */
    named: Effect.fn("settingsAt.named")(function* (layers: ReadonlyArray<Layer>): Effect.fn.Return<Named> {
      const here = resolve(layers);
      const models = new Map<ModelId, string>((yield* engines.models).map(({ id, name }) => [id, name]));
      const profileNames = new Map(
        (yield* profiles.all).filter((one) => profileIn(here, one)).map(({ id, name }) => [id, name]),
      );
      const levels = yield* catalog.levels;
      return {
        model: (id) => models.get(id) ?? partsOf(id).name,
        profile: (id) => profileNames.get(id) ?? "not available here",
        level: (id) => levelNamed(levels, id).name,
      };
    }),
  };
});
