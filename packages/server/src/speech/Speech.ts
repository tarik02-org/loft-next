import type { ModelId } from "@loft/domain/Model";
import type { NotWritten, RecordingType } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What somebody has said, and for whom. */
export interface Spoken {
  readonly recording: { readonly mimeType: RecordingType; readonly bytes: Uint8Array };
  readonly at: SpeechPlace;
  /** What the thread uses, where that is still to begin. */
  readonly uses?: ModelId;
  /** Instead of the one that is meant there. */
  readonly model?: ModelId;
  /** What was written before it. */
  readonly before?: string;
}

export interface Written {
  /** Never empty: that nothing was heard is no answer, as somebody may have spoken. */
  readonly text: string;
  readonly model: ModelId;
}

/** Writes down speech, by what the settings say there. */
export class Speech extends Context.Service<
  Speech,
  {
    /** Asks the model once. What it takes counts for the place. */
    readonly write: (spoken: Spoken) => Effect.Effect<Written, NotWritten>;
  }
>()("@loft/server/speech/Speech") {}
