import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { SessionId } from "@loft/domain/Auth";
import type { News } from "@loft/domain/Change";
import { layerOfThread, layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { waitUntil } from "@loft/domain/testing/waiting";
import { threadOf } from "@loft/domain/testing/threads";
import type { Item, Thread, ThreadId } from "@loft/domain/Thread";
import type { PluginId } from "@loft/domain/Plugin";
import type { NotificationChannel } from "@loft/plugin/server/NotificationChannels";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { Requests } from "../../../src/access/Requests.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { History } from "../../../src/history/History.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { turnOnChannel } from "../../../src/notifications/channels.ts";
import { Notifications } from "../../../src/notifications/Notifications.ts";
import { makeNotifications } from "../../../src/notifications/NotificationsLive.ts";
import { NotificationStore } from "../../../src/notifications/NotificationStore.ts";
import { noteIn, notificationStoreTest } from "../../../src/notifications/NotificationStoreTest.ts";
import type { NotificationTables } from "../../../src/notifications/NotificationStoreTest.ts";
import type { Standing } from "../../../src/notifications/telling.ts";
import { PluginRegistry, makePluginRegistry } from "../../../src/registry/PluginRegistry.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Secrets } from "../../../src/secrets/Secrets.ts";
import { Site } from "../../../src/site/Site.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { Waiting } from "../../../src/threads/Waiting.ts";
import { startPushService } from "../fakes/pushService.ts";
import { SecretsHere } from "./credentialsHere.ts";

type Known = Omit<Standing, "now" | "parent" | "settings"> & {
  readonly isBroken?: boolean;
  readonly projectSettings?: Settings;
};

const saidAt = (position: number): Item => ({ position, createdAt: 0, content: { _tag: "User", text: "Go on" } });
/** One that a person wrote to, with the message at this position. */
const doneAt = (position: number) => {
  const begun = saidAt(position);
  return { lastTurn: "done", begun, heard: [begun] } as const;
};

/**
 * Notifications without a server: the service as it is, over a store in memory and threads of which the test says what is
 * true, up to what stands in for a push service. A server may end, and others go on over the same store.
 */
export const makeNotificationsHere = Effect.gen(function* () {
  const service = yield* startPushService;
  const known = new Map<ThreadId, Known>();
  const sessions = new Map<SessionId, number>();
  const threads = new Map<ThreadId, object>();
  const tables: NotificationTables = { threads, sessions, notices: new Map(), sends: new Map() };
  const store = Context.get(yield* Layer.build(notificationStoreTest(tables)), NotificationStore);
  const topics = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const registry = yield* makePluginRegistry();
  const { channels } = registry;
  let settings: Settings = {};
  const reads = { lists: 0, settings: 0 };

  const of = <A>(id: ThreadId, what: (known: Known) => A) =>
    Effect.orDie(Effect.map(Effect.fromNullishOr(known.get(id)), what));
  const Around = Layer.mergeAll(
    Layer.succeed(NotificationStore, store),
    Layer.mock(ThreadStore, {
      some: (ids) =>
        Effect.sync(() => {
          reads.lists++;
          return ids.flatMap((id) => known.get(id)?.thread ?? []);
        }),
      get: (id) =>
        Effect.suspend(() =>
          known.get(id)?.isBroken === true
            ? Effect.die(new Error("It cannot be read"))
            : Effect.succeed(known.get(id)?.thread),
        ),
      meta: (id) =>
        Effect.suspend(() =>
          known.get(id)?.isBroken === true
            ? Effect.die(new Error("It cannot be read"))
            : Effect.succeed(known.get(id)?.thread),
        ),
    }),
    Layer.mock(History, {
      itemsBefore: (id, _position, { kinds }) =>
        of(id, ({ begun, answer }) => (kinds.includes("User") ? begun : answer)).pipe(
          Effect.map((item) => (item === undefined ? [] : [item])),
        ),
      lastTurn: (id) => of(id, ({ lastTurn }) => lastTurn),
      heardInLastTurn: (id) => of(id, ({ heard }) => heard),
      isForPerson: (id) => of(id, ({ isForPerson }) => isForPerson),
    }),
    Layer.mock(Catalog, { defaults: Effect.sync(() => ({ settings, presets: [], hasAgents: false })) }),
    Layer.mock(Projects, {
      settingsOf: (thread) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          reads.settings++;
          return resolve([
            ...layersOf(settings, undefined, [
              { id: thread.projectId, name: thread.title, settings: known.get(thread.id)?.projectSettings ?? {} },
            ]),
            ...layerOfThread(thread, now),
          ]);
        }),
    }),
    Layer.mock(Requests, { ofThread: (id) => of(id, ({ requests }) => requests) }),
    Layer.mock(Waiting, { of: (id) => of(id, ({ waits }) => waits) }),
    Layer.succeed(PluginRegistry, {
      ...registry,
      wants: { ...registry.wants, of: (id) => of(id, ({ wants }) => [...wants]) },
    }),
    Layer.succeed(Site, makeSite({ origin: "https://loft.example", port: 0 })),
    Layer.mock(Changes, { server: "here", topics: Stream.fromPubSub(topics) }),
    WithoutDatabase,
    NodeCrypto.layer,
  );
  const makeSecrets = Effect.map(Layer.build(Layer.fresh(SecretsHere)), (context) => Context.get(context, Secrets));
  const ownSecrets = yield* makeSecrets;

  const start = Effect.fnUntraced(function* (secrets = ownSecrets) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const live = Layer.effect(Notifications, makeNotifications({ privateHosts: ["127.0.0.1"] })).pipe(
      Layer.provide(Layer.merge(Around, Layer.succeed(Secrets, secrets))),
    );
    const context = yield* Layer.buildWithScope(Layer.fresh(live), scope);
    return { ...Context.get(context, Notifications), stop: Scope.close(scope, Exit.void) };
  });

  /** A server waits for a push service for ten seconds only, and that takes real time here. */
  const passing =
    (time: Duration.Input) =>
    <A, E, R>(look: Effect.Effect<A, E, R>) =>
      Clock.currentTimeMillis.pipe(
        Effect.flatMap((now) =>
          [...tables.sends.values()].some(({ busyUntil = 0 }) => busyUntil > now)
            ? Effect.void
            : TestClock.adjust(time),
        ),
        Effect.andThen(look),
      );

  /** Has this be so of a thread from now on, which is noted. */
  const becomes = Effect.fnUntraced(function* (
    { id }: Pick<Thread, "id">,
    { state, ...more }: Partial<Known> & Partial<Pick<Thread, "state">>,
  ) {
    const before = yield* of(id, (one) => one);
    const thread = { ...(more.thread ?? before.thread), ...(state === undefined ? {} : { state }) };
    known.set(id, { ...before, ...more, thread });
    yield* noteIn(tables, id);
    yield* PubSub.publish(topics, ["threads"]);
  });

  return {
    ...service,
    reads,
    store,
    /** Has a plugin with this ID tell people too. */
    addChannel: (id: PluginId, channel: NotificationChannel) =>
      channels.add(channel, { id, name: id, tell: () => Effect.void }),
    /** The plugin says that a person has just set it up. */
    turnOnChannel: (id: PluginId, name: string) =>
      turnOnChannel(store)({ id, name: id, tell: () => Effect.void }, name),
    makeSecrets,
    start,
    becomes,
    /** A browser where somebody signed in and turned notifications on. */
    add: Effect.fnUntraced(function* ({ add }: Pick<Notifications["Service"], "add">, name: string, more = {}) {
      const sessionId = SessionId.make(crypto.randomUUID());
      sessions.set(sessionId, Number.POSITIVE_INFINITY);
      const address = { ...service.addressOf(name), ...more };
      return yield* add({ address, userAgent: name, origin: "https://loft.example", sessionId, isNew: true });
    }),
    /** A thread whose agent has just done what a person wrote, unless it is said what else. */
    thread: Effect.fnUntraced(function* (title: string, more: Parameters<typeof becomes>[1] = {}) {
      const thread = threadOf(crypto.randomUUID(), { title });
      known.set(thread.id, {
        thread,
        requests: [],
        waits: [],
        wants: [],
        isForPerson: false,
        answer: undefined,
        ...doneAt(1),
      });
      threads.set(thread.id, {});
      yield* becomes(thread, more);
      return thread;
    }),
    /** The person has written once more, and the agent has done that too. */
    goesOn: (thread: Thread, position: number) => becomes(thread, doneAt(position)),
    /** Settings that hold everywhere. */
    set: (changed: Settings) =>
      Effect.sync(() => {
        settings = changed;
      }),
    passing,
    /** Lets this time go by, with all that a server does meanwhile. */
    later: Effect.fnUntraced(function* (time: Duration.Input) {
      const end = (yield* Clock.currentTimeMillis) + Duration.toMillis(time);
      yield* Clock.currentTimeMillis.pipe(
        passing("5 seconds"),
        waitUntil("time to go by", (now) => now >= end),
      );
    }),
    /** What the browsers got, once there is so much. */
    arrived: (count: number) =>
      Effect.sync(() => service.received.filter(({ status }) => status === 201).map(({ message }) => message)).pipe(
        passing("2 seconds"),
        waitUntil(`${count} notifications`, (all) => all.length >= count),
      ),
    /** Every try, also what was not taken, once no server is at one: what the push service got, its server may not know. */
    tried: (count: number) =>
      Effect.sync(() =>
        [...tables.sends.values()].some(({ busyUntil }) => busyUntil !== undefined)
          ? []
          : service.received.map(({ message }) => message),
      ).pipe(
        passing("500 millis"),
        waitUntil(`${count} tries`, (all) => all.length >= count),
      ),
  };
});
