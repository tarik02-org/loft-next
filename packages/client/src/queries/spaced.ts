import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

/** Does `what` at once whenever it is asked for, but not again before `pause` is over. What was asked meanwhile is done then. */
export const makeSpaced = Effect.fnUntraced(function* (what: Effect.Effect<void>, pause: Duration.Input) {
  const wanted = yield* Queue.sliding<void>(1);

  yield* Queue.take(wanted).pipe(
    Effect.andThen(what),
    Effect.andThen(Effect.sleep(pause)),
    Effect.forever,
    Effect.forkScoped,
  );

  return { ask: Queue.offer(wanted, undefined) };
});
