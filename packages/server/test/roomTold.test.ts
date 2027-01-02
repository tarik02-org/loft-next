import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import type { News } from "@loft/domain/Change";
import type { Settings } from "@loft/domain/Settings";
import { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeStoredRows } from "../src/blobs/StorageStoreTest.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Changes } from "../src/changes/Changes.ts";
import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { MachineStore } from "../src/environments/MachineStore.ts";
import { machineStoreTest } from "../src/environments/MachineStoreTest.ts";
import type { MakingRoom } from "../src/environments/MakingRoom.ts";
import { Notifications } from "../src/notifications/Notifications.ts";
import { makeRoomTold } from "../src/notifications/RoomToldLive.ts";

const KVM = ProviderId.make("microsandbox:1");
const ROOM: MakingRoom = {
  _tag: "Archiving",
  provider: KVM,
  since: 0,
  until: null,
  archived: 0,
  bytes: 0,
  stuck: null,
  going: null,
  endedAt: 0,
  tried: { free: 0, taken: 0, archived: 0, bytes: 0 },
  failed: [],
  failures: 0,
  failure: null,
  toldAt: null,
};
const STUCK = { stuck: { why: "failed", detail: null, at: 0, again: null } } as const;

/** Two servers of Loft over the same rows, and what a person was told. */
const place = Effect.fnUntraced(function* (settings: Settings = {}) {
  const told: Array<string> = [];
  const provider: { away?: string } = {};
  const news = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const context = yield* Layer.build(
    Layer.mergeAll(
      WithoutDatabase,
      machineStoreTest(makeStoredRows()),
      Layer.mock(Catalog, { defaults: Effect.succeed({ settings: settings, presets: [], hasAgents: false }) }),
      Layer.mock(EnvironmentProviders, {
        // SAFETY: only what is said here is asked of it.
        all: Effect.sync(() => [{ id: KVM, name: "microsandbox on nimbus", ...provider } as EnvironmentProvider]),
      }),
      Layer.mock(Changes, { server: "here", topics: Stream.fromPubSub(news) }),
      Layer.mock(Notifications, {
        tell: ({ title, body, path }) => Effect.sync(() => void told.push(`${title}: ${body} ${path}`)),
      }),
    ),
  );
  const { told: holds } = yield* Effect.provideContext(Effect.andThen(makeRoomTold(), makeRoomTold()), context);
  const store = Context.get(context, MachineStore);
  return {
    told,
    holds,
    isAway: (isAway: boolean) =>
      Effect.sync(() => {
        delete provider.away;
        Object.assign(provider, isAway ? { away: "It hasn't called" } : {});
      }),
    becomes: (more: Partial<MakingRoom>) =>
      store
        .changeRoom(KVM, (now = ROOM): MakingRoom => {
          const { until, stuck, archived, toldAt } = { ...now, ...more };
          const room = { ...ROOM, archived, toldAt };
          if (until !== null) {
            return { ...room, _tag: "Idle", until };
          }
          return stuck === null ? room : { ...room, _tag: "Stuck", stuck, going: null };
        })
        .pipe(
          Effect.andThen(PubSub.publish(news, ["environmentProviders"])),
          // One after another: what is woken by one is through before the next.
          Effect.andThen(Effect.repeat(TestClock.adjust("20 seconds"), { times: 6 })),
        ),
  };
});

it.effect("tells a person once that Loft can make no more room, and not that it makes some", () =>
  Effect.gen(function* () {
    const { told, becomes } = yield* place();
    yield* becomes({ archived: 3 });
    expect(told).toEqual([]);
    yield* becomes(STUCK);
    expect(told).toEqual([
      "microsandbox on nimbus: Its disk is almost full, and Loft can't make more room /environments?row=microsandbox%3A1",
    ]);
    // It is tried again, and does not go again.
    yield* becomes({ stuck: null });
    yield* becomes({ stuck: { why: "vain", detail: null, at: 1, again: 1 } });
    expect(told).toHaveLength(1);
    // Another time.
    yield* becomes({ ...STUCK, toldAt: null });
    expect(told).toHaveLength(2);
  }).pipe(Effect.scoped),
);

it.effect("waits for a while where nothing is asleep, as one goes to sleep by itself soon", () =>
  Effect.gen(function* () {
    const { told, becomes } = yield* place();
    yield* TestClock.adjust("1 hour");
    const at = Duration.toMillis("1 hour");
    yield* becomes({ stuck: { why: "nothing", detail: null, at, again: null } });
    yield* TestClock.adjust("25 minutes");
    expect(told).toEqual([]);
    yield* TestClock.adjust("5 minutes");
    yield* becomes({});
    expect(told).toHaveLength(1);
  }).pipe(Effect.scoped),
);

it.effect("says nothing of a server that is away, and holds what it said until there is room", () =>
  Effect.gen(function* () {
    const { told, becomes, isAway, holds } = yield* place();
    yield* isAway(true);
    yield* becomes(STUCK);
    expect(told).toEqual([]);
    yield* isAway(false);
    yield* becomes({});
    expect(told).toHaveLength(1);
    // As browsers and the desktop app are told: what is not in this list is over for them.
    expect(yield* holds).toMatchObject([{ tag: "room:microsandbox:1", kind: "asks", threadId: null }]);
    // While it is tried again, that is no news.
    yield* becomes({ stuck: null });
    expect(yield* holds).toHaveLength(1);
    yield* becomes({ until: 5 });
    expect(yield* holds).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("says how many sandboxes would lose work, where only such are left", () =>
  Effect.gen(function* () {
    const { told, becomes } = yield* place();
    yield* TestClock.adjust("1 hour");
    const stuck = { why: "nothing", detail: null, at: 0, again: null } as const;
    yield* becomes({ stuck: { ...stuck, unsaved: 12 } });
    expect(told).toEqual([expect.stringContaining("full. 12 sandboxes there would lose work if Loft archived them")]);
  }).pipe(Effect.scoped),
);

it.effect("goes by what the person wants to be told, and with which names", () =>
  Effect.gen(function* () {
    const [quiet, nameless] = [
      yield* place({ notifications: { asks: false } }),
      yield* place({ notifications: { names: false } }),
    ];
    yield* quiet.becomes(STUCK);
    yield* nameless.becomes(STUCK);
    expect(quiet.told).toEqual([]);
    expect(nameless.told).toEqual([expect.stringMatching(/^Loft: Loft needs you/)]);
  }).pipe(Effect.scoped),
);
