import type { ImageModel } from "@loft/domain/imageModels";
import { ModelId } from "@loft/domain/Model";
import { layersOf, NOTHING, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { imageChoices } from "./imageChoices.ts";

const model = (provider: string, name: string): ImageModel => ({
  id: ModelId.make(`${provider}/${name}`),
  name,
  vendor: "GPT",
  provider,
  takes: null,
  price: null,
});
const MODELS = [model("cpa", "gpt-image-2"), model("own", "gpt-image-2.6")];
const at = (settings: Settings) => resolve(layersOf(settings, undefined, []));
const names = (settings: Settings, isSaidAbove = false) =>
  imageChoices(MODELS, { settings: at(settings), chosen: settings.imageModel, isSaidAbove }).map(([, name]) => name);

it("says what is taken where nobody has chosen, before all that can be", () => {
  expect(names({})).toEqual([
    "Default: gpt-image-2.6 from own",
    "gpt-image-2 from cpa",
    "gpt-image-2.6 from own",
    "Nothing",
  ]);
  expect(names({ providers: { cpa: false, own: false } })).toEqual(["Default: no model can", "Nothing"]);
});

it("has no default where a wider place has chosen", () => {
  expect(names({ imageModel: NOTHING }, true)).not.toContain("Default: gpt-image-2.6 from own");
});

it("keeps what was chosen in the list while it cannot be used", () => {
  const imageModel = ModelId.make("cpa/gpt-image-2");
  expect(names({ imageModel, providers: { cpa: false } })).toContain("cpa/gpt-image-2, not available here");
});
