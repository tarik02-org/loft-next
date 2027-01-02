import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SpokenStore } from "./SpokenStore.ts";
import type { SpokenMessage } from "./SpokenStore.ts";

/** `SpokenStore` in memory. */
export const SpokenStoreTest = Layer.sync(SpokenStore, () => {
  const spoken = new Map<string, SpokenMessage>();
  const all = Effect.sync(() => [...spoken.values()]);

  const has = (id: ThreadId, key: string) =>
    Effect.map(all, (found) => found.some((one) => one.threadId === id && one.key === key));

  return SpokenStore.of({
    all,
    of: (id) => Effect.map(all, (found) => found.filter(({ threadId }) => threadId === id)),
    threads: Effect.map(all, (found) => [
      ...new Set(found.flatMap(({ threadId, state }) => (state._tag === "Failed" ? [] : [threadId]))),
    ]),
    has,
    add: Effect.fnUntraced(function* (threadId, message, key, ceiling, model) {
      const at = yield* Clock.currentTimeMillis;
      if (key !== null && (yield* has(threadId, key))) {
        return;
      }
      const id = crypto.randomUUID();
      const state = { _tag: "Writing" as const, ...(model === undefined ? {} : { model }) };
      spoken.set(id, { id, threadId, key, message, ceiling, state, at });
    }),
    set: (id, state) =>
      Effect.sync(() => {
        const found = spoken.get(id);
        if (found !== undefined) {
          spoken.set(id, { ...found, state });
        }
      }),
    remove: (id) => Effect.sync(() => void spoken.delete(id)),
  });
});
