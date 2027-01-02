import type { AttachmentId } from "@loft/domain/Attachment";
import type { NotWritten } from "@loft/domain/speech";
import { SpeechRpcs } from "@loft/domain/SpeechRpcs";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { Attachments } from "../files/Attachments.ts";
import { recordingOf } from "./recordingOf.ts";
import { Speech } from "./Speech.ts";
import type { Written } from "./Speech.ts";
import { SpeechModels } from "./SpeechModels.ts";

/** How long an answer is there for an app whose connection broke before it came. */
const REMEMBERED = Duration.minutes(10);

export const speechRpcs = SpeechRpcs.toLayer(
  Effect.gen(function* () {
    const attachments = yield* Attachments;
    const speech = yield* Speech;
    const { models } = yield* SpeechModels;
    const scope = yield* Effect.scope;
    const unsent = (id: AttachmentId) =>
      Effect.provideService(
        recordingOf(id, ({ projectId }) => projectId === null),
        Attachments,
        attachments,
      );
    const tries = new Map<string, Fiber.Fiber<Written, NotWritten>>();

    return SpeechRpcs.of({
      "speech.models": () => models,
      "speech.write": Effect.fnUntraced(function* ({ newId, attachmentId, ...spoken }) {
        const before = tries.get(newId);
        if (before !== undefined) {
          return yield* Fiber.join(before);
        }
        // Not of the request: that is over once the connection is, and what was paid for would be lost.
        const trying = yield* Effect.forkIn(
          unsent(attachmentId).pipe(
            Effect.flatMap((recording) => speech.write({ ...spoken, recording })),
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
