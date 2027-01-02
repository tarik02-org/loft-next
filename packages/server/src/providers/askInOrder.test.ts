import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { modelIdOf } from "@loft/domain/Model";
import type { FailureKind } from "@loft/domain/Thread";
import { NotMade } from "@loft/plugin/server/Generators";
import * as Effect from "effect/Effect";

import { makeAskInOrder } from "./askInOrder.ts";
import { ProviderHealth } from "./ProviderHealth.ts";
import { ProviderHealthMemory } from "./ProviderHealthLive.ts";

const ONE = { id: modelIdOf("north", "one"), name: "One" };
const TWO = { id: modelIdOf("south", "two"), name: "Two" };
const BESIDE = { id: modelIdOf("north", "beside"), name: "Beside" };

/** Asks these in order, where some fail so, and says who was asked. */
const ask = Effect.fnUntraced(function* (
  fails: Readonly<Record<string, FailureKind | "no kind">>,
  models: ReadonlyArray<typeof ONE> = [ONE, TWO],
) {
  const asked: Array<string> = [];
  const inOrder = yield* makeAskInOrder();
  const answer = yield* Effect.result(
    inOrder(models, ({ name }) =>
      Effect.suspend(() => {
        asked.push(name);
        const kind = fails[name];
        return kind === undefined
          ? Effect.succeed(`by ${name}`)
          : Effect.fail(new NotMade({ detail: `no: ${kind}`, ...(kind === "no kind" ? {} : { kind }) }));
      }),
    ),
  );
  return { asked, answer };
});
const reasonFor = ({ id }: typeof ONE) =>
  Effect.flatMap(ProviderHealth, ({ blocked }) => Effect.map(blocked(id), (issue) => issue?.reason));

const here = Effect.provide([ProviderHealthMemory, WithoutDatabase, NodeCrypto.layer]);

it.effect.each(["rate_limit", "quota", "overloaded", "auth"] as const)(
  "asks the next one after “%s”, which counts for whoever else uses the model, and asks that one last from then on",
  (kind) =>
    Effect.gen(function* () {
      expect(yield* ask({ One: kind })).toMatchObject({ asked: ["One", "Two"], answer: { success: "by Two" } });
      expect(yield* reasonFor(ONE)).toBe(kind);
      expect(yield* ask({})).toMatchObject({ asked: ["Two"] });
      // Nobody else is left. It is well once it has answered.
      expect(yield* ask({ Two: "transient" })).toMatchObject({ asked: ["Two", "One"], answer: { success: "by One" } });
      expect(yield* reasonFor(ONE)).toBeUndefined();
    }).pipe(here),
);

it.effect("asks the next one after a model that was slow or out of reach, which counts for nobody else", () =>
  Effect.gen(function* () {
    expect(yield* ask({ One: "transient" })).toMatchObject({ asked: ["One", "Two"], answer: { success: "by Two" } });
    expect(yield* reasonFor(ONE)).toBeUndefined();
    expect(yield* ask({})).toMatchObject({ asked: ["One"] });
  }).pipe(here),
);

it.effect("asks another provider first once the key of one is refused, whatever else that one has", () =>
  Effect.gen(function* () {
    const all = [ONE, BESIDE, TWO];
    expect(yield* ask({ One: "auth" }, all)).toMatchObject({ asked: ["One", "Two"] });
    expect(yield* ask({ Two: "transient" }, all)).toMatchObject({ asked: ["Two", "One"] });
  }).pipe(here),
);

it.effect("asks nobody else where the request itself was wrong", () =>
  Effect.gen(function* () {
    expect(yield* ask({ One: "no kind" })).toMatchObject({
      asked: ["One"],
      answer: { failure: { detail: "no: no kind" } },
    });
    expect(yield* reasonFor(ONE)).toBeUndefined();
  }).pipe(here),
);

it.effect("says what each of them said where none could", () =>
  Effect.gen(function* () {
    expect(yield* ask({ One: "overloaded", Two: "transient" })).toMatchObject({
      answer: { failure: { detail: "One from north: no: overloaded\nTwo from south: no: transient" } },
    });
  }).pipe(here),
);
