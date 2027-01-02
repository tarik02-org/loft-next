import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { ProfileId } from "@loft/domain/Profile";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { PluginRegistry } from "../src/registry/PluginRegistry.ts";
import { profileOf } from "./support/contracts/profileStore.ts";
import { engineNamed, makeModelsHere, providing } from "./support/kits/modelsHere.ts";

const [ROWING, SAILING] = [EngineId.make("rowing"), EngineId.make("sailing")];
const Options = Schema.Struct({ pace: Schema.optionalKey(Schema.Int) });

it.effect("takes only options that the engine has", () =>
  Effect.gen(function* () {
    const { engines, profiles } = yield* makeModelsHere;
    yield* engines.register(engineNamed("rowing", [], { name: "Rowing", options: Options }));
    const wrong = yield* Effect.flip(profiles.create(profileOf({ options: { pace: "fast" } })));
    const unknown = yield* Effect.flip(profiles.create(profileOf({ options: { nonsense: 1 } })));
    const made = profileOf({ options: {} });
    const { id } = yield* profiles.create(made);
    const changed = yield* profiles.update(id, { ...made, options: { pace: 30 } });
    const later = yield* Effect.flip(profiles.update(id, { ...made, options: { nonsense: 1 } }));
    expect([wrong, unknown, later]).toMatchObject([
      { reason: { _tag: "Invalid" } },
      { reason: { _tag: "Invalid" } },
      { reason: { _tag: "Invalid" } },
    ]);
    expect(unknown.message).toContain("Rowing doesn't accept these options");
    expect(changed).toMatchObject({ options: { pace: 30 } });
    // One of an engine that is turned off is kept as it is.
    const off = yield* profiles.create(profileOf({ engine: SAILING, options: { nonsense: 1 } }));
    expect(off).toMatchObject({ options: { nonsense: 1 } });
  }),
);

it.effect("keeps what a profile is for, and gives no agent one that is for something else", () =>
  Effect.gen(function* () {
    const { profiles, settings } = yield* makeModelsHere;
    const order = { _tag: "Order", name: "Dictation", asks: "speech", models: [ModelId.make("pier/one")] } as const;
    const { id } = yield* profiles.create(order);
    const agent = yield* profiles.create(profileOf());
    expect((yield* profiles.list).map((one) => one.id)).toEqual([agent.id]);
    expect(yield* profiles.all).toHaveLength(2);
    expect(yield* Effect.flip(profiles.update(id, profileOf()))).toMatchObject({ reason: { _tag: "Invalid" } });
    expect(yield* Effect.flip(profiles.update(agent.id, order))).toMatchObject({ reason: { _tag: "Invalid" } });
    const plain = { settings: yield* settings, effort: null } as const;
    expect(yield* Effect.flip(profiles.choose({ profile: id }, plain))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.effect("gives all that a profile says, whatever else was wanted, and nothing of one that is gone", () =>
  Effect.gen(function* () {
    const { profiles, settings } = yield* makeModelsHere;
    const plain = { settings: yield* settings, effort: "high", context: 1000, cache: 5 } as const;
    const input = profileOf({
      effort: "low",
      speed: "ultrafast",
      maxSteps: 3,
      handover: "record",
      options: { pace: 1 },
    });
    const { id } = yield* profiles.create(input);
    expect(yield* profiles.choose({ profile: id }, plain)).toEqual({
      model: input.model,
      engine: ROWING,
      effort: "low",
      speed: "ultrafast",
      context: null,
      cache: null,
      profileId: id,
      setup: { profile: input.name, compactAt: null, maxSteps: 3, handover: "record", options: { pace: 1 } },
    });
    expect((yield* profiles.choose(input.model, { ...plain, speed: "fast" })).speed).toBe("fast");
    yield* profiles.remove(id);
    expect(yield* Effect.flip(profiles.choose({ profile: id }, plain))).toMatchObject({ _tag: "NotFound" });
    const gone = ProfileId.make("00000000-0000-4000-8000-000000000009");
    expect(yield* Effect.flip(profiles.update(gone, input))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.effect("finds who runs a model as settings say, unless somebody says the engine", () =>
  Effect.gen(function* () {
    const { engines, offers, profiles, says, settings } = yield* makeModelsHere;
    const made = "anthropic/claude-opus-5-6";
    const [PIER, QUAY] = [ModelId.make("pier/claude-opus-5-6"), ModelId.make("quay/claude-opus-5-6")];
    offers.providers = [
      providing("pier", { "claude-opus-5-6": { made } }),
      providing("quay", { "claude-opus-5-6": { made } }),
    ];
    yield* engines.register(engineNamed("rowing", ["anthropic-messages"]));
    yield* engines.register(engineNamed("sailing", ["anthropic-messages"]));
    const choose = Effect.fnUntraced(function* (
      more: { readonly engine?: EngineId; readonly preferred?: EngineId } = {},
    ) {
      const plain = { settings: yield* settings, effort: "low", context: 1000, ...more } as const;
      const { model, engine, effort, context, setup } = yield* profiles.choose(PIER, plain);
      return [model, engine, effort, context, setup];
    });
    expect(yield* choose()).toEqual([PIER, ROWING, "low", 1000, null]);
    expect(yield* choose({ preferred: SAILING })).toEqual([PIER, SAILING, "low", 1000, null]);
    says.settings = { engines: { Claude: { engine: SAILING, providers: ["quay"] } } };
    expect(yield* choose()).toEqual([QUAY, SAILING, "low", 1000, null]);
    expect(yield* choose({ engine: ROWING })).toEqual([PIER, ROWING, "low", 1000, null]);
    // Nobody offers it now.
    offers.providers = [];
    expect(yield* choose()).toEqual([PIER, null, "low", 1000, null]);
  }),
);

/** A profile that goes by limits, with these models as its targets, which can all be used now. */
const makePool = Effect.fnUntraced(function* (names: readonly [string, ...Array<string>]) {
  const here = yield* makeModelsHere;
  here.offers.providers = [providing("pier", Object.fromEntries(names.map((name) => [name, {}])))];
  yield* here.engines.register(engineNamed("rowing", ["anthropic-messages"]));
  const [first, ...others] = names.map((name) => ModelId.make(`pier/${name}`));
  const { id } = yield* here.profiles.create(
    profileOf({ ...(first === undefined ? {} : { model: first }), targets: others, strategy: "mostLeft" }),
  );
  const choose = Effect.fnUntraced(function* (starting: boolean) {
    const plain = { settings: yield* here.settings, effort: null, starting };
    return (yield* here.profiles.choose({ profile: id }, plain)).model;
  });
  return { ...here, choose, start: choose(true) };
});

it.effect("has a plugin say which target a new thread gets, and takes turns where none can", () =>
  Effect.gen(function* () {
    const { context, choose, start } = yield* makePool(["one", "two", "three"]);
    const { balancers } = Context.get(context, PluginRegistry);
    expect([yield* start, yield* start]).toEqual(["pier/one", "pier/two"]);

    const answers: Array<Effect.Effect<number | undefined>> = [
      Effect.succeed(2),
      Effect.undefined,
      Effect.die(new Error("It broke")),
      Effect.succeed(7),
    ];
    const asked: Array<ReadonlyArray<ModelId>> = [];
    yield* balancers.register({
      plugin: PluginId.make("scales"),
      run: (models) => {
        asked.push(models);
        return answers.shift() ?? Effect.succeed(0);
      },
    });
    // Who only looks uses up nobody's turn.
    expect(yield* choose(false)).toBe("pier/one");
    expect(asked).toEqual([]);
    expect([yield* start, yield* start, yield* start, yield* start]).toEqual([
      "pier/three",
      "pier/three",
      "pier/one",
      "pier/two",
    ]);
    expect(asked[0]).toEqual(["pier/one", "pier/two", "pier/three"]);
  }),
);
