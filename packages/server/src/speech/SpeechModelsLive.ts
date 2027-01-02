import { hearsSpeech, modelIdOf, vendorOf } from "@loft/domain/Model";
import type { SpeechModel } from "@loft/domain/speechModels";
import type { TranscriptGenerator } from "@loft/plugin/server/Generators";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeGenerating } from "../providers/generating.ts";
import { SpeechModels } from "./SpeechModels.ts";

/** What does nothing else is spoken to in a way of its own. */
const onlyWrites = ({ protocol }: ProvidedModel) => protocol === "openai-transcriptions";

const speechModelOf = (
  provider: string,
  model: ProvidedModel,
  where: Pick<SpeechModel, "isOff" | "zones">,
): SpeechModel => {
  const { id: name, name: called, made, released, price } = model;
  const known = { id: modelIdOf(provider, name), ...(made === undefined ? {} : { made }) };
  return {
    ...known,
    ...where,
    ...(released === undefined ? {} : { released }),
    name: called,
    vendor: vendorOf(known),
    provider,
    hears: !onlyWrites(model),
    price,
  };
};

export const makeSpeechModels = Effect.fn("makeSpeechModels")(function* () {
  const { register, modelsAs, ask } = yield* makeGenerating<TranscriptGenerator>(
    (model) => onlyWrites(model) || hearsSpeech(model),
  );

  const models = modelsAs(speechModelOf);

  const make: SpeechModels["Service"]["make"] = Effect.fn("SpeechModels.make")((id, wanted) =>
    ask(id, `Nothing writes down speech with ${id} now`, (generator, of) => generator.make({ ...wanted, ...of })),
  );

  return SpeechModels.of({ register, models, make });
});

export const SpeechModelsLive = Layer.effect(SpeechModels, makeSpeechModels());
