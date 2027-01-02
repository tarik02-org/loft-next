import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

import { NoMicrophone } from "#/connection/place.ts";
import type { Device, Place } from "#/connection/place.ts";

/** Where the server is in tests, which leads nowhere. */
export const ADDRESS = "https://loft.test";

/** A device that has nothing yet. */
export const makeDevice = (): Device => {
  const kept = new Map<string, string>();
  return {
    keys: () => [...kept.keys()],
    get: (key) => kept.get(key) ?? null,
    set: (key, value) => {
      kept.set(key, value);
    },
    remove: (key) => {
      kept.delete(key);
    },
  };
};

/** A place that is always there, with a network. */
export const placeOf = (more: Partial<Place> = {}): Place => ({
  address: ADDRESS,
  followNetwork: (tell) => {
    tell(true);
    return () => undefined;
  },
  followSight: (tell) => {
    tell(true);
    return () => undefined;
  },
  onLeaving: () => () => undefined,
  onUnread: () => undefined,
  signInAt: () => Effect.void,
  signsInBeside: false,
  sendFile: () => Effect.never,
  resumable: () => Effect.succeed({ send: () => Effect.never, forget: Effect.void }),
  onceDrawn: () => undefined,
  onNextFrame: () => () => undefined,
  device: makeDevice(),
  kept: KeyValueStore.layerMemory,
  previewOf: () => undefined,
  voice: {
    listen: Effect.fail(new NoMicrophone({ message: "There is none" })),
    fileOf: (parts, { name }) => ({ name, size: parts.reduce((sum, { length }) => sum + length, 0) }),
    alone: () => Effect.succeed(true),
    recordings: KeyValueStore.layerMemory,
  },
  passkeys: {
    ask: () => Effect.die("There is none"),
    make: () => Effect.die("There is none"),
  },
  onSignedOut: Effect.void,
  ...more,
});

/** A storage that answers some turns of the page later, as that of a browser does, or not at all while it is silent. */
export const slowStorage = (isSilent: () => boolean): Place["kept"] =>
  Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.map(KeyValueStore.KeyValueStore, (store) => ({
      ...store,
      get: (key: string) =>
        Effect.suspend(() =>
          isSilent() ? Effect.never : store.get(key).pipe(Effect.delay("1 millis"), Effect.delay("1 millis")),
        ),
    })),
  ).pipe(Layer.provide(KeyValueStore.layerMemory));

/** A storage of which a test sees what is in it, and which says nothing of that for as long as `answers` is closed. */
export const seenStorage = () => {
  const store = Effect.runSync(
    Effect.scoped(
      Effect.map(Layer.build(KeyValueStore.layerMemory), (made) => Context.get(made, KeyValueStore.KeyValueStore)),
    ),
  );
  const answers = Latch.makeUnsafe(true);
  const kept: Place["kept"] = Layer.succeed(KeyValueStore.KeyValueStore, {
    ...store,
    get: (key: string) => Effect.andThen(answers.await, store.get(key)),
  });
  return { kept, answers, keys: store.keys };
};
