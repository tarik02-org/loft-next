import { makesImages } from "@loft/domain/Model";
import type { ModelFacts } from "@loft/domain/Model";
import type { Protocol, Provider } from "@loft/domain/Provider";

import type { Known } from "./known.ts";
import { writesTranscripts } from "./named.ts";

/** `v1` or `v1beta` at the end of an address. */
const VERSION = /\/v\d+(?:alpha|beta)?$/;

/**
 * Where a protocol is spoken at an address that a person wrote, with or without a version. Vendors' libraries, and so
 * engines, take Anthropic's without one, and the others' with one.
 */
export const addressFor = (protocol: Protocol, baseUrl: string): string => {
  switch (protocol) {
    case "anthropic-messages":
      return baseUrl.replace(VERSION, "");
    case "openai-responses":
    case "openai-completions":
    case "openai-images":
    case "openai-transcriptions":
      return VERSION.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
    case "google":
      return baseUrl.endsWith("/v1") || !VERSION.test(baseUrl) ? `${baseUrl.replace(VERSION, "")}/v1beta` : baseUrl;
  }
};

const isGoogle = (baseUrl: string) => URL.parse(baseUrl)?.hostname === "generativelanguage.googleapis.com";

/**
 * How a model is spoken to where nobody knows it: Claude in Anthropic's protocol and OpenAI's own models in its newer
 * one, as gateways do. All else is spoken to in the older one of OpenAI, which nearly every server has.
 */
const guessProtocol = (baseUrl: string, id: string): Protocol => {
  if (/\/anthropic(?:\/v1)?$/.test(baseUrl)) {
    return "anthropic-messages";
  }
  if (isGoogle(baseUrl)) {
    return "google";
  }
  const name = id.toLowerCase().slice(id.lastIndexOf("/") + 1);
  if (name.startsWith("claude")) {
    return "anthropic-messages";
  }
  return /^(?:gpt-(?!oss)|chatgpt|codex|o\d)/.test(name) ? "openai-responses" : "openai-completions";
};

/** How a model of a provider is spoken to, unless a person says it of the model itself. */
export const protocolOf = (
  { baseUrl, protocol }: Pick<Provider, "baseUrl" | "protocol">,
  id: string,
  { spoken, facts, isOfService }: Pick<Known, "spoken" | "isOfService"> & { readonly facts: Pick<ModelFacts, "makes"> },
): Protocol => {
  // Only this way takes them, whatever is said of the provider and whoever made them.
  if (writesTranscripts(id)) {
    return "openai-transcriptions";
  }
  if (!makesImages(facts)) {
    return protocol ?? spoken?.protocol ?? guessProtocol(baseUrl, id);
  }
  // What is said of the provider is said of its models for agents. Gateways make images of any maker in OpenAI's way, and
  // a service that is known would be known for that.
  const isElsewise = isOfService || protocol === "google" || isGoogle(baseUrl);
  return spoken?.protocol ?? (isElsewise ? (protocol ?? guessProtocol(baseUrl, id)) : "openai-images");
};
