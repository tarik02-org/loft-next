import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { clustered } from "../cluster/config.ts";
import { Site } from "../site/Site.ts";
import { Stopping } from "../site/Stopping.ts";

/**
 * Whether this server reaches the database, where several share one. While only this one does not, pages that stay here
 * hear nothing of what the others write: they are led to another server, and back in once it reaches it again.
 */
export class DatabaseReach extends Context.Service<
  DatabaseReach,
  {
    /** Whether it did not when it was last looked. A server that is alone does not look. */
    readonly isMissed: () => boolean;
  }
>()("@loft/server/http/DatabaseReach") {}

/** So long the database may take to answer, which is shorter than what asks waits. */
export const DATABASE_PATIENCE = Duration.seconds(3);
const LOOK = Duration.seconds(2);
const LOOK_AGAIN = Duration.seconds(1);
/** A database that starts again, or a network that changes, is back before anybody has to go. */
const MISSED_FOR = Duration.seconds(5);

/** So many answers in a row say that a proxy has noticed, also if it asks its servers in turn. */
const ANSWERS = 5;
const BETWEEN = Duration.millis(300);
const ANSWER = Duration.seconds(2);
const isReady = HttpClientResponse.schemaBodyJson(Schema.Struct({ status: Schema.Literal("ready") }));

export const makeDatabaseReach = Effect.fn("makeDatabaseReach")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const stopping = yield* Stopping;
  const { home } = yield* Site;
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  let missedSince: number | undefined;
  let hasLed = false;

  /**
   * Whether people who open Loft come to a server that is ready. This one says by then that it is not, so it is another
   * one. Without one, as with a single server or while the database is away for all, pages have nowhere to go and stay.
   */
  const isServedElsewhere = Effect.fn("DatabaseReach.isServedElsewhere")(function* () {
    const ask = http.get(`${home}/api/health`).pipe(Effect.flatMap(isReady), Effect.timeout(ANSWER), Effect.isSuccess);
    for (const nth of Arr.range(1, ANSWERS)) {
      yield* nth === 1 ? Effect.void : Effect.sleep(BETWEEN);
      if (!(yield* ask)) {
        return false;
      }
    }
    return true;
  });

  const look = Effect.fn("DatabaseReach.look")(function* () {
    const now = yield* Clock.currentTimeMillis;
    const isReached = yield* Effect.isSuccess(Effect.timeout(sql`SELECT 1`, DATABASE_PATIENCE));
    missedSince = isReached ? undefined : (missedSince ?? now);
    // One that stops leads them away by itself.
    if (stopping.isStopping()) {
      return LOOK;
    }

    if (missedSince === undefined) {
      if (hasLed) {
        hasLed = false;
        yield* stopping.lead(false);
        yield* Effect.logInfo("This server reaches the database again, and takes pages");
      }
      return LOOK;
    }

    const isLong = now - missedSince >= Duration.toMillis(MISSED_FOR);
    if (!hasLed && isLong && (yield* isServedElsewhere())) {
      hasLed = true;
      yield* Effect.logWarning("This server does not reach the database, and its pages go to another one");
      yield* stopping.lead(true);
    }
    return LOOK_AGAIN;
  });

  yield* look().pipe(Effect.flatMap(Effect.sleep), Effect.forever, Effect.forkScoped);
  const isMissed = () => missedSince !== undefined;
  return DatabaseReach.of({ isMissed });
});

/** Each request over a connection of its own: a proxy that passes connections on would have all come to one server. */
const Apart = NodeHttpClient.layerNodeHttpOptions({ keepAlive: false });

export const DatabaseReachLive = Layer.unwrap(
  Effect.map(clustered, (isClustered) =>
    isClustered
      ? Layer.provide(Layer.effect(DatabaseReach, makeDatabaseReach()), Apart)
      : Layer.succeed(DatabaseReach, { isMissed: () => false }),
  ),
);
