import type { NotFound } from "@loft/domain/error";
import type { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Has the recordings of messages written down, and their agents go on with the words. */
export class VoiceMessages extends Context.Service<
  VoiceMessages,
  {
    /** Begins with those of a thread that nobody writes down yet. It does not wait for them. */
    readonly write: (id: ThreadId) => Effect.Effect<void>;
    /** Once more, with another model if one is named. */
    readonly again: (id: ThreadId, messageId: string, model?: ModelId) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/actions/VoiceMessages") {}
