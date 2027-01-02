import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { ModelOrder } from "@loft/domain/Profile";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { speechOffersIn } from "@loft/domain/speechModels";
import type { SpeechModel } from "@loft/domain/speechModels";
import { expect, it } from "vite-plus/test";

import { speechChoices } from "./speechChoices.ts";

const MODELS: ReadonlyArray<SpeechModel> = [
  {
    id: ModelId.make("cpa/gpt-6.3-astra"),
    name: "GPT-6.3 Astra",
    vendor: "GPT",
    provider: "cpa",
    hears: true,
    price: null,
  },
];
const FAST: ModelOrder = {
  id: ProfileId.make("fast"),
  name: "Fast",
  _tag: "Order",
  asks: "speech",
  models: [ModelId.make("lb/gone"), ModelId.make("cpa/gpt-6.3-astra")],
};
const names = (settings: Settings) =>
  speechChoices(speechOffersIn(resolve(layersOf(settings, undefined, [])), MODELS, [FAST]), {
    chosen: settings.speechModel,
    isSaidAbove: false,
  }).map(([, name]) => name);

it("says whom the default asks, as that is another one for each thread", () => {
  expect(names({})).toEqual([
    "Default: used last, or one of the thread's provider",
    "Fast",
    "GPT-6.3 Astra from cpa",
    "Nothing",
  ]);
  expect(names({ providers: { cpa: false } })).toEqual(["Default: no model can", "Nothing"]);
});
