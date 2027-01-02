import { imageModelsIn, usualImageModel } from "@loft/domain/imageModels";
import type { ImageModel } from "@loft/domain/imageModels";
import type * as Settings from "@loft/domain/Settings";

import { calledIn, choicesOfOne } from "#/models/choicesOfOne.ts";

interface Choosing {
  /** What holds in the place. */
  readonly settings: Settings.Resolved;
  readonly chosen: Settings.ModelForOne | undefined;
  /** Whether a place above has chosen: there is no default then. */
  readonly isSaidAbove: boolean;
}

/** What can be chosen to make images in a place. */
export const imageChoices = (models: ReadonlyArray<ImageModel>, { settings, chosen, isSaidAbove }: Choosing) => {
  const allowed = imageModelsIn(settings, models);
  const usual = usualImageModel(allowed, undefined);
  return choicesOfOne({
    offered: allowed.map((model) => [model.id, calledIn(model)]),
    chosen,
    usual: isSaidAbove ? undefined : usual === undefined ? "no model can" : calledIn(usual),
  });
};
