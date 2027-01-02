import type { Place, SentAnswer } from "@loft/client/connection/place";
import { sendingOf } from "@loft/client/connection/resuming";
import * as Effect from "effect/Effect";
import { defaultOptions } from "tus-js-client";

import { alone } from "#/connection/alone.ts";

/** In one request. A proxy may let no more through, or for no longer. */
const PIECE = 16 * 1024 * 1024;
export const resumable: Place["resumable"] = Effect.fnUntraced(function* (path, file) {
  if (!(file instanceof Blob)) {
    return yield* Effect.die(new Error("A page sends only files and what is like them"));
  }
  const { upload, send, forget } = sendingOf({
    from: file,
    file,
    endpoint: `${window.location.origin}${path}`,
    chunkSize: PIECE,
  });
  // Another file may have the name and size of a picture that was never a file.
  if (file instanceof File) {
    const mark = yield* Effect.promise(() => defaultOptions.fingerprint(file, upload.options));
    if ((yield* alone(mark)) === true) {
      upload.options.storeFingerprintForResuming = true;
      const [before] = yield* Effect.promise(() => upload.findPreviousUploads());
      if (before !== undefined) {
        upload.resumeFromPreviousUpload(before);
      }
    }
  }
  return {
    send: (onProgress) =>
      send(onProgress).pipe(
        // A browser says of a file that somebody changed on the disk only that nothing was sent.
        Effect.tapError(() => Effect.tryPromise(() => file.slice(0, 1).arrayBuffer())),
        Effect.catchTag("UnknownError", () =>
          Effect.succeed<SentAnswer>({ _tag: "Refused", status: 400, says: `${file.name} changed during the upload` }),
        ),
      ),
    forget,
  };
});
