import type { ProjectId } from "@loft/domain/Project";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";

/** A project, or where one is still to begin: in a zone, or nobody knows in which. */
export type SettledAt = ProjectId | { readonly zoneId: ZoneId } | null;

/** What settings say for the threads there. */
export const makeSettingsAt = Effect.fn("makeSettingsAt")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  return Effect.fnUntraced(function* (at: SettledAt) {
    if (typeof at === "string") {
      return (yield* projects.equipped(at)).settings;
    }
    const { settings, presets } = yield* catalog.defaults;
    const zone = at === null ? undefined : (yield* catalog.zones).find(({ id }) => id === at.zoneId);
    return resolve(layersOf(settings, zone, [], presets));
  });
});
