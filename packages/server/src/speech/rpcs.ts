import type { AttachmentId } from "@loft/domain/Attachment";
import { LARGEST_RECORDING, NotWritten, recordingTypeOf } from "@loft/domain/speech";
import { SpeechRpcs } from "@loft/domain/SpeechRpcs";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { Attachments } from "../files/Attachments.ts";
import { Speech } from "./Speech.ts";
import type { Written } from "./Speech.ts";
import { SpeechModels } from "./SpeechModels.ts";

/** How long an answer is there for an app whose connection broke before it came. */
const REMEMBERED = Duration.minutes(10);

const gone = () => new NotWritten({ reason: "Gone", detail: "The recording is no longer on the server" });

export const speechRpcs = SpeechRpcs.toLayer(
  Effect.gen(function* () {
    const attachments = yield* Attachments;
    const speech = yield* Speech;
    const { models } = yield* SpeechModels;
    const scope = yield* Effect.scope;
    const tries = new Map<string, Fiber.Fiber<Written, NotWritten>>();

    const recordingIn = Effect.fnUntraced(
      function* (id: AttachmentId) {
        const { name, projectId } = yield* attachments.get(id);
        const mimeType = recordingTypeOf(name);
        if (projectId !== null || mimeType === undefined) {
          return yield* new NotWritten({ reason: "Failed", detail: `${name} is no recording` });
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

    return SpeechRpcs.of({
      "speech.models": () => models,
      "speech.write": Effect.fnUntraced(function* ({ newId, attachmentId, ...spoken }) {
        const before = tries.get(newId);
        if (before !== undefined) {
          return yield* Fiber.join(before);
        }
        // Not of the request: that is over once the connection is, and what was paid for would be lost.
        const trying = yield* Effect.forkIn(
          Effect.flatMap(recordingIn(attachmentId), (recording) => speech.write({ ...spoken, recording })).pipe(
            Effect.tap(() => attachments.forgetUnsent(attachmentId)),
          ),
          scope,
        );
        tries.set(newId, trying);
        yield* Effect.forkIn(
          Effect.andThen(
            Effect.sleep(REMEMBERED),
            Effect.sync(() => tries.delete(newId)),
          ),
          scope,
        );
        return yield* Fiber.join(trying);
      }),
    });
  }),
);
