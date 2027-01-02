import * as Schema from "effect/Schema";

import { EngineId, Tokens } from "./Engine.ts";
import { makerOf } from "./modelNames.ts";
import { Zones } from "./Zones.ts";

/**
 * Loft's name for a model says who provides it: `<provider>/<the provider's name for it>`. Whatever was stored for one
 * is one, as a thread that nothing answers any more is shown all the same.
 */
export const ModelId = Schema.String.pipe(Schema.brand("ModelId"));
export type ModelId = typeof ModelId.Type;
export const modelIdOf = (provider: string, name: string): ModelId => ModelId.make(`${provider}/${name}`);
/** Names of providers have no slash, and those of models may. Without any, nobody provides it. */
export const partsOf = (id: ModelId): { readonly provider: string; readonly name: string } => {
  const cut = id.indexOf("/");
  return cut === -1 ? { provider: "", name: id } : { provider: id.slice(0, cut), name: id.slice(cut + 1) };
};

/** What people call the models of a maker, by how these are named. The first that fits counts. */
const FAMILIES: ReadonlyArray<readonly [family: string, names: RegExp]> = [
  ["Claude", /^claude/],
  ["GLM", /^(?:glm|chatglm)/],
  ["GPT", /^(?:gpt|chat|codex|o\d)/],
  ["Gemini", /^gemini/],
  ["Gemma", /^gemma/],
  ["DeepSeek", /^deepseek/],
  ["Qwen", /^(?:qwen|qwq|qvq)/],
  ["Kimi", /^(?:kimi|moonshot)/],
  ["MiniMax", /^minimax/],
  ["Grok", /^grok/],
  ["Mistral", /^(?:mistral|mixtral|ministral|magistral|codestral|devstral|pixtral|voxtral)/],
  ["Meta", /^(?:llama|codellama|meta-llama|muse)/],
  ["NVIDIA", /^(?:nemotron|nvidia)/],
  ["Cohere", /^(?:command|cohere)/],
  ["StepFun", /^step-/],
  ["Hunyuan", /^hunyuan/],
];

/** Models of one maker, whoever provides them, such as `openai/gpt-6-sol`; none where the name does not say it. */
export const familyOf = (id: ModelId): string | undefined => {
  const name = id.slice(id.lastIndexOf("/") + 1).toLowerCase();
  return FAMILIES.find(([, names]) => names.test(name))?.[0];
};

/** `arcee-ai` is `Arcee AI`. */
const inWords = (maker: string): string =>
  maker
    .split("-")
    .map((word) => (word.length < 4 ? word.toUpperCase() : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`))
    .join(" ");

/**
 * Who made a model, in a word for people: its family, or else its maker, as far as catalogs or its own name say that, or
 * else who provides it.
 */
export const vendorOf = ({ id, made }: { readonly id: ModelId; readonly made?: string }): string => {
  const { provider, name } = partsOf(id);
  const { maker } = makerOf(made ?? name);
  // One with several parts is a place at the provider, and nobody's name.
  const family = familyOf(id) ?? (made === undefined ? undefined : familyOf(ModelId.make(made)));
  return family ?? (maker === null || maker.includes("/") ? provider : inWords(maker));
};

/** How long a model thinks before it answers. A model takes some of them. */
export const Effort = Schema.Literals(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type Effort = typeof Effort.Type;

export const Speed = Schema.Literals(["normal", "fast", "ultrafast"]);
export type Speed = typeof Speed.Type;

/**
 * What a call costs that takes in more than `above` tokens: all of it, and not only what is over. In US dollars for a
 * million tokens of each kind.
 */
export const PriceTier = Schema.Struct({ above: Schema.Int, ...Tokens.fields });
export type PriceTier = typeof PriceTier.Type;

export const Price = Schema.Struct({
  ...Tokens.fields,
  /** The smallest first; none where a token costs the same at any size. */
  tiers: Schema.Array(PriceTier),
});
export type Price = typeof Price.Type;

/** What a model is given, or gives. */
export const Modality = Schema.Literals(["text", "image", "audio", "video", "file"]);
export type Modality = typeof Modality.Type;

/** What a model can do and costs. Each is `null` where nobody knows it, and never a guess. */
export const ModelFacts = Schema.Struct({
  /** How much it takes in at once, the answer included, in tokens. */
  window: Schema.NullOr(Schema.Int),
  /** The most of the window that is not for the answer, where the service has such a limit. */
  longestInput: Schema.NullOr(Schema.Int),
  /** In tokens. */
  longestAnswer: Schema.NullOr(Schema.Int),
  efforts: Schema.NullOr(Schema.Array(Effort)),
  takes: Schema.NullOr(Schema.Array(Modality)),
  makes: Schema.NullOr(Schema.Array(Modality)),
  price: Schema.NullOr(Price),
  speedPrices: Schema.optionalKey(
    Schema.Struct({ fast: Schema.optionalKey(Price), ultrafast: Schema.optionalKey(Price) }),
  ),
});
export type ModelFacts = typeof ModelFacts.Type;

export const NOTHING_KNOWN: ModelFacts = {
  window: null,
  longestInput: null,
  longestAnswer: null,
  efforts: null,
  takes: null,
  makes: null,
  price: null,
};

type Makes = Pick<ModelFacts, "makes">;
export const makesImages = ({ makes }: Makes): boolean => makes?.includes("image") ?? false;
/** Whether it answers in words and also hears. What only writes down speech is asked in another way. */
export const hearsSpeech = ({ takes, makes }: Pick<ModelFacts, "takes" | "makes">): boolean =>
  takes?.includes("audio") === true && runsAgents({ makes });
/** One that nobody knows anything of may well run an agent. */
export const runsAgents = ({ makes }: Makes): boolean =>
  makes === null || (makes.includes("text") && !makes.includes("image"));

/** How many tokens a conversation can have with a model; `null` where nobody knows. */
export const roomOf = ({ window, longestInput }: Pick<ModelFacts, "window" | "longestInput">): number | null =>
  window === null || longestInput === null ? (window ?? longestInput) : Math.min(window, longestInput);

/** From how many tokens on each one costs more, of the sizes from `least` on; `null` where none does. */
export const dearerAbove = (price: Price | null, least = 0): number | null =>
  price?.tiers.find((tier) => tier.above >= least && (tier.input > price.input || tier.output > price.output))?.above ??
  null;

/** What one call of a model costs, in US dollars. Several together would be taken for a larger one. */
export const callCost = (tokens: Tokens, price: Price): number => {
  const context = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const { input, output, cacheRead, cacheWrite } = price.tiers.findLast(({ above }) => context > above) ?? price;
  return (
    (tokens.input * input + tokens.output * output + tokens.cacheRead * cacheRead + tokens.cacheWrite * cacheWrite) /
    1_000_000
  );
};

/** A model a thread can use. */
export const Model = Schema.Struct({
  /** Several engines may offer the same one. */
  id: ModelId,
  engine: EngineId,
  name: Schema.String,
  /** Who made it, as `vendorOf` calls that: `Claude`, `GPT`. */
  vendor: Schema.String,
  provider: Schema.String,
  /** A person has turned its provider off, so nobody may use it, whatever settings say. */
  isOff: Schema.optionalKey(Schema.Boolean),
  /** Those that its provider is for; all of them without it. */
  zones: Schema.optionalKey(Zones),
  /**
   * Whose it is and what they call it, such as `anthropic/claude-opus-5-6`, as far as that is certain: two providers have
   * the same model where this is the same.
   */
  made: Schema.optionalKey(Schema.String),
  efforts: Schema.Array(Effort),
  /** Used where none is chosen. */
  defaultEffort: Effort,
  speeds: Schema.optionalKey(Schema.Array(Speed)),
  /**
   * For how long its provider can be asked to keep what it has read, in minutes, the shortest first. Left out where there
   * is nothing to choose.
   */
  lifetimes: Schema.optionalKey(Schema.Array(Schema.Int)),
  /** A newer model of its kind is offered too. */
  superseded: Schema.Boolean,
  facts: ModelFacts,
});
export type Model = typeof Model.Type;

export const speedFor = (model: Model | undefined, wanted: Speed = "normal"): Speed =>
  model?.speeds?.includes(wanted) ? wanted : "normal";

export const priceAt = (facts: ModelFacts, speed: Speed): Price | null =>
  speed === "normal" ? facts.price : (facts.speedPrices?.[speed] ?? null);
