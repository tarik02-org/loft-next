import type { ImageModel } from "@loft/domain/imageModels";
import { makesImages, modelIdOf, vendorOf } from "@loft/domain/Model";
import type { ImageGenerator } from "@loft/plugin/server/Generators";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeGenerating } from "../providers/generating.ts";
import { ImageModels } from "./ImageModels.ts";

const imageModelOf = (
  provider: string,
  { id: name, name: called, takes, made, released, price }: ProvidedModel,
  where: Pick<ImageModel, "isOff" | "zones">,
): ImageModel => {
  const known = { id: modelIdOf(provider, name), ...(made === undefined ? {} : { made }) };
  return {
    ...known,
    ...where,
    ...(released === undefined ? {} : { released }),
    name: called,
    vendor: vendorOf(known),
    provider,
    takes,
    price,
  };
};

export const makeImageModels = Effect.fn("makeImageModels")(function* () {
  const { register, modelsAs, ask } = yield* makeGenerating<ImageGenerator>(makesImages);

  const models = modelsAs(imageModelOf);

  const make: ImageModels["Service"]["make"] = Effect.fn("ImageModels.make")((id, wanted) =>
    ask(id, `Nothing makes images with ${id} now`, (generator, of) => generator.make({ ...wanted, ...of })),
  );

  return ImageModels.of({ register, models, make });
});

export const ImageModelsLive = Layer.effect(ImageModels, makeImageModels());
