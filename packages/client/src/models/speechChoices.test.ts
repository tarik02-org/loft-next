import { ModelId } from "@loft/domain/Model";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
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
const names = (settings: Settings) =>
  speechChoices(MODELS, {
    settings: resolve(layersOf(settings, undefined, [])),
    chosen: settings.speechModel,
    isSaidAbove: false,
  }).map(([, name]) => name);

it("says whom the default asks, as that is another one for each thread", () => {
  expect(names({})).toEqual(["Default: one of the thread's provider", "GPT-6.3 Astra from cpa", "Nothing"]);
  expect(names({ providers: { cpa: false } })).toEqual(["Default: no model can", "Nothing"]);
});
