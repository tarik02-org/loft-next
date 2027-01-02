import type { NotWritten, RecordingType } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What somebody has said in the service of a plugin. */
export interface SpokenThere {
  readonly recording: { readonly mimeType: RecordingType; readonly bytes: Uint8Array };
  /** How long it is, as a model is waited for by that. */
  readonly seconds: number;
  /** The thread that it goes to, or where one is to begin with it. Settings and limits hold, and it is paid for, as for that. */
  readonly at: SpeechPlace;
}

/** Has speech written down, by the model that the person has chosen for it there. */
export class Speech extends Context.Service<
  Speech,
  {
    /** Its words, never none. Each call is paid for, so keep them. What fails says why, for a person and an agent. */
    readonly write: (spoken: SpokenThere) => Effect.Effect<string, NotWritten>;
  }
>()("@loft/plugin/server/Speech") {}
