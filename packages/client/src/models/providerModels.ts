import { makesImages } from "@loft/domain/Model";
import type { Modality } from "@loft/domain/Model";
import { AgentProtocol, Protocol } from "@loft/domain/Provider";
import type { OwnModel, ProviderModel } from "@loft/domain/Provider";

import { rateOf, shortTokens } from "@loft/domain/usageWords";

export const PROTOCOLS: Readonly<Record<Protocol, string>> = {
  "anthropic-messages": "Anthropic messages",
  "openai-responses": "OpenAI responses",
  "openai-completions": "OpenAI completions",
  google: "Google",
  "openai-images": "OpenAI images",
  "openai-transcriptions": "OpenAI transcripts",
};
/** What can be said of a whole provider, for its models that run agents. */
export const AGENT_PROTOCOL_OPTIONS = AgentProtocol.literals.map(
  (protocol) => [protocol, PROTOCOLS[protocol]] as const,
);
export const PROTOCOL_OPTIONS = Protocol.literals.map((protocol) => [protocol, PROTOCOLS[protocol]] as const);

export const MODALITIES: Readonly<Record<Modality, string>> = {
  text: "Text",
  image: "Images",
  audio: "Audio",
  video: "Video",
  file: "Files",
};

/** Where a value of a model is from, in the words that a person sees. */
export const sourceOf = (
  { id, usual, from, own }: ProviderModel,
  field: Exclude<keyof OwnModel, "isOffered">,
): string => {
  if (own[field] !== undefined) {
    return "Set by you";
  }
  const source = from[field];
  if (source !== null) {
    return `From ${source}`;
  }
  if (field === "protocol") {
    return "Detected from its name and address";
  }
  if (field === "makes" && usual.makes !== null) {
    return "Detected from its name";
  }
  if (field === "name" && usual.name === id) {
    return "The provider's name for it";
  }
  // Most services count the answer too, and have no such limit.
  return field === "longestInput" && usual.window !== null ? "The whole window" : "Unknown";
};

/** The value that counts. */
const valueOf = <Field extends "window" | "longestInput" | "longestAnswer" | "efforts" | "takes" | "makes" | "price">(
  { usual, own }: ProviderModel,
  field: Field,
): ProviderModel["usual"][Field] | NonNullable<OwnModel[Field]> => own[field] ?? usual[field];

export const nameOf = ({ usual, own }: ProviderModel): string => own.name ?? usual.name;

type OwnPrice = NonNullable<OwnModel["price"]>;

/** Where tokens cost more in a large context: `Above 272K tokens: $4 / $15`. A person's own price counts at any size. */
export const tierLines = ({ usual, own }: Pick<ProviderModel, "usual" | "own">): ReadonlyArray<string> =>
  own.price !== undefined || usual.price === null
    ? []
    : usual.price.tiers.map(
        ({ above, input, output, cacheRead, cacheWrite }) =>
          `Above ${shortTokens(above)} tokens: ${rateOf(input)} / ${rateOf(output)}, cache ${rateOf(cacheRead)} / ${rateOf(cacheWrite)}`,
      );
/** As it is typed. */
type PriceDraft = Readonly<Partial<Record<keyof OwnPrice, string>>>;

export const priceDraft = (price: OwnPrice | undefined): PriceDraft =>
  price === undefined ? {} : Object.fromEntries(Object.entries(price).map(([kind, amount]) => [kind, String(amount)]));

/**
 * What was typed as a price, over the one that is known; nothing if nothing was typed, and `incomplete` where a price
 * for reading or for writing is missing: nobody is to be told that it costs nothing. What the cache costs is that of
 * reading where nobody says it, as services without one charge it.
 */
export function priceFrom(draft: PriceDraft, usual: OwnPrice | null): OwnPrice | "incomplete" | undefined {
  const typed = (kind: keyof OwnPrice) => {
    const written = draft[kind]?.trim() ?? "";
    return written === "" || !(Number(written) >= 0) ? usual?.[kind] : Number(written);
  };
  if (Object.values(draft).every((written) => written.trim() === "")) {
    return undefined;
  }
  const [input, output] = [typed("input"), typed("output")];
  return input === undefined || output === undefined
    ? "incomplete"
    : { input, output, cacheRead: typed("cacheRead") ?? input, cacheWrite: typed("cacheWrite") ?? input };
}

/** `1M · 128K out · thinks · images · $4 / $20`, with a plus where a large context costs more. */
export function modelSummary(model: ProviderModel): string {
  if (makesImages({ makes: valueOf(model, "makes") })) {
    return "makes images";
  }
  if ((model.own.protocol ?? model.usual.protocol) === "openai-transcriptions") {
    return "writes down speech";
  }
  const [window, longest, efforts, takes, price] = [
    valueOf(model, "window"),
    valueOf(model, "longestAnswer"),
    valueOf(model, "efforts"),
    valueOf(model, "takes"),
    valueOf(model, "price"),
  ];
  return [
    window === null ? "size unknown" : shortTokens(window),
    ...(longest === null ? [] : [`${shortTokens(longest)} out`]),
    ...(efforts !== null && efforts.some((effort) => effort !== "off") ? ["thinks"] : []),
    ...(takes?.includes("image") === true ? ["images"] : []),
    price === null
      ? "price unknown"
      : `${rateOf(price.input)} / ${rateOf(price.output)}${tierLines(model).length === 0 ? "" : "+"}`,
  ].join(" · ");
}
