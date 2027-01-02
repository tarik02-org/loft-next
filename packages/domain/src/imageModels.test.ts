import { expect, it } from "vite-plus/test";

import { EngineId } from "./Engine.ts";
import { imageModelIn } from "./imageModels.ts";
import type { ImageModel } from "./imageModels.ts";
import { ModelId, partsOf, vendorOf } from "./Model.ts";
import { layersOf, NOTHING, resolve } from "./Settings.ts";
import type { Settings } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";
import { onlyIn } from "./Zones.ts";

const place = (id: string, settings: Settings) => ({ id, name: id, settings });
const at = (global: Settings, zone: Settings = {}, project: Settings = {}) =>
  resolve(layersOf(global, place("work", zone), [place("site", project)]));
const model = (id: string, more: Partial<ImageModel> = {}): ImageModel => ({
  id: ModelId.make(id),
  name: id,
  vendor: vendorOf({ id: ModelId.make(id) }),
  provider: partsOf(ModelId.make(id)).provider,
  takes: null,
  price: null,
  ...more,
});
const taken = (models: ReadonlyArray<ImageModel | string>, uses?: string, settings = at({})) =>
  imageModelIn(
    settings,
    models.map((one) => (typeof one === "string" ? model(one) : one)),
    uses === undefined ? undefined : ModelId.make(uses),
  )?.id;

it("takes the newest that there is, and the one without anything behind its version", () => {
  const all = ["gpt-image-1.5", "gpt-image-2", "gpt-image-2.6-flare", "gpt-image-2.6", "gpt-image-2.6-sunburst"];
  expect(taken(all.map((id) => `cpa/${id}`))).toBe("cpa/gpt-image-2.6");
  expect(taken([])).toBeUndefined();
});

it("comes to the provider of the thread first, and else to the first that there is", () => {
  const all = ["one/gpt-image-2", "two/gpt-image-2"];
  expect(taken(all, "two/gpt-6.3-astra")).toBe("two/gpt-image-2");
  expect(taken(all, "antigravity/gemini-4-neon")).toBe("one/gpt-image-2");
  expect(taken(all)).toBe("one/gpt-image-2");
});

it("takes no older model while its vendor has a newer one there, also not of the thread's own provider", () => {
  expect(taken(["one/gpt-image-2", "two/gpt-image-2.6"], "one/gpt-6.3-astra")).toBe("two/gpt-image-2.6");
  // The newer one of another vendor says nothing.
  expect(taken(["one/gpt-image-2", "two/grok-imagine-image-3"], "one/gpt-6.3-astra")).toBe("one/gpt-image-2");
});

it("goes by the day on which they came out where their names cannot be compared", () => {
  const [flash, banana] = [
    model("one/gemini-3.1-flash-image", { released: "2026-05-28" }),
    model("one/gemini-nano-banana-2.1", { released: "2026-10-06" }),
  ];
  expect(taken([flash, banana])).toBe(banana.id);
  // A catalog knows the newest a little later than its provider has it.
  expect(taken([flash, banana, "one/gemini-nano-banana-3"])).toBe("one/gemini-nano-banana-3");
});

it("holds to what is off, to zones and to what is forbidden, as for any model", () => {
  const all = ["one/gpt-image-2", "two/gpt-image-2"];
  expect(taken(all, undefined, at({}, { providers: { one: false } }))).toBe("two/gpt-image-2");
  expect(taken([model("one/gpt-image-2", { isOff: true }), "two/gpt-image-2"])).toBe("two/gpt-image-2");
  const zones = onlyIn(ZoneId.make("home"));
  expect(taken([model("one/gpt-image-2", { zones }), "two/gpt-image-2"])).toBe("two/gpt-image-2");
  const never = { models: "GPT", rule: "never", by: { provider: "one" } } as const;
  expect(taken(all, undefined, at({ restrictions: [never] }))).toBe("two/gpt-image-2");
});

it("takes a rule about harnesses for none about images", () => {
  const only = { models: "GPT", rule: "only", by: { engine: EngineId.make("pi") } } as const;
  expect(taken(["one/gpt-image-2"], undefined, at({ restrictions: [only] }))).toBe("one/gpt-image-2");
});

it("does as the nearest place says, and has no other in the place of what was chosen", () => {
  const all = ["one/gpt-image-2", "two/gpt-image-2"];
  const chosen = { imageModel: ModelId.make("two/gpt-image-2") };
  expect(taken(all, "one/gpt-6.3-astra", at({ imageModel: NOTHING }, chosen))).toBe("two/gpt-image-2");
  expect(taken(all, undefined, at(chosen, {}, { imageModel: NOTHING }))).toBeUndefined();
  expect(taken(["one/gpt-image-2"], undefined, at(chosen))).toBeUndefined();
  expect(taken(all, undefined, at(chosen, { providers: { two: false } }))).toBeUndefined();
});
