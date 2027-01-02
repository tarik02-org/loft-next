import { ProjectId } from "@loft/domain/Project";
import { SubscriptionId } from "@loft/domain/Subscription";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SpokenStoreTest } from "../src/history/SpokenStoreTest.ts";
import { ThreadInboxTest } from "../src/history/ThreadInboxTest.ts";
import { scriptName, ThreadRows, ThreadRowsTest } from "../src/history/ThreadRowsTest.ts";
import { ThreadStoreTest } from "../src/history/ThreadStoreTest.ts";
import { HappeningStoreTest } from "../src/threads/HappeningStoreTest.ts";
import { ThreadGround, threadStoresContract } from "./support/contracts/threadStores.ts";

const Ground = Layer.effect(
  ThreadGround,
  Effect.map(ThreadRows, ({ next, notes, scripts }) => ({
    project: Effect.sync(() => ProjectId.make(`project-${next()}`)),
    subscription: (_id, note) =>
      Effect.sync(() => {
        const id = SubscriptionId.make(`subscription-${next()}`);
        notes.set(id, note);
        return id;
      }),
    runs: (id, script) => Effect.sync(() => void scripts.add(scriptName(id, script))),
  })),
);

threadStoresContract(
  Layer.provide(
    Layer.mergeAll(ThreadStoreTest, ThreadInboxTest, SpokenStoreTest, HappeningStoreTest, Ground),
    ThreadRowsTest,
  ),
);
