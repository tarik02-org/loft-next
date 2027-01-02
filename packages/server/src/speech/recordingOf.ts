import type { AttachmentId } from "@loft/domain/Attachment";
import { LARGEST_RECORDING, NotWritten, recordingTypeOf } from "@loft/domain/speech";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Attachments } from "../files/Attachments.ts";
import type { KeptAttachment } from "../files/Attachments.ts";

const gone = () => new NotWritten({ reason: "Gone", detail: "The recording is no longer on the server" });

/** A recording as a model gets it, if `isMeant` says that the file may be taken for one. */
export const recordingOf = Effect.fn("recordingOf")(
  function* (id: AttachmentId, isMeant: (file: KeptAttachment) => boolean = () => true) {
    const attachments = yield* Attachments;
    const found = yield* attachments.get(id);
    const mimeType = recordingTypeOf(found.name);
    if (!isMeant(found) || mimeType === undefined) {
      return yield* new NotWritten({ reason: "Failed", detail: `${found.name} is no recording` });
    }
    const file = yield* attachments.open(id);
    if (file.size > LARGEST_RECORDING) {
      return yield* new NotWritten({ reason: "Failed", detail: "The recording is too long" });
    }
    return { mimeType, bytes: yield* Stream.mkUint8Array(ByteSource.content(file)) };
  },
  Effect.scoped,
  Effect.catchTag("NotFound", gone),
  Effect.catchTag(
    ["BlobProblem", "EnvironmentUnavailable", "FileFailed"],
    ({ message }) => new NotWritten({ reason: "Failed", detail: `The recording couldn't be read: ${message}` }),
  ),
);
