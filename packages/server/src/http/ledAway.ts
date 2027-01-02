import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Stopping } from "../site/Stopping.ts";

/**
 * Ends the WebSocket of a page once another server is to have it, and takes none then. The page connects again a second
 * later, and nobody is left for half an hour with the version of a server that only finishes an answer, or with one that
 * has lost the database.
 */
export const untilLedAway = <E, R>(answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function* () {
    const { leadsAway, ledAway } = yield* Stopping;
    return leadsAway()
      ? HttpServerResponse.empty({ status: 503 })
      : yield* Effect.raceFirst(answer, Effect.as(ledAway, HttpServerResponse.empty()));
  });
