import { turnPlugin } from "@loft/client/plugins/plugins";
import type { PluginInfo } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";

import { isOn } from "#/components/onboarding/pluginsCatalog.ts";

/** Turns a plugin on or off, and on with all that it needs. */
export const turnWithNeeds = Effect.fn("turnWithNeeds")(function* (
  plugin: PluginInfo,
  toOn: boolean,
  infos: ReadonlyArray<PluginInfo>,
) {
  const needed = toOn ? infos.filter((one) => plugin.needs.includes(one.id) && !isOn(one)) : [];
  yield* Effect.forEach(needed, ({ id }) => turnPlugin(id, true), { discard: true });
  yield* turnPlugin(plugin.id, toOn);
});

/** Turns these on or off where they are not so yet. Those to be on come first, as one of them may need another. */
export const turnAll = Effect.fn("turnAll")(function* (
  plugins: ReadonlyArray<PluginInfo>,
  isWanted: (plugin: PluginInfo) => boolean,
  infos: ReadonlyArray<PluginInfo>,
) {
  for (const toOn of [true, false]) {
    const others = plugins.filter((one) => isWanted(one) === toOn && isOn(one) !== toOn);
    yield* Effect.forEach(others, (one) => turnWithNeeds(one, toOn, infos), { discard: true });
  }
});
