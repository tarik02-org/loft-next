import type { AgentProtocol, Protocol } from "@loft/domain/Provider";
import { openedHeaders } from "@loft/plugin/server/Models";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { maskText } from "../secrets/mask.ts";
import { askOnce } from "../site/askOnce.ts";
import type { NotAnswered } from "../site/askOnce.ts";
import { isOfUse } from "./named.ts";
import { addressFor } from "./speaking.ts";

/** Whom to ask, and how to sign in there. */
export interface Asked {
  readonly baseUrl: string;
  readonly key: Redacted.Redacted | null;
  readonly headers: Readonly<Record<string, Redacted.Redacted>>;
}

/** What is wrong with a provider, in words for a person. */
export class ProviderProblem extends Schema.TaggedError<ProviderProblem>()("ProviderProblem", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const Id = Schema.Struct({ id: Schema.String });
const GoogleModel = Schema.Struct({
  name: Schema.String,
  supportedGenerationMethods: Schema.optionalKey(Schema.Array(Schema.String)),
});
const decodeList = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ data: Schema.Array(Id) }),
      Schema.Struct({ models: Schema.Array(GoogleModel) }),
      // Together answers so.
      Schema.Array(Id),
    ]),
  ),
);
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ error: Schema.Union([Schema.String, Schema.Struct({ message: Schema.String })]) }),
  ),
);

const signedIn = (request: HttpClientRequest.HttpClientRequest, protocol: Protocol | null, asked: Asked) => {
  const { key } = asked;
  const keyed = (() => {
    if (key === null) {
      return request;
    }
    switch (protocol) {
      case "anthropic-messages":
        return HttpClientRequest.setHeader(request, "x-api-key", Redacted.value(key));
      case "google":
        return HttpClientRequest.setHeader(request, "x-goog-api-key", Redacted.value(key));
      case "openai-responses":
      case "openai-completions":
      case "openai-images":
      case "openai-transcriptions":
      case null:
        return HttpClientRequest.bearerToken(request, key);
    }
  })();
  return HttpClientRequest.setHeaders(
    protocol === "anthropic-messages" ? HttpClientRequest.setHeader(keyed, "anthropic-version", "2023-06-01") : keyed,
    openedHeaders(asked),
  );
};

const CAUSES: ReadonlyArray<readonly [RegExp, string]> = [
  [/ENOTFOUND|EAI_AGAIN/, "this host doesn't exist"],
  [/ECONNREFUSED/, "nothing is listening at that address"],
  [/CERT|certificate|SELF_SIGNED/i, "Loft's server doesn't trust its certificate"],
  [/ECONNRESET|EPIPE|other side closed/, "it closed the connection"],
];

const whyUnreachable = (error: unknown): string => {
  for (const cause of ErrorText.causesOf(error)) {
    const text = `${"code" in cause ? String(cause.code) : ""} ${cause.message}`;
    const known = CAUSES.find(([pattern]) => pattern.test(text));
    if (known !== undefined) {
      return known[1];
    }
  }
  return "it can't be reached";
};

/** What a service says itself, without the secrets that it may repeat. */
const saidBy = (text: string, { key, headers }: Asked): string => {
  const { error } = Option.getOrElse(decodeRefusal(text), () => ({ error: "" }));
  const said = typeof error === "string" ? error : error.message;
  const secrets = [...(key === null ? [] : [key]), ...Object.values(headers)].map(Redacted.value);
  const masked = maskText(secrets, Excerpt.line(said));
  return masked === "" ? "" : `: “${Excerpt.start(masked, 240)}”`;
};

const statusProblem = (response: HttpClientResponse.HttpClientResponse, said: string): string => {
  const refusedKey = () => `it refused the key${said}`;

  return HttpClientResponse.matchStatus(response, {
    "3xx": () => "it redirects to another address. Enter that address here, because Loft doesn't send the key along",
    401: refusedKey,
    402: () => `the account has no money left${said}`,
    403: refusedKey,
    404: () => `there is nothing at that address (404)${said}`,
    429: () => `it accepts no more requests for now, or its limit is used up${said}`,
    "5xx": ({ status }) => `it has a problem right now (${status})${said}`,
    orElse: ({ status }) => `it answered ${status}${said}`,
  });
};

const PATIENCE = Duration.seconds(20);

const problemOf = ({ why, cause }: NotAnswered): string => {
  switch (why) {
    case "time":
      return `it didn't respond within ${Duration.toSeconds(PATIENCE)} seconds`;
    case "size":
      return "its answer never ended. Is the address right?";
    case "network":
      return whyUnreachable(cause);
  }
};

const ask = (request: HttpClientRequest.HttpClientRequest, protocol: Protocol | null, asked: Asked) =>
  Effect.catchTag(
    askOnce(signedIn(request, protocol, asked), PATIENCE),
    "NotAnswered",
    (error) => new ProviderProblem({ detail: problemOf(error) }),
  );

const modelsIn = Effect.fnUntraced(function* (text: string) {
  const list = Option.getOrUndefined(decodeList(text));
  if (list === undefined) {
    return yield* new ProviderProblem({ detail: "its answer isn't a list of models. Is the address right?" });
  }

  const ids =
    "models" in list
      ? list.models
          .filter(({ supportedGenerationMethods: can }) => can === undefined || can.includes("generateContent"))
          .map(({ name }) => name.replace(/^models\//, ""))
      : ("data" in list ? list.data : list).map(({ id }) => id);

  return [...new Set(ids)].filter(isOfUse);
});

const noList = () => Effect.undefined;

/** The models that a service lists; `undefined` if it has no list. */
export const listModels = Effect.fn("providers.listModels")(function* (asked: Asked, protocol: Protocol | null) {
  const address = addressFor(protocol === "google" ? "google" : "openai-completions", asked.baseUrl);
  const paged = { "anthropic-messages": "?limit=1000", google: "?pageSize=1000" };
  const query = protocol === "anthropic-messages" || protocol === "google" ? paged[protocol] : "";
  const { response, text } = yield* ask(HttpClientRequest.get(`${address}/models${query}`), protocol, asked);

  return yield* HttpClientResponse.matchStatus(response, {
    200: () => modelsIn(text),
    404: noList,
    405: noList,
    501: noList,
    orElse: (refused) => Effect.fail(new ProviderProblem({ detail: statusProblem(refused, saidBy(text, asked)) })),
  });
});

const QUESTION = "Say hi.";
const LENGTH = 16;
const requestTo = (protocol: AgentProtocol, address: string, model: string) => {
  switch (protocol) {
    case "anthropic-messages":
      return HttpClientRequest.post(`${address}/v1/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model,
          max_tokens: LENGTH,
          messages: [{ role: "user", content: QUESTION }],
        }),
      );
    case "openai-responses":
      return HttpClientRequest.post(`${address}/responses`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ model, input: QUESTION, max_output_tokens: LENGTH, store: false }),
      );
    case "openai-completions":
      return HttpClientRequest.post(`${address}/chat/completions`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model,
          max_tokens: LENGTH,
          messages: [{ role: "user", content: QUESTION }],
        }),
      );
    case "google":
      return HttpClientRequest.post(
        UrlPath.make`${UrlPath.raw(address)}/models/${UrlPath.segments(model)}:generateContent`,
      ).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          contents: [{ role: "user", parts: [{ text: QUESTION }] }],
          generationConfig: { maxOutputTokens: LENGTH },
        }),
      );
  }
};

/** Has a model say a word. Answers with what is wrong, if anything is. */
export const probeModel = (
  asked: Asked,
  { id, protocol, baseUrl }: { readonly id: string; readonly protocol: AgentProtocol; readonly baseUrl: string },
) =>
  Effect.suspend(() =>
    // Google's has it in the address, and a person or the provider itself may have written it.
    protocol === "google" && !UrlPath.canHold(id)
      ? new ProviderProblem({ detail: "this can't be the name of a model" })
      : ask(requestTo(protocol, baseUrl, id), protocol, asked),
  ).pipe(
    Effect.map(({ response, text }) => {
      const unknown = () => `it doesn't have this model or doesn't support this protocol${saidBy(text, asked)}`;

      return HttpClientResponse.matchStatus(response, {
        200: () => null,
        404: unknown,
        405: unknown,
        orElse: (refused) => statusProblem(refused, saidBy(text, asked)),
      });
    }),
    Effect.catchTag("ProviderProblem", ({ detail }) => Effect.succeed(detail)),
    Effect.withSpan("providers.probeModel"),
  );
