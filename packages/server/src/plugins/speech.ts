import { LARGEST_RECORDING, NotWritten } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import { Speech as SpeechOfPlugins } from "@loft/plugin/server/Speech";
import type { SpokenThere } from "@loft/plugin/server/Speech";
import * as Effect from "effect/Effect";

import { Profiles } from "../profiles/Profiles.ts";
import { Speech } from "../speech/Speech.ts";
import { makeSettingsAt } from "./settingsAt.ts";
import { makeUsualModel } from "./usualModel.ts";

/** Without a person at the page, a thread that is still to begin is written for by the model that it will have. */
export const makePluginSpeech = Effect.fn("makePluginSpeech")(function* () {
  const speech = yield* Speech;
  const profiles = yield* Profiles;
  const settingsAt = yield* makeSettingsAt();
  const usualModel = yield* makeUsualModel();

  const usesIn = (at: SpeechPlace) =>
    Effect.gen(function* () {
      if (at._tag === "Thread") {
        return undefined;
      }
      const place = at._tag === "Project" ? at.projectId : at;
      const { model, effort } = yield* usualModel(place);
      return (yield* profiles.choose(model, { settings: yield* settingsAt(place), effort })).model;
    }).pipe(Effect.catchTag(["NotFound", "Rejected"], () => Effect.undefined));

  const write = Effect.fn("Speech.write")(function* (spoken: SpokenThere) {
    if (spoken.recording.bytes.length > LARGEST_RECORDING) {
      return yield* new NotWritten({
        reason: "Failed",
        detail: `It is larger than ${LARGEST_RECORDING / 1024 / 1024} MB`,
      });
    }
    const uses = yield* usesIn(spoken.at);
    const { text } = yield* speech.write({ ...spoken, ...(uses === undefined ? {} : { uses }) });
    return text;
  });

  return SpeechOfPlugins.of({ write });
});
