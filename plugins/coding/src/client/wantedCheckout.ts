import type { ProjectId } from "@loft/domain/Project";
import type { Since } from "@loft/domain/Repository";
import { makeWanted } from "@loft/plugin/client/wanted";

import type { Checkout } from "../Changes.ts";

interface WantedCheckout extends Pick<Checkout, "id"> {
  /** Which of its changes; without it those that the tab had last. */
  readonly since?: Since;
}

/** The checkout whose changes somebody has just chosen to see, by the project whose tab has them. */
export const wantedCheckout = makeWanted<ProjectId, WantedCheckout>();
