import type { ImageModel } from "@loft/domain/imageModels";
import type { ModelId } from "@loft/domain/Model";
import type { ImageGenerator, MadeImage, NotMade, WantedImage } from "@loft/plugin/server/Generators";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What makes images: models of providers, as far as a plugin that runs knows how to ask them. */
export class ImageModels extends Context.Service<
  ImageModels,
  {
    readonly register: (generator: ImageGenerator) => Effect.Effect<void, never, Scope.Scope>;
    /** All of them, in the order of their providers. Which may be used somewhere is `imageModelsIn`. */
    readonly models: Effect.Effect<ReadonlyArray<ImageModel>>;
    /** Asks one, once. Nobody asks here whether it may be used. */
    readonly make: (
      model: ModelId,
      wanted: Omit<WantedImage, "model" | "provider">,
    ) => Effect.Effect<MadeImage, NotMade>;
  }
>()("@loft/server/images/ImageModels") {}
