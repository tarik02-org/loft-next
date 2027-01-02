import type { SpeechModel } from "@loft/domain/speechModels";
import type { ModelId } from "@loft/domain/Model";
import type { MadeTranscript, NotMade, TranscriptGenerator, WantedTranscript } from "@loft/plugin/server/Generators";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What writes down speech: models of providers, as far as a plugin that runs knows how to ask them. */
export class SpeechModels extends Context.Service<
  SpeechModels,
  {
    readonly register: (generator: TranscriptGenerator) => Effect.Effect<void, never, Scope.Scope>;
    /** All of them, in the order of their providers. Which may be used somewhere is `speechModelsIn`. */
    readonly models: Effect.Effect<ReadonlyArray<SpeechModel>>;
    /** Asks one, once. Nobody asks here whether it may be used. */
    readonly make: (
      model: ModelId,
      wanted: Omit<WantedTranscript, "model" | "provider">,
    ) => Effect.Effect<MadeTranscript, NotMade>;
  }
>()("@loft/server/speech/SpeechModels") {}
