import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeSpaced } from "#/queries/spaced.ts";

it.effect("does it at once, and what is asked for meanwhile once after the pause", () =>
  Effect.gen(function* () {
    let done = 0;
    const { ask } = yield* makeSpaced(
      Effect.sync(() => {
        done += 1;
      }),
      "5 seconds",
    );
    const seen: Array<number> = [];
    const after = (time: "0 seconds" | "4 seconds" | "1 second" | "1 minute") =>
      Effect.andThen(
        TestClock.adjust(time),
        Effect.sync(() => seen.push(done)),
      );

    yield* ask;
    yield* after("0 seconds");
    yield* ask;
    yield* ask;
    yield* after("4 seconds");
    yield* after("1 second");
    yield* after("1 minute");
    yield* ask;
    yield* after("0 seconds");
    expect(seen).toEqual([1, 1, 2, 2, 3]);
  }),
);
