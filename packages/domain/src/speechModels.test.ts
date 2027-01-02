import { expect, it } from "vite-plus/test";

import { ModelId, partsOf, vendorOf } from "./Model.ts";
import { layersOf, NOTHING, resolve } from "./Settings.ts";
import type { Settings } from "./Settings.ts";
import { speechChoiceIn, speechOffersIn, speechOrderIn } from "./speechModels.ts";
import type { SpeechModel } from "./speechModels.ts";

const at = (global: Settings, project: Settings = {}) =>
  resolve(layersOf(global, undefined, [{ id: "site", name: "site", settings: project }]));
const model = (id: string, hears: boolean, more: Partial<SpeechModel> = {}): SpeechModel => ({
  id: ModelId.make(id),
  name: id,
  vendor: vendorOf({ id: ModelId.make(id) }),
  provider: partsOf(ModelId.make(id)).provider,
  hears,
  price: null,
  ...more,
});
const ALL = [
  model("cpa/gpt-6.3-astra", true),
  model("cpa/gpt-6.2-astra", true),
  model("lb/whisper-large-v3-turbo", false),
  model("lb/whisper-large-v3", false),
];
const taken = (uses?: string, settings = at({}), models: ReadonlyArray<SpeechModel> = ALL) =>
  speechOrderIn(settings, speechOffersIn(settings, models, []), {
    uses: uses === undefined ? undefined : ModelId.make(uses),
  })[0]?.id;

it("takes a model of the thread's own provider, and never one of another where nobody chose", () => {
  expect(taken("cpa/claude-opus-5-6")).toBe("cpa/gpt-6.3-astra");
  expect(taken("lb/gpt-6-sol")).toMatch(/^lb\//);
  expect(taken("claude/claude-opus-5-6")).toBeUndefined();
  expect(taken()).toBeUndefined();
});

it("takes one that hears before a service for transcripts, and of these one by the vendor of the thread's model", () => {
  const all = [
    model("own/whisper-large-v3", false),
    model("own/gpt-6.3-astra", true),
    model("own/gemini-4-neon", true),
  ];
  expect(taken("own/gemini-4-pro", at({}), all)).toBe("own/gemini-4-neon");
  expect(taken("own/gpt-6-sol", at({}), all)).toBe("own/gpt-6.3-astra");
});

it("leaves it to the person to choose one that is about to be switched off", () => {
  const old = [model("lb/gpt-4o-transcribe", false), model("lb/whisper-1", false)];
  expect(taken("lb/gpt-6-sol", at({}), old)).toBeUndefined();
  expect(taken("lb/gpt-6-sol", at({ speechModel: ModelId.make("lb/whisper-1") }), old)).toBe("lb/whisper-1");
});

it("does as the nearest place says, and has no other in the place of what was chosen", () => {
  const chosen = { speechModel: ModelId.make("lb/whisper-large-v3-turbo") };
  expect(taken("cpa/gpt-6-sol", at({ speechModel: NOTHING }, chosen))).toBe("lb/whisper-large-v3-turbo");
  expect(taken("cpa/gpt-6-sol", at(chosen, { speechModel: NOTHING }))).toBeUndefined();
  expect(taken("cpa/gpt-6-sol", at({ ...chosen, providers: { lb: false } }))).toBeUndefined();
});

it("holds to what is off and to what is forbidden, as for any model", () => {
  expect(taken("cpa/gpt-6-sol", at({ providers: { cpa: false } }))).toBeUndefined();
  const never = { models: "cpa/gpt-6.3-astra", rule: "never", by: { provider: "cpa" } } as const;
  expect(taken("cpa/gpt-6-sol", at({ restrictions: [never] }))).toBe("cpa/gpt-6.2-astra");
});

it("goes by the thread's own choice, then by what the settings say, then by what was used last", () => {
  const [own, last] = [ModelId.make("lb/whisper-large-v3"), ModelId.make("cpa/gpt-6.2-astra")];
  const said = ModelId.make("cpa/gpt-6.3-astra");
  const settings = at({ speechModel: said });
  expect(speechChoiceIn(settings, { own, last })).toBe(own);
  expect(speechChoiceIn(settings, { last })).toBe(said);
  expect(speechChoiceIn(at({}), { last })).toBe(last);
  expect(speechChoiceIn(at({ speechModel: NOTHING }), { own, last })).toBe(NOTHING);
});
