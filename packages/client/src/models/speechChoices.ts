import type * as Settings from "@loft/domain/Settings";
import type { Chosen } from "@loft/domain/Profile";
import type { SpeechOffers } from "@loft/domain/speechModels";

import { calledIn, choicesOfOne } from "#/models/choicesOfOne.ts";

/** All that can be chosen, profiles first, with what each is called. */
export const speechOffered = ({ models, orders }: SpeechOffers): ReadonlyArray<readonly [Chosen, string]> => [
  ...orders.map(({ id, name }) => [{ profile: id }, name] as const),
  ...models.map((model) => [model.id, calledIn(model)] as const),
];

interface Choosing {
  readonly chosen: Settings.ChosenForOne | undefined;
  /** Whether a place above has chosen: there is no default then. */
  readonly isSaidAbove: boolean;
}

/** What can be chosen to write down speech in a place. Without a choice it goes by the thread: `usualSpeechModel`. */
export const speechChoices = (offers: SpeechOffers, { chosen, isSaidAbove }: Choosing) =>
  choicesOfOne({
    offered: speechOffered(offers),
    chosen,
    usual: isSaidAbove
      ? undefined
      : offers.models.length === 0
        ? "no model can"
        : "used last, or one of the thread's provider",
  });
