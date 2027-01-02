import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type { Model } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { layersOf, resolve } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { choiceOf, firstOffered, modelFor, offeredBy } from "#/models/modelChoice.ts";

const PI = EngineId.make("pi");
const model = (id: string): Model => ({
  id: ModelId.make(id),
  engine: PI,
  name: id,
  vendor: "v",
  provider: id.split("/")[0] ?? "",
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: NOTHING_KNOWN,
});
const profile = (id: string, of: string, engine = PI): Profile => ({
  _tag: "Agent",
  id: ProfileId.make(id),
  name: id,
  engine,
  model: ModelId.make(of),
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
});
const settings = resolve(layersOf({ providers: { off: false } }, undefined, []));
const offered = offeredBy(
  {
    models: [model("cpa/one"), model("off/two")],
    profiles: [
      profile("good", "cpa/one"),
      profile("turned-off", "off/two"),
      profile("gone", "cpa/gone"),
      profile("other-engine", "cpa/one", EngineId.make("other")),
    ],
  },
  settings,
);

it("offers a profile only where its model may be used, and its engine has it", () => {
  expect(offered.models.map(({ id }) => id)).toEqual(["cpa/one"]);
  expect(offered.profiles.map(({ id }) => id)).toEqual(["good"]);
});

it("offers only profiles in the project and keeps saved IDs after a move brings two names together", () => {
  const work = { id: ZoneId.make("work"), name: "Work", settings: {} };
  const parent = { id: ProjectId.make("sea"), name: "Sea", settings: {} };
  const child = { id: ProjectId.make("pier"), name: "Pier", settings: {} };
  const local = { ...profile("Quick", "cpa/one"), projectId: child.id };
  const inherited = { ...profile("Careful", "cpa/one"), projectId: parent.id };
  const zoned = { ...profile("quick", "cpa/one"), zones: onlyIn(work.id) };
  const profiles = [local, inherited, zoned];
  const here = (line: ReadonlyArray<typeof child>) =>
    offeredBy({ models: offered.models, profiles }, resolve(layersOf({}, work, line))).profiles;
  expect(here([parent, child])).toEqual([local, inherited, zoned]);
  expect(here([parent])).toEqual([inherited, zoned]);
  expect(here([])).toEqual([zoned]);
  expect(offeredBy({ models: offered.models, profiles }, settings).profiles).toEqual([]);
});

it("takes the first choice that may be used there", () => {
  const good = { model: { profile: ProfileId.make("good") }, effort: null };
  const off = { model: { profile: ProfileId.make("turned-off") }, effort: null };
  expect(firstOffered(offered, [undefined, off, { model: ModelId.make("off/two"), effort: null }, good])).toEqual(good);
  expect(firstOffered(offered, [off])).toBeUndefined();
});

it("has a thread's profile as its choice, and its model once the profile is deleted", () => {
  const thread = { model: ModelId.make("cpa/one"), engine: PI, effort: "low" as const };
  const id = ProfileId.make("good");
  expect(choiceOf({ ...thread, profile: { id, name: "Good" } }).model).toEqual({ profile: id });
  expect(choiceOf({ ...thread, profile: { id: null, name: "Good" } })).toMatchObject({
    model: ModelId.make("cpa/one"),
    effort: "low",
  });
  // A profile says itself how much of the window is used.
  expect(choiceOf({ ...thread, context: 200_000 })).toMatchObject({ context: 200_000 });
  expect(choiceOf({ ...thread, context: 200_000, profile: { id, name: "Good" } }).context).toBeUndefined();
});

it("leaves the engine of a choice to the settings where that one may not run the model", () => {
  const second = EngineId.make("second");
  const never = { models: "*", rule: "never", by: { engine: PI } } as const;
  const strict = resolve(layersOf({ restrictions: [never] }, undefined, []));
  const both = [model("cpa/one"), { ...model("cpa/one"), engine: second }];
  const left = offeredBy({ models: both, profiles: [profile("on-pi", "cpa/one")] }, strict);
  expect(left.models.map(({ engine }) => engine)).toEqual([second]);
  expect(left.profiles).toEqual([]);
  const choice = { model: ModelId.make("cpa/one"), effort: null };
  expect(firstOffered(left, [{ ...choice, engine: PI }])).toEqual({ ...choice, engine: second });
  expect(firstOffered(left, [{ ...choice, engine: second }])).toEqual({ ...choice, engine: second });
  // What was chosen of the model itself stays.
  const work = { effort: "low", context: 200_000 } as const;
  expect(firstOffered(left, [{ ...choice, ...work, engine: PI }])).toEqual({ ...choice, ...work, engine: second });
});

it("takes another provider of the same model where the settings name that one", () => {
  const made = "anthropic/claude-opus-5-6";
  const both = [model("cpa/claude-opus-5-6"), model("ant/claude-opus-5.6")].map((one) => Object.assign(one, { made }));
  const engines = { Claude: { engine: PI, providers: ["ant"] as const } };
  const named = resolve(layersOf({ engines }, undefined, []));
  const choice = { model: ModelId.make("cpa/claude-opus-5-6"), effort: null };
  const all = offeredBy({ models: both, profiles: [] }, named);
  expect(firstOffered(all, [choice])).toEqual({ model: "ant/claude-opus-5.6", engine: PI, effort: null });
  // What a person has chosen beside it stays.
  expect(firstOffered(all, [{ ...choice, engine: PI }])).toEqual({ ...choice, engine: PI });
});

it("looks up routes once per catalog and falls back to the first harness", () => {
  let reads = 0;
  const models = Array.from({ length: 1000 }, (_, index) => {
    const one = model(`provider/${index}`);
    return {
      ...one,
      get id() {
        reads++;
        return one.id;
      },
    };
  });
  const other = { ...model("provider/999"), engine: EngineId.make("other") };
  const catalog = [...models, other];
  for (let index = 0; index < 100; index++) {
    expect(modelFor(catalog, other.id, other.engine)).toBe(other);
  }
  expect(reads).toBeLessThanOrEqual(models.length);
  expect(modelFor(catalog, other.id, undefined)).toBe(models.at(-1));
  expect(modelFor([other], other.id, PI)).toBe(other);
});
