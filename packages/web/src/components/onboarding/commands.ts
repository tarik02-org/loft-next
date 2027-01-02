import type { CommandId } from "@loft/client/commands/catalog";
import { offerOf } from "@loft/client/commands/offers";
import * as Effect from "effect/Effect";

import { SPOTS } from "#/components/onboarding/spots.ts";
import { until } from "#/components/onboarding/tour.ts";

/** Longer than anything takes to open. */
const OPENS_WITHIN = "3 seconds";

export const canDo = (id: CommandId): boolean => offerOf(id, false) !== undefined;
export const isShown = (id: CommandId): boolean => offerOf(id, false)?.standing?.()?.isChecked === true;

/** Whether the page is that of a thread in a wide window, with what belongs to it. */
export const isThreadInSight = (): boolean => canDo("files.toggle") && SPOTS.model.find() !== undefined;

/** Shows what a command shows and hides, or hides it. Nothing if it is so already, or cannot be done on this page. */
export const turn = Effect.fn("turn")(function* (id: CommandId, toShown: boolean) {
  const offer = offerOf(id, false);
  if (offer !== undefined && isShown(id) !== toShown) {
    offer.run();
    yield* Effect.timeoutOption(
      until(() => isShown(id) === toShown),
      OPENS_WITHIN,
    );
  }
});
