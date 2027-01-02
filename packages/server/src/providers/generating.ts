import type { Model, ModelId } from "@loft/domain/Model";
import type { Generator } from "@loft/plugin/server/Generators";
import { NotMade } from "@loft/plugin/server/Generators";
import { findModel } from "@loft/plugin/server/Models";
import type { ModelProvider, ProvidedModel } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { Changes } from "../changes/Changes.ts";
import { maskText } from "../secrets/mask.ts";
import { Providers } from "./Providers.ts";
import { makeWhereOffered } from "./whereOffered.ts";

/** Models that make one kind of thing, as far as a plugin that runs knows how to ask them. */
export const makeGenerating = Effect.fn("makeGenerating")(function* <One extends Generator>(
  isFor: (model: ProvidedModel) => boolean,
) {
  const { tell } = yield* Changes;
  const providers = yield* Providers;
  const whereOffered = yield* makeWhereOffered();
  const generators = new Set<One>();
  const generatorOf = (model: ProvidedModel) =>
    isFor(model) ? [...generators].find(({ protocols }) => protocols.includes(model.protocol)) : undefined;

  const register = (generator: One) =>
    Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => generators.add(generator)),
        tell("models"),
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => generators.delete(generator)),
          tell("models"),
        ),
    ).pipe(Effect.asVoid);

  /** All of them, in the order of their providers, each as `describe` has it. */
  const modelsAs = <A>(
    describe: (provider: string, model: ProvidedModel, where: Pick<Model, "isOff" | "zones">) => A,
  ) =>
    Effect.gen(function* () {
      const [where, all] = yield* Effect.all([whereOffered, providers.offered], { concurrency: 2 });
      return all.flatMap(({ provider, models }) =>
        models
          .filter((model) => generatorOf(model) !== undefined)
          .map((model) => describe(provider, model, where(provider))),
      );
    });

  /** Asks one, once. Nobody asks here whether it may be used. */
  const ask = Effect.fnUntraced(function* <A>(
    id: ModelId,
    nothing: string,
    make: (
      generator: One,
      of: { readonly model: ProvidedModel; readonly provider: Omit<ModelProvider, "models"> },
    ) => Effect.Effect<A, NotMade>,
  ) {
    const found = findModel(yield* providers.opened, id);
    const generator = found && generatorOf(found.model);
    if (found === undefined || generator === undefined) {
      return yield* new NotMade({ detail: nothing });
    }
    const { name, key, headers } = found.provider;
    // What a service says of a request may repeat what it was signed in with.
    const secrets = [...(key === null ? [] : [key]), ...Object.values(headers)].map(Redacted.value);
    return yield* make(generator, { model: found.model, provider: { name, key, headers } }).pipe(
      Effect.catchTag(
        "NotMade",
        ({ detail, kind, retryAfter }) =>
          new NotMade({
            detail: maskText(secrets, detail),
            ...(kind === undefined ? {} : { kind }),
            ...(retryAfter === undefined ? {} : { retryAfter }),
          }),
      ),
    );
  });

  return { register, modelsAs, ask };
});
