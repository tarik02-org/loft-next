import * as Schema from "effect/Schema";

import { ModelId, partsOf, Price, vendorOf } from "./Model.ts";
import { newestOfEach, plainestOf } from "./newestModels.ts";
import type { Resolved } from "./Settings.ts";
import { allowedIn } from "./whoRuns.ts";
import { Zones } from "./Zones.ts";

// Which model writes down speech in a place: `docs/internals/models.md`.

/** A model that writes down speech, of a provider that a plugin can ask for it. */
export const SpeechModel = Schema.Struct({
  id: ModelId,
  name: Schema.String,
  /** Who made it, as `vendorOf` calls that. */
  vendor: Schema.String,
  provider: Schema.String,
  isOff: Schema.optionalKey(Schema.Boolean),
  zones: Schema.optionalKey(Zones),
  made: Schema.optionalKey(Schema.String),
  released: Schema.optionalKey(Schema.String),
  /** Whether it answers in words and also hears. All others only write it down. */
  hears: Schema.Boolean,
  /** Of its tokens, where a catalog knows it. */
  price: Schema.NullOr(Price),
});
export type SpeechModel = typeof SpeechModel.Type;

type Rules = Parameters<typeof allowedIn>[0];

/** Those that may be used there. */
export const speechModelsIn = (settings: Rules, models: ReadonlyArray<SpeechModel>): ReadonlyArray<SpeechModel> =>
  allowedIn(settings, models);

/** OpenAI switches these off on 2027-02-26. */
const LEAVING = /(^|\/)(whisper-1|gpt-4o(-mini)?-transcribe)/;

/**
 * What writes down speech where nobody has chosen, of what may be used there: only a model of the provider that the
 * thread `uses`, as nobody else is meant to hear what is said. One that hears comes first, as it knows names from what
 * is around them, and of these one by the vendor of the thread's own model.
 */
export const usualSpeechModel = (
  allowed: ReadonlyArray<SpeechModel>,
  uses: ModelId | undefined,
): SpeechModel | undefined => {
  if (uses === undefined) {
    return undefined;
  }
  const { provider: its } = partsOf(uses);
  const own = allowed.filter(({ id, provider }) => provider === its && !LEAVING.test(partsOf(id).name));
  const hearing = own.filter(({ hears }) => hears);
  const newest = newestOfEach(hearing.length === 0 ? own : hearing);
  const vendor = vendorOf({ id: uses });
  return plainestOf(newest.filter((model) => model.vendor === vendor)) ?? plainestOf(newest);
};

/**
 * What writes down speech there; nothing where that is turned off, or nothing can. What a person has chosen has no other
 * in its place while it may not be used: what is said would go to somebody whom they did not mean.
 */
export const speechModelIn = (
  settings: Rules & Pick<Resolved, "speechModel">,
  models: ReadonlyArray<SpeechModel>,
  uses?: ModelId,
): SpeechModel | undefined => {
  const allowed = speechModelsIn(settings, models);
  const said = settings.speechModel;
  return said === undefined ? usualSpeechModel(allowed, uses) : allowed.find(({ id }) => id === said.value);
};
