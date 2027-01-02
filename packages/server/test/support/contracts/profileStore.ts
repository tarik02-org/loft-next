import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { SaveModelOrder, SaveProfile } from "@loft/domain/Profile";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { ProfileQueries } from "../../../src/profiles/ProfilesLive.ts";

let made = 0;

export const profileOf = (more: Partial<SaveProfile> = {}): SaveProfile => ({
  _tag: "Agent",
  name: `Harbour ${(made += 1)}`,
  engine: EngineId.make("rowing"),
  model: ModelId.make("pier/one"),
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
  ...more,
});

const ID = "00000000-0000-4000-8000-000000000001";

/** What a store of profiles promises, wherever it keeps them. */
export const profileStoreContract = <E, R>(
  where: Layer.Layer<R, E>,
  profiles: Effect.Effect<ProfileQueries, never, R>,
) => {
  layer(where)("a store of profiles", (it) => {
    it.effect("has each as it was saved last, with all or nothing that can be left out", () =>
      Effect.gen(function* () {
        const { add, change, get } = yield* profiles;
        const plain = profileOf();
        const full = profileOf({
          purpose: "For small things",
          effort: "low",
          speed: "ultrafast",
          compactAt: { _tag: "Tokens", tokens: 100_000 },
          maxSteps: 7,
          handover: "record",
          options: { temperature: 0.5, deep: { list: [1, null] } },
        });
        const id = yield* add(plain);
        const before = yield* get(id);
        yield* change(id, full);
        const between = yield* get(id);
        yield* change(id, { ...plain, speed: "normal" });
        expect(before).toEqual({ ...plain, id });
        expect(between).toEqual({ ...full, id });
        expect(yield* get(id)).toEqual({ ...plain, id });
      }),
    );

    it.effect("saves the order and strategy and can return to one model", () =>
      Effect.gen(function* () {
        const { add, get, change } = yield* profiles;
        const pool = profileOf({
          targets: [ModelId.make("quay/two"), { profile: ProfileId.make(ID) }],
          strategy: "balance",
        });
        const id = yield* add(pool);
        expect(yield* get(id)).toEqual({ ...pool, id });
        for (const strategy of ["mostLeft", "failover", "mostLeft", "balance"] as const) {
          yield* change(id, { ...pool, strategy });
          expect(yield* get(id)).toEqual({ ...pool, strategy, id });
        }
        const plain = profileOf();
        yield* change(id, plain);
        expect(yield* get(id)).toEqual({ ...plain, id });
      }),
    );

    it.effect("has models in order for what needs no agent", () =>
      Effect.gen(function* () {
        const { add, get, change } = yield* profiles;
        const dictation: SaveModelOrder = {
          name: "Dictation",
          _tag: "Order",
          asks: "speech",
          models: [ModelId.make("pier/two"), ModelId.make("pier/one")],
        };
        const id = yield* add(dictation);
        expect(yield* get(id)).toEqual({ ...dictation, id });
        const other: SaveModelOrder = { ...dictation, name: "Notes", models: [ModelId.make("pier/one")] };
        yield* change(id, other);
        expect(yield* get(id)).toEqual({ ...other, id });
      }),
    );

    it.effect("takes the ID that somebody chose, and knows none that is not there", () =>
      Effect.gen(function* () {
        const { add, change, get, remove } = yield* profiles;
        const newId = crypto.randomUUID();
        expect(yield* add(profileOf(), newId)).toBe(newId);
        yield* remove(newId);
        yield* change(newId, profileOf());
        expect([yield* get(newId), yield* get("nonsense")]).toEqual([undefined, undefined]);
      }),
    );

    it.effect("has no two of one name, however it is written, and lists them by it", () =>
      Effect.gen(function* () {
        const { add, change, list } = yield* profiles;
        const [last, first] = [yield* add(profileOf({ name: "Zulu" })), yield* add(profileOf({ name: "alpha" }))];
        const taken = [
          yield* Effect.flip(add(profileOf({ name: "zulu" }))),
          yield* Effect.flip(change(first, profileOf({ name: "ZULU" }))),
        ];
        // It may be written in another way, or be saved again as it is.
        yield* change(last, profileOf({ name: "zULU" }));
        const names = (yield* list).map(({ name }) => name).filter((name) => /^(?:zulu|alpha)$/i.test(name));
        expect(taken).toMatchObject([{ reason: { _tag: "NameTaken" } }, { reason: { _tag: "NameTaken" } }]);
        expect(names).toEqual(["alpha", "zULU"]);
      }),
    );
  });
};
