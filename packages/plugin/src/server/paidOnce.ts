import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { NotMade } from "./Generators.ts";
import { openedHeaders } from "./Models.ts";
import type { ModelProvider } from "./Models.ts";

const LONGEST_REFUSAL = 500;
const readRefusal = Schema.decodeUnknownOption(
  Schema.Struct({ error: Schema.Union([Schema.String, Schema.Struct({ message: Schema.String })]) }),
);

/** Signs a request in as services do that speak as OpenAI does. */
export const signedIn =
  (provider: Pick<ModelProvider, "key" | "headers">) => (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(
      provider.key === null ? identity : HttpClientRequest.bearerToken(provider.key),
      HttpClientRequest.setHeaders(openedHeaders(provider)),
    );

const refusal = Effect.fnUntraced(function* (provider: string, response: HttpClientResponse.HttpClientResponse) {
  const said = Option.getOrUndefined(readRefusal(yield* Effect.orElseSucceed(response.json, () => undefined)))?.error;
  const words = typeof said === "string" ? said : said?.message;
  const why = words === undefined ? "" : `: ${Excerpt.start(Excerpt.line(words), LONGEST_REFUSAL)}`;
  return yield* new NotMade({ detail: `${provider} refused it with status ${response.status}${why}` });
});

/**
 * Sends a request that is paid for, and answers with the JSON that came. Nothing is asked again: a request that broke
 * may have been served all the same.
 */
export const makePaidOnce = Effect.fn("makePaidOnce")(function* () {
  const http = yield* HttpClient.HttpClient;

  return Effect.fnUntraced(function* (provider: string, request: HttpClientRequest.HttpClientRequest, what: string) {
    const lost = () =>
      new NotMade({
        detail: `The connection to ${provider} broke before the ${what} came. It may count it all the same`,
      });
    const response = yield* http.execute(request).pipe(
      // It could take the key somewhere else.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.catchTag("HttpClientError", lost),
    );
    return yield* HttpClientResponse.matchStatus(response, {
      200: ({ json }) => Effect.catchTag(json, "HttpClientError", lost),
      orElse: (refused) => refusal(provider, refused),
    });
  });
});
