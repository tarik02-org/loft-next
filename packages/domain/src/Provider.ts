import * as Schema from "effect/Schema";

import { CredentialRef, SharedCredentialRef } from "./Credential.ts";
import { nameIn, slugOf } from "./limits.ts";
import { Effort, Modality, ModelFacts } from "./Model.ts";
import { TurnLimits } from "./TurnSlot.ts";
import { Zones } from "./Zones.ts";

export const PROVIDER_NAME = slugOf(41);
/** The first part of its models' names: `cpa/claude-opus-5-6`. */
export const ProviderName = nameIn(PROVIDER_NAME).pipe(Schema.brand("ProviderName"));
export type ProviderName = typeof ProviderName.Type;
/** The name of one that is there, whatever it is: also one that nobody could give it now is shown, and can be removed. */
export const GivenProviderName = Schema.String.pipe(Schema.brand("ProviderName"));

/** How harnesses speak to models. */
export const AgentProtocol = Schema.Literals([
  "anthropic-messages",
  "openai-responses",
  "openai-completions",
  "google",
]);
export type AgentProtocol = typeof AgentProtocol.Type;
export const isAgentProtocol = Schema.is(AgentProtocol);

/** How models are spoken to. A gateway may speak several. Another way to have something made is a word here. */
export const Protocol = Schema.Literals([...AgentProtocol.literals, "openai-images", "openai-transcriptions"]);
export type Protocol = typeof Protocol.Type;

const TokenCount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000_000 }));
const Dollars = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

/** What a person says of a model. It counts before what a catalog says; what is left out is from there. */
export const OwnModel = Schema.Struct({
  name: Schema.optionalKey(Schema.NonEmptyString),
  protocol: Schema.optionalKey(Protocol),
  /** Whether people may choose it. Without a word, the provider's `offersAll` says. */
  isOffered: Schema.optionalKey(Schema.Boolean),
  window: Schema.optionalKey(TokenCount),
  longestInput: Schema.optionalKey(TokenCount),
  longestAnswer: Schema.optionalKey(TokenCount),
  efforts: Schema.optionalKey(Schema.NonEmptyArray(Effort)),
  takes: Schema.optionalKey(Schema.NonEmptyArray(Modality)),
  makes: Schema.optionalKey(Schema.NonEmptyArray(Modality)),
  /** At any size of the context. */
  price: Schema.optionalKey(
    Schema.Struct({ input: Dollars, output: Dollars, cacheRead: Dollars, cacheWrite: Dollars }),
  ),
});
export type OwnModel = typeof OwnModel.Type;

/** A model of a provider, with where each thing that is known of it is from. */
export const ProviderModel = Schema.Struct({
  /** The provider's name for it. */
  id: Schema.String,
  /** Typed in by a person, as the provider does not list it. */
  isTyped: Schema.Boolean,
  isOffered: Schema.Boolean,
  /** What a catalog says, or what is guessed from the name and the address where that is the only way. */
  usual: Schema.Struct({ name: Schema.String, protocol: Protocol, ...ModelFacts.fields }),
  /** Which catalog says so; `null` where none does. */
  from: Schema.Struct({
    name: Schema.NullOr(Schema.String),
    protocol: Schema.NullOr(Schema.String),
    window: Schema.NullOr(Schema.String),
    longestInput: Schema.NullOr(Schema.String),
    longestAnswer: Schema.NullOr(Schema.String),
    efforts: Schema.NullOr(Schema.String),
    takes: Schema.NullOr(Schema.String),
    makes: Schema.NullOr(Schema.String),
    price: Schema.NullOr(Schema.String),
  }),
  own: OwnModel,
  /** What was said of it cannot be read. It is not offered until somebody says something of it again. */
  isBroken: Schema.optionalKey(Schema.Literal(true)),
});
export type ProviderModel = typeof ProviderModel.Type;

/** A service that answers for models: a vendor, or a gateway in front of several. Its key and headers stay on the server. */
export const Provider = Schema.Struct({
  name: GivenProviderName,
  baseUrl: Schema.String,
  /** The one that all of its models are spoken to in, but for those that make images or write down speech; without it, that is found for each. */
  protocol: Schema.NullOr(AgentProtocol),
  /** Its key; none where it asks for none, or where a variable has it. */
  credential: Schema.NullOr(SharedCredentialRef),
  /** Its key was written for it, and goes with it unless something else uses it. */
  ownsKey: Schema.Boolean,
  /** The names of headers that are sent with each request. */
  headers: Schema.Array(Schema.String),
  /** Whether models are offered that nobody has spoken of, such as new ones. */
  offersAll: Schema.Boolean,
  /** The environment variable that it comes from. Such a one is changed only in its models. */
  variable: Schema.NullOr(Schema.String),
  models: Schema.Array(ProviderModel),
  /**
   * What is stored of it cannot be read, but for what is here. It is not used until it is saved anew, which its name may
   * not allow.
   */
  isBroken: Schema.optionalKey(Schema.Literal(true)),
});
export type Provider = typeof Provider.Type;

/** The longest picture for a mark, in Base64: one of 96 by 96 has far less. */
export const LONGEST_PICTURE = 64_000;
// oxlint-disable-next-line loft/intl-everywhere -- An app without it takes them as they are: the server has looked.
const GRAPHEMES = "Segmenter" in Intl ? new Intl.Segmenter("en", { granularity: "grapheme" }) : undefined;

/** How a person wants a provider to look. */
export const ProviderMark = Schema.Union([
  /** One of those that come with the app, by its name. */
  Schema.TaggedStruct("Drawing", { name: Schema.NonEmptyString.check(Schema.isMaxLength(60)) }),
  Schema.TaggedStruct("Letters", {
    letters: Schema.NonEmptyString.check(
      Schema.isMaxLength(40),
      Schema.makeFilter(
        (text) => GRAPHEMES === undefined || [...GRAPHEMES.segment(text)].length <= 2 || "At most two letters",
      ),
    ),
    /** In degrees. */
    hue: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 359 })),
  }),
  /** A picture of their own, which is always a PNG: the app draws anew what a person chooses, so nothing else is in it. */
  Schema.TaggedStruct("Picture", {
    png: Schema.String.check(
      Schema.isMaxLength(LONGEST_PICTURE),
      Schema.isPattern(/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/),
    ),
  }),
]);
export type ProviderMark = typeof ProviderMark.Type;

/** How a provider looks, and for which zones it is: of a service, a program, or what comes from a variable. */
export const MarkedProvider = Schema.Struct({
  name: GivenProviderName,
  /** What the service at its address looks like, as `usualMarkOf` calls that; `null` where nobody knows it. */
  usual: Schema.NullOr(Schema.String),
  /** What a person has chosen instead. */
  own: Schema.NullOr(ProviderMark),
  /** Those whose threads may use its models. */
  zones: Zones,
  /** How many turns may be at work there at once; left out where no limit is set. */
  turnLimits: Schema.optionalKey(TurnLimits),
});
export type MarkedProvider = typeof MarkedProvider.Type;

/** A key: one that is kept already, a new one, or none. */
export const ProviderKey = Schema.Union([
  Schema.TaggedStruct("Stored", { ref: CredentialRef }),
  Schema.TaggedStruct("New", { value: Schema.NonEmptyString }),
  Schema.TaggedStruct("None", {}),
]);
export type ProviderKey = typeof ProviderKey.Type;

export const ProviderHeader = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/)),
  /** Without it, the one there is stays. */
  value: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[\t\x20-\x7e\x80-\xff]+$/))),
});
export type ProviderHeader = typeof ProviderHeader.Type;

export const SaveProvider = Schema.Struct({
  baseUrl: Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s?#]+$/)),
  protocol: Schema.NullOr(AgentProtocol),
  /** Without it, the one there is stays. */
  key: Schema.optionalKey(ProviderKey),
  headers: Schema.Array(ProviderHeader),
  offersAll: Schema.Boolean,
  /** Saves it also when it does not answer now. */
  anyway: Schema.optionalKey(Schema.Literal(true)),
});
export type SaveProvider = typeof SaveProvider.Type;

/** Says something of a model, or takes back what was said of it when nothing is left. */
export const SaveModel = Schema.Struct({ id: Schema.NonEmptyString, own: OwnModel });
export type SaveModel = typeof SaveModel.Type;

/** A service that is well known, to begin with. */
export const ProviderPreset = Schema.Struct({
  id: ProviderName,
  name: Schema.String,
  baseUrl: Schema.String,
  protocol: Schema.NullOr(AgentProtocol),
});
export type ProviderPreset = typeof ProviderPreset.Type;

/** Whether one model answered in one protocol, and what is wrong if not. */
export const Probe = Schema.Struct({
  model: Schema.String,
  protocol: Protocol,
  problem: Schema.NullOr(Schema.String),
});
export type Probe = typeof Probe.Type;

/** What came of asking a provider, in words for a person. */
export const ProviderCheck = Schema.Struct({
  /** How many models it lists; `null` if it has no list. */
  listed: Schema.NullOr(Schema.Int),
  problem: Schema.NullOr(Schema.String),
  /** One model for each protocol that is in use. */
  probes: Schema.Array(Probe),
});
export type ProviderCheck = typeof ProviderCheck.Type;

export class ProviderUnavailable extends Schema.TaggedError<ProviderUnavailable>()("ProviderUnavailable", {
  provider: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `${this.provider} cannot be used: ${this.detail}`;
  }
}
