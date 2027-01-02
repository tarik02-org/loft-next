import * as Effect from "effect/Effect";

import { here } from "#/connection/place.ts";
import { loft } from "#/connection/rpc.ts";
import { uploadAttachment } from "#/queries/files.ts";
import { makeDictations, Unheard } from "#/speech/dictations.ts";
import { makeRecordings } from "#/speech/recordings.ts";

const recordings = Effect.runSync(
  Effect.cached(Effect.flatMap(here, ({ device, voice }) => makeRecordings(device, voice.recordings))),
);

/** Those of this page. */
export const dictationsHere = makeDictations({
  voice: Effect.map(here, ({ voice }) => voice),
  recordings,
  upload: (file) => uploadAttachment(file, () => undefined),
  write: (wish) => Effect.catchTag(loft["speech.write"](wish), "RpcClientError", () => new Unheard()),
  newId: () => crypto.randomUUID(),
});

/** For when somebody signs out. */
export const forgetRecordings: Effect.Effect<void> = Effect.flatMap(recordings, ({ clear }) => clear);
