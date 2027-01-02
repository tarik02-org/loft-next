import * as Schema from "effect/Schema";

import { ModelId, partsOf, Price, vendorOf } from "./Model.ts";
import { inOrder, ordersIn } from "./modelOrders.ts";
import type { Offers } from "./modelOrders.ts";
import { newestOfEach, plainestOf } from "./newestModels.ts";
import type { AnyProfile, Chosen } from "./Profile.ts";
import { isOrder } from "./Profile.ts";
import { NOTHING } from "./Settings.ts";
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

export type SpeechOffers = Offers<SpeechModel>;

/** What may be chosen there: models, and profiles that are for it. */
export const speechOffersIn = (
  settings: Resolved,
  models: ReadonlyArray<SpeechModel>,
  profiles: ReadonlyArray<AnyProfile>,
): SpeechOffers => {
  const offers = {
    models: speechModelsIn(settings, models),
    orders: profiles.filter((one) => isOrder(one)),
  };
  return { ...offers, orders: ordersIn(settings, offers) };
};

/** What was chosen beside the settings. */
interface SpeechWords {
  /** For this thread. */
  readonly own?: Chosen | undefined;
  /** Used last, which counts where neither the thread nor a setting says anything. */
  readonly last?: Chosen | undefined;
  /** The model of the thread. */
  readonly uses?: ModelId | undefined;
}

/** What somebody has chosen to write down speech there; `NOTHING` where that is turned off. */
export const speechChoiceIn = (
  { speechModel }: Pick<Resolved, "speechModel">,
  { own, last }: SpeechWords,
): Chosen | typeof NOTHING | undefined => {
  const said = speechModel?.value;
  return said === NOTHING ? NOTHING : (own ?? said ?? last);
};

/**
 * What writes down speech there, each where those before it can't; none where that is turned off, or nothing can. What a
 * person has chosen has no other in its place while it may not be used: what is said would go to somebody whom they did
 * not mean.
 */
export const speechOrderIn = (
  settings: Resolved,
  offers: SpeechOffers,
  words: SpeechWords,
): ReadonlyArray<SpeechModel> => {
  const chosen = speechChoiceIn(settings, words);
  if (chosen === undefined) {
    const usual = usualSpeechModel(offers.models, words.uses);
    return usual === undefined ? [] : [usual];
  }
  return chosen === NOTHING ? [] : inOrder(settings, offers, chosen);
};
