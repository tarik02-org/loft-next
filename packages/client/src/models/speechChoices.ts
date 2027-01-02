import { speechModelsIn } from "@loft/domain/speechModels";
import type { SpeechModel } from "@loft/domain/speechModels";
import type * as Settings from "@loft/domain/Settings";

import { choicesOfOne } from "#/models/choicesOfOne.ts";

interface Choosing {
  /** What holds in the place. */
  readonly settings: Settings.Resolved;
  readonly chosen: Settings.ModelForOne | undefined;
  /** Whether a place above has chosen: there is no default then. */
  readonly isSaidAbove: boolean;
}

/** What can be chosen to write down speech in a place. Without a choice it goes by the thread: `usualSpeechModel`. */
export const speechChoices = (models: ReadonlyArray<SpeechModel>, { settings, chosen, isSaidAbove }: Choosing) => {
  const allowed = speechModelsIn(settings, models);
  return choicesOfOne({
    allowed,
    chosen,
    usual: isSaidAbove ? undefined : allowed.length === 0 ? "no model can" : "one of the thread's provider",
  });
};
