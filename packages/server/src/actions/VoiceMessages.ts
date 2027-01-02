import type { NotFound } from "@loft/domain/error";
import type { Chosen } from "@loft/domain/Profile";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Has the recordings of messages written down, and their agents go on with the words. */
export class VoiceMessages extends Context.Service<
  VoiceMessages,
  {
    /** Begins with those of a thread that nobody writes down yet. It does not wait for them. */
    readonly write: (id: ThreadId) => Effect.Effect<void>;
    /** Once more, with something else if that is named. */
    readonly again: (id: ThreadId, messageId: string, model?: Chosen) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/actions/VoiceMessages") {}
