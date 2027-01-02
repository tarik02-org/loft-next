import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { isProviderFailure } from "@loft/domain/ProviderHealth";
import { NotMade } from "@loft/plugin/server/Generators";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { ProviderHealth } from "./ProviderHealth.ts";

interface Named {
  readonly id: ModelId;
  readonly name: string;
}

/**
 * Asks models for something that needs no agent, one after the other, for as long as their providers fail. It knows of no
 * place, and asks none that it was not given: `modelOrders.ts` says which may be used.
 */
export const makeAskInOrder = Effect.fn("makeAskInOrder")(function* () {
  const health = yield* ProviderHealth;
  const random = yield* SecureRandom.SecureRandom;

  const askOne = Effect.fnUntraced(function* <One extends Named, A>(
    model: One,
    ask: (model: One) => Effect.Effect<A, NotMade>,
  ) {
    const reservation = yield* health.reserve(model.id, yield* random.uuidV4());
    const answer = yield* Effect.result(ask(model));
    if (reservation._tag === "Blocked") {
      // It was asked as no other was left, and is well again for whoever else uses it.
      if (Result.isSuccess(answer)) {
        yield* health.resetIfCurrent(reservation.issue);
      }
      return answer;
    }
    if (Result.isSuccess(answer)) {
      yield* reservation.healthy;
      return answer;
    }
    const { kind, retryAfter } = answer.failure;
    // Threads have the same models. One that was slow once, or out of reach, is not put to rest for them.
    if (kind !== undefined && kind !== "transient") {
      yield* reservation.failed(kind, { retryAfter });
    }
    return answer;
  }, Effect.scoped);

  return Effect.fn("askInOrder")(function* <One extends Named, A>(
    models: ReadonlyArray<One>,
    ask: (model: One) => Effect.Effect<A, NotMade>,
  ): Effect.fn.Return<A, NotMade> {
    const [well, unwell] = yield* Effect.partition(models, (model) =>
      Effect.flatMap(health.blocked(model.id), (issue) =>
        issue === undefined ? Effect.succeed(model) : Effect.fail(model),
      ),
    );
    const failures: Array<{ readonly name: string; readonly failure: NotMade }> = [];
    for (const model of [...well, ...unwell]) {
      const answer = yield* askOne(model, ask);
      if (Result.isSuccess(answer)) {
        return answer.success;
      }
      failures.push({ name: `${model.name} from ${partsOf(model.id).provider}`, failure: answer.failure });
      if (!isProviderFailure(answer.failure.kind)) {
        break;
      }
    }

    const [first, ...others] = failures;
    if (first === undefined) {
      return yield* new NotMade({ detail: "There is no model to ask" });
    }
    return yield* others.length === 0
      ? first.failure
      : new NotMade({ detail: failures.map(({ name, failure }) => `${name}: ${failure.detail}`).join("\n") });
  });
});
