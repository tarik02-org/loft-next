import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** Whether nothing else of this page or of another tab has this name, until the scope closes; nothing without locks. */
export const alone = (name: string) => {
  // Browsers have them only where the connection is encrypted.
  const locks = Option.getOrUndefined(Option.fromNullishOr(navigator.locks));
  return locks === undefined
    ? Effect.undefined
    : Effect.gen(function* () {
        const isOver = yield* Deferred.make<void>();
        const run = Effect.runPromiseWith(yield* Effect.context());
        let released: Promise<unknown> | undefined;
        // Whoever comes right after it finds it free.
        yield* Effect.addFinalizer(() =>
          Effect.andThen(
            Deferred.succeed(isOver, undefined),
            Effect.promise(() => Promise.resolve(released)),
          ),
        );
        return yield* Effect.callback<boolean>((resume) => {
          released = locks.request(name, { ifAvailable: true }, (lock) => {
            resume(Effect.succeed(lock !== null));
            return lock === null ? undefined : run(Deferred.await(isOver));
          });
        });
      });
};
