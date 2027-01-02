import { Live, ThreadId } from "@loft/domain/Thread";
import { runnerFailures } from "@loft/plugin/server/Programs";
import * as Cause from "effect/Cause";
import * as Entity from "effect/cluster/Entity";
import * as Sharding from "effect/cluster/Sharding";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Rpc from "effect/rpc/Rpc";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { sayRemote } from "./neighborGone.ts";

const Thread = Entity.make("LoftThread", [Rpc.make("wake")]);
const Output = Entity.make("LoftOutput", [
  Rpc.make("publish", { payload: Live }),
  Rpc.make("follow", { stream: true, success: Live }),
]);

// Only a hint. The inbox was committed before this message, and the lease still decides who can write.
export const routeWake = Effect.fn("routeWake")(function* (local: (id: ThreadId) => Effect.Effect<void>) {
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isNone(cluster)) {
    return local;
  }

  const sharding = cluster.value;
  const scope = yield* Effect.scope;
  yield* sharding.registerEntity(
    Thread,
    Effect.succeed(
      Thread.of({
        wake: ({ address }) => local(ThreadId.make(address.entityId)),
      }),
    ),
    { disableFatalDefects: true },
  );
  const client = yield* sharding.makeClient(Thread);
  return (id: ThreadId) =>
    client(id)
      .wake()
      .pipe(
        Effect.timeout("10 seconds"),
        Effect.catchTag([...runnerFailures, "TimeoutError"], (error) =>
          Effect.andThen(sayRemote("Using the database lease to wake a thread", error, { id }), local(id)),
        ),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
});

// An open session may retain its lease across a shard move. Both publisher and subscribers follow the shard.
export const threadOutput = Effect.gen(function* () {
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isNone(cluster)) {
    return undefined;
  }

  const sharding = cluster.value;
  yield* sharding.registerEntity(
    Output,
    Effect.gen(function* () {
      const latest = yield* PubSub.sliding<Live>({ capacity: 1, replay: 1 });

      return Output.of({
        publish: ({ payload }) => Effect.asVoid(PubSub.publish(latest, payload)),
        follow: () => Stream.fromPubSub(latest),
      });
    }),
    { concurrency: "unbounded", disableFatalDefects: true },
  );
  const client = yield* sharding.makeClient(Output);
  return {
    publish: (id: ThreadId, live: Live) =>
      client(id)
        .publish(live)
        .pipe(
          Effect.timeout("2 seconds"),
          Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.logDebug("Live output moved", { id })),
          Effect.catchTag([...runnerFailures, "TimeoutError"], (error) =>
            sayRemote("Could not relay live output", error, { id }),
          ),
        ),
    follow: (id: ThreadId) =>
      client(id)
        .follow()
        .pipe(
          Stream.catchTag(runnerFailures, (error) =>
            Stream.fromEffectDrain(sayRemote("Lost live output from another server", error, { id })),
          ),
          // A shard move interrupts the old stream without an RPC error.
          Stream.catchCauseIf(Cause.hasInterruptsOnly, () => Stream.empty),
          Stream.repeat(Schedule.spaced("1 second")),
        ),
  };
});
