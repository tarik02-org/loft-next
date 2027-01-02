import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { Site } from "../site/Site.ts";
import { makeSite } from "../site/SiteLive.ts";
import { Stopping, StoppingLive } from "../site/Stopping.ts";
import { makeDatabaseReach } from "./DatabaseReach.ts";

/** What answers at the address of Loft: a proxy, by the servers that it knows to be ready. */
type Proxy = "another" | "nobody" | "in turn";

const begun = Effect.gen(function* () {
  const now: { isReached: boolean; proxy: Proxy } = { isReached: true, proxy: "another" };
  const asked: Array<string> = [];
  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      asked.push(url.href);
      const isReady = now.proxy === "another" || (now.proxy === "in turn" && asked.length % 3 !== 0);
      const status = isReady ? "ready" : "unavailable";
      return HttpClientResponse.fromWeb(request, Response.json({ status }, { status: isReady ? 200 : 503 }));
    }),
  );
  // SAFETY: nothing else of the client is used here.
  const sql = (() =>
    Effect.suspend(() => (now.isReached ? Effect.succeed([]) : Effect.fail("away")))) as unknown as SqlClient.SqlClient;
  const reach = yield* makeDatabaseReach().pipe(
    Effect.provide([
      Layer.succeed(HttpClient.HttpClient, http),
      Layer.succeed(SqlClient.SqlClient, sql),
      Layer.succeed(Site, makeSite({ origin: "https://loft.example.com", port: 0 })),
    ]),
  );
  const { leadsAway } = yield* Stopping;
  return { now, asked, reach, leadsAway };
});

it.effect("leads pages away once others are ready, and back in once it reaches the database", () =>
  Effect.gen(function* () {
    const { asked, leadsAway, now, reach } = yield* begun;
    yield* TestClock.adjust("1 minute");
    expect([reach.isMissed(), asked.length]).toEqual([false, 0]);

    now.isReached = false;
    yield* TestClock.adjust("2 seconds");
    // A proxy has to hear first that this one is not ready.
    expect([reach.isMissed(), leadsAway()]).toEqual([true, false]);
    yield* TestClock.adjust("10 seconds");
    expect(leadsAway()).toBe(true);
    expect(asked).toEqual(Array.from({ length: 5 }, () => "https://loft.example.com/api/health"));

    now.isReached = true;
    yield* TestClock.adjust("1 second");
    expect([reach.isMissed(), leadsAway()]).toEqual([false, false]);
  }).pipe(Effect.provide(StoppingLive)),
);

it.effect.each(["nobody", "in turn"] as const)("keeps its pages where a proxy has them come to %s", (proxy) =>
  Effect.gen(function* () {
    const { leadsAway, now } = yield* begun;
    Object.assign(now, { isReached: false, proxy });
    yield* TestClock.adjust("2 minutes");
    expect(leadsAway()).toBe(false);
    now.proxy = "another";
    yield* TestClock.adjust("5 seconds");
    expect(leadsAway()).toBe(true);
  }).pipe(Effect.provide(StoppingLive)),
);

it.effect("keeps them over a short loss, and leaves it to a server that stops", () =>
  Effect.gen(function* () {
    const { leadsAway, now } = yield* begun;
    now.isReached = false;
    yield* TestClock.adjust("4 seconds");
    now.isReached = true;
    yield* TestClock.adjust("1 minute");
    now.isReached = false;
    yield* (yield* Stopping).begin;
    yield* TestClock.adjust("1 minute");
    expect(leadsAway()).toBe(false);
  }).pipe(Effect.provide(StoppingLive)),
);
