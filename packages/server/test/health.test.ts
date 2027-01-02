// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { healthRoute } from "../src/http/healthRoute.ts";
import { DatabaseReach } from "../src/http/DatabaseReach.ts";
import { Stopping, StoppingLive } from "../src/site/Stopping.ts";
import { makeMachine } from "./support/loft/apiServer.ts";
import { loseDatabase } from "./support/loft/losable.ts";

it.live("is ready while the database answers, and tells nothing else", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start({ LOFT_ORIGIN: "https://loft.example.com", LOFT_VERSION: "1.2.3" });
    const health = Effect.fnUntraced(function* () {
      // Whoever looks after containers asks by an address, which is not the one people open.
      const { status, text } = yield* server.request("GET /api/health", { headers: { host: "10.0.0.7:4400" } });
      return { status, text };
    });
    expect(yield* health()).toEqual({ status: 200, text: '{"status":"ready"}' });
    loseDatabase(true);
    expect(yield* health()).toEqual({ status: 503, text: '{"status":"unavailable"}' });
    loseDatabase(false);
    expect(yield* health()).toEqual({ status: 200, text: '{"status":"ready"}' });
    yield* server.stop;
    yield* machine.dispose;
  }),
);

it.live("says that it stops only where nobody goes on at its address", () =>
  Effect.gen(function* () {
    const stopping = yield* Stopping;
    const { handler } = HttpRouter.toWebHandler(healthRoute);
    const services = yield* Effect.context<DatabaseReach | SqlClient.SqlClient | Stopping>();
    const health = Effect.promise(() =>
      handler(new Request("http://loft.test/api/health"), services).then((response) => response.text()),
    );
    yield* stopping.giveOver;
    expect(yield* health).toBe('{"status":"ready"}');
    // Both are told to stop then.
    yield* stopping.begin;
    expect(yield* health).toBe('{"status":"stopping"}');
  }).pipe(Effect.provide([StoppingLive, DatabaseTest, Layer.succeed(DatabaseReach, { isMissed: () => false })])),
);
