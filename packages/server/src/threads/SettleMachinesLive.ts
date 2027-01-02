import type { Change } from "@loft/domain/Change";
import type { ProjectId } from "@loft/domain/Project";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { Machines } from "../machines/Machines.ts";
import { OldThreadStoreLive } from "./OldThreadStoreLive.ts";
import { settledNow } from "./settledNow.ts";

const AGAIN = Duration.toMillis("1 minute");
/** After news: it looks at all threads, and while some work there is news all the time. */
const SETTLE = Duration.seconds(5);

const RELEVANT = new Set<Change>([
  "threads",
  "projects",
  "machines",
  "settings",
  "zones",
  "folders",
  "requests",
  "waits",
  "subscriptions",
  "terminals",
  "visits",
  "environmentProviders",
]);

const settleMachines = Effect.gen(function* () {
  const changes = yield* Changes;
  const machines = yield* Machines;
  const records = yield* MachineRecords;
  const news = yield* Queue.sliding<void>(1);
  const rested = new Map<ProjectId, number>();
  const round = Effect.gen(function* () {
    const hot = (yield* records.alive).filter(isAwake);
    if (hot.length === 0) {
      return AGAIN;
    }
    const { check, byOutcome, next } = yield* settledNow;
    // Waking a sandbox invalidates its checkouts, not the fact that it slept for this outcome already.
    const newly = [...byOutcome].filter(([id, at]) => rested.get(id) !== at);
    if (newly.length > 0) {
      yield* machines.restOnSettle(
        newly.map(([id]) => id),
        byOutcome,
      );
      for (const [id, at] of newly) {
        rested.set(id, at);
      }
    }
    yield* Effect.forEach(
      hot.filter((one) => one.checkouts === null && check.has(one.name)),
      ({ id }) => machines.checkOnSettle(id),
      { concurrency: 4, discard: true },
    );
    return Math.min(AGAIN, Math.max(0, next - (yield* Clock.currentTimeMillis)));
  });
  yield* changes.topics.pipe(
    Stream.filter((batch) => batch.some((one) => typeof one !== "string" || one.includes("/") || RELEVANT.has(one))),
    Stream.runForEach(() => Queue.offer(news, undefined)),
    Effect.forkScoped,
  );
  yield* keepLooking({
    round,
    news: Effect.andThen(Queue.take(news), Effect.sleep(SETTLE)),
    broken: "Sandboxes were not checked on settle",
    afterBroken: AGAIN,
  }).pipe(Effect.forkScoped);
});

export const SettleMachinesLive = Layer.effectDiscard(settleMachines).pipe(Layer.provide(OldThreadStoreLive));
