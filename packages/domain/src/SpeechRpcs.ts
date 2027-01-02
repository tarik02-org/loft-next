import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { AttachmentId } from "./Attachment.ts";
import { ModelId } from "./Model.ts";
import { NewId } from "./newId.ts";
import { ProjectId } from "./ProjectId.ts";
import { Chosen } from "./Profile.ts";
import { LONGEST_RECORDING, MOST_AROUND, NotWritten } from "./speech.ts";
import { SpeechModel } from "./speechModels.ts";
import { ThreadId } from "./Thread.ts";
import { ZoneId } from "./ZoneId.ts";

/** For whom somebody speaks: a thread, or one that is still to begin in a project or a zone. */
export const SpeechPlace = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: ThreadId }),
  Schema.TaggedStruct("Project", { projectId: ProjectId }),
  Schema.TaggedStruct("Zone", { zoneId: ZoneId }),
]);
export type SpeechPlace = typeof SpeechPlace.Type;

export class SpeechRpcs extends RpcGroup.make(
  /** Those that write down speech, as far as Loft can ask them, in the order of their providers. */
  Rpc.make("models", { success: Schema.Array(SpeechModel) }),
  /**
   * Writes down a recording that was uploaded and belongs to no message. The server forgets it once its text is there,
   * and keeps it for another try otherwise.
   */
  Rpc.make("write", {
    payload: {
      /** Of this try: asked for again by the same one, nobody pays twice. */
      newId: NewId,
      attachmentId: AttachmentId,
      at: SpeechPlace,
      /** What the thread that is still to begin is to use. */
      uses: Schema.optionalKey(ModelId),
      /** Instead of the one that is meant there. */
      model: Schema.optionalKey(Chosen),
      /** How long somebody spoke, by which a model is waited for. */
      seconds: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 2 * LONGEST_RECORDING })),
      /** What is written before the place where the text goes. */
      before: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MOST_AROUND))),
    },
    success: Schema.Struct({ text: Schema.String, model: ModelId }),
    error: NotWritten,
  }),
).prefix("speech.") {}
