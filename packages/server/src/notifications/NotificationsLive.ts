import { isOutage } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { MANY, TRIAL } from "@loft/domain/Notification";
import type { ChannelId, DeviceId, Pushed } from "@loft/domain/Notification";
import { usesChannel } from "@loft/domain/NotificationChoice";
import { isAddress, isPublicAddress } from "@loft/domain/networks";
import type { ThreadId } from "@loft/domain/Thread";
import type { SessionId } from "@loft/domain/Auth";
import type { PrivateHosts } from "@loft/mcp/guardedFetch";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

import { Requests } from "../access/Requests.ts";
import { Changes } from "../changes/Changes.ts";
import { keepLooking } from "@loft/utils/keepLooking";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { lastSaidOf } from "../threads/lastWord.ts";
import { Waiting } from "../threads/Waiting.ts";
import { Notifications } from "./Notifications.ts";
import { NotificationStore } from "./NotificationStore.ts";
import type { NewDevice } from "./NotificationStore.ts";
import { NotificationStoreLive } from "./NotificationStoreLive.ts";
import { makeChannels } from "./channels.ts";
import { ASKED_LASTS, makeVisibility, makeSaying } from "./saying.ts";
import { makeSending } from "./sending.ts";
import { makeServerKey } from "./serverKey.ts";
import { isCovered, sharesWith, tellOf } from "./telling.ts";

/** Several things often happen at once, such as an answer and the end of a run, and a page may be quick to say it is seen. */
const GRACE = Duration.seconds(3);
/** How long somebody who did something in a page a moment ago has to look at what happens there. */
const MAY_BE_SEEN = Duration.minutes(2);
/** How long nothing else is told of a thread. */
const APART = Duration.minutes(1);
/** From so many other threads on that were told of in that time, all are told of together. */
const FLOOD = { threads: 8, within: Duration.toMillis(Duration.minutes(10)) };

const AT_ONCE = 50;
const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";
/** News of threads that work come many times a second. */
const LONGEST_PAUSE = Duration.seconds(1);
const TRIAL_LASTS = 60_000;

const POINT_BYTES = 65;
const AUTH_BYTES = 16;

/** Shorter times and a push service on this machine, for tests. */
export interface NotificationOptions {
  readonly grace?: Duration.Input;
  readonly privateHosts?: PrivateHosts;
}

const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });
const unavailable = (detail: string) => new Rejected({ reason: { _tag: "Unavailable" }, detail });
const hasBytes = (text: string, length: number) =>
  Result.match(Base64Url.decode(text), { onFailure: () => false, onSuccess: (bytes) => bytes.length === length });

export const makeNotifications = Effect.fn("makeNotifications")(function* (options: NotificationOptions) {
  const store = yield* NotificationStore;
  const threads = yield* ThreadStore;
  const history = yield* History;
  const projects = yield* Projects;
  const requests = yield* Requests;
  const waiting = yield* Waiting;
  const wanting = (yield* PluginRegistry).wants;
  const changes = yield* Changes;
  const random = yield* SecureRandom.SecureRandom;
  const atomically = yield* makeAtomically();
  const key = yield* makeServerKey();
  const privateHosts = options.privateHosts ?? [];
  const grace = Duration.toMillis(options.grace ?? GRACE);
  const mayBeSeen = Duration.toMillis(MAY_BE_SEEN);
  const apart = Duration.toMillis(APART);
  /** Says that something may be to tell, and to send. */
  const noticed = yield* Queue.sliding<void>(1);
  const queued = yield* Queue.sliding<void>(1);

  const wantsIn = Effect.fnUntraced(function* (id: ThreadId) {
    const wants = yield* wanting.of(id);
    if (wants.length === 0) {
      return wants;
    }
    const written = (yield* lastSaidOf(history, id, ["User"]))?.createdAt ?? 0;
    return wants.filter(({ since }) => since >= written);
  });

  /** What there is to tell of a thread by what is true of it now. */
  const newsOf = Effect.fnUntraced(function* (id: ThreadId) {
    const thread = yield* threads.get(id);
    if (thread === undefined) {
      return undefined;
    }
    const settings = yield* Effect.orDie(projects.settingsOf(thread));
    const news = tellOf({
      now: yield* Clock.currentTimeMillis,
      thread,
      parent: thread.parent === null ? undefined : yield* threads.get(thread.parent.threadId),
      settings,
      requests: (yield* requests.ofThread(id)).filter(({ threadId }) => threadId === id),
      waits: yield* waiting.of(id),
      wants: yield* wantsIn(id),
      lastTurn: yield* history.lastTurn(id),
      begun: yield* lastSaidOf(history, id, ["User", "Wake"]),
      heard: yield* history.heardInLastTurn(id),
      isForPerson: yield* history.isForPerson(id),
      answer: yield* lastSaidOf(history, id, ["Assistant"]),
    });
    return news === undefined
      ? undefined
      : ({ ...news, channels: settings.notificationChannels?.value ?? "all" } as const);
  });

  const visibility = yield* makeVisibility();
  const individual = Effect.fnUntraced(function* (id: ThreadId) {
    const channels = yield* store.channels;
    if (channels.length === 0) {
      return { threadId: id, channels: [] };
    }
    const recent = (yield* store.recent(FLOOD.within)).filter((one) => one.threadId !== id);
    const visible = yield* visibility(recent);
    let all = 0;
    const counts = new Map<ChannelId, number>();
    for (const active of visible.values()) {
      if (active === "all") {
        all++;
      } else {
        for (const channel of active) {
          counts.set(channel, (counts.get(channel) ?? 0) + 1);
        }
      }
    }
    const single = channels.flatMap(({ id: channel }) =>
      all + (counts.get(channel) ?? 0) < FLOOD.threads ? [channel] : [],
    );
    return { threadId: id, channels: single };
  });

  const say = yield* makeSaying((told, channel) =>
    Effect.map(ask(newsOf(told.threadId)), (news) => {
      if (news === undefined || !sharesWith(told, news)) {
        return undefined;
      }
      return channel === undefined || usesChannel(news.channels, channel) ? news : undefined;
    }),
  );
  const { push, work } = yield* makeSending({ key, privateHosts, say });
  const channels = yield* makeChannels(say);

  /** Another server may do the same: who has the hint looks, and the other finds it gone. */
  const lookAt = Effect.fnUntraced(function* (id: ThreadId) {
    const notice = yield* store.takeNotice(id, grace);
    if (notice === undefined) {
      return;
    }
    const before = yield* store.told(id);
    const news = yield* newsOf(id);
    if (news === undefined) {
      yield* store.end(id);
      return;
    }
    if (before !== undefined && isCovered(before, news)) {
      return;
    }
    if (notice.isSeen) {
      yield* store.tell(id, news, { isMany: false, isSeen: true });
      return;
    }
    const left = before === undefined ? 0 : before.toldAt + apart - (yield* Clock.currentTimeMillis);
    if (before !== undefined && left > 0) {
      if (!sharesWith(before, news)) {
        yield* store.end(id);
      }
      yield* store.putOff(id, left);
      return;
    }
    const lately = yield* store.lately(id, FLOOD.within);
    const isMany = lately.count >= FLOOD.threads;
    const toldId = yield* store.tell(id, news, { isMany, isSeen: false });
    yield* store.queue({
      tag: isMany ? MANY : id,
      toldId,
      isQuiet: isMany && lately.many > 0,
      kind: news.kind,
      channels: news.channels,
      ...(isMany ? { individual: yield* individual(id) } : {}),
    });
  });

  const round = Effect.gen(function* () {
    const due = yield* ask(store.noticed(grace, AT_ONCE));
    for (const id of due) {
      yield* lookAt(id).pipe(
        atomically,
        orDieAway,
        // One that breaks must not keep the others from being told, and is not looked at for ever.
        Effect.catchDefect((defect) =>
          isOutage(defect)
            ? Effect.die(defect)
            : Effect.logError("What to tell of a thread was not found out", { threadId: id, defect }).pipe(
                Effect.andThen(orDieAway(atomically(store.takeNotice(id, grace)))),
              ),
        ),
      );
    }
    if (due.length > 0) {
      yield* Queue.offer(queued, undefined);
      yield* channels.poke;
    }
    return due.length === AT_ONCE ? 0 : Math.min(LOOK_AGAIN, (yield* ask(store.untilNotice(grace))) ?? LOOK_AGAIN);
  });

  yield* changes.topics.pipe(
    Stream.filter((news) =>
      news.some((one) => {
        const topic = typeof one === "string" ? one : one.topic;
        return topic === "threads" || topic === "requests" || topic === "waits";
      }),
    ),
    Stream.runForEach(() => Queue.offer(noticed, undefined)),
    Effect.forkScoped,
  );
  yield* keepLooking({
    round,
    news: Effect.andThen(Queue.take(noticed), Effect.sleep(Duration.min(Duration.millis(grace), LONGEST_PAUSE))),
    broken: "What there is to tell was not looked for",
    afterBroken: AFTER_FAILURE,
  }).pipe(Effect.forkScoped);
  yield* Effect.forkScoped(work(Queue.take(queued)));
  yield* Effect.forkScoped(channels.work);

  const isOpenAddress = (address: string) => {
    const url = URL.canParse(address) ? new URL(address) : undefined;
    if (url === undefined || (privateHosts !== "all" && privateHosts.includes(url.hostname))) {
      return url !== undefined;
    }
    return url.protocol === "https:" && (!isAddress(url.hostname) || isPublicAddress(url.hostname));
  };

  const keyInNotifications = Effect.map(key.pair, (pair) => pair.public);
  const devices = Effect.fnUntraced(function* (here: SessionId | undefined) {
    return yield* ask(store.devices(here));
  });

  const add = Effect.fn("Notifications.add")(function* (device: NewDevice) {
    const { endpoint, p256dh, auth } = device.address;
    if (!isOpenAddress(endpoint) || !hasBytes(p256dh, POINT_BYTES) || !hasBytes(auth, AUTH_BYTES)) {
      return yield* invalid("This isn't the address of a push service");
    }
    if (!URL.canParse(device.origin)) {
      return yield* invalid("This isn't an address of Loft");
    }
    return yield* orDieAway(atomically(store.addDevice(device)));
  });

  const remove = Effect.fnUntraced(function* (id: DeviceId) {
    return yield* ask(store.removeDevice(id));
  });

  const tryInNotifications = Effect.fn("Notifications.try")(function* (id: DeviceId) {
    const device = yield* ask(store.device(id));
    if (device === undefined) {
      return yield* new NotFound({ entity: "Device", id });
    }
    const message = {
      id: yield* random.uuidV4(),
      tag: TRIAL,
      title: "Loft",
      body: "Notifications work here",
      path: "/?settings=notifications",
      isQuiet: false,
    };
    const outcome = yield* push(device, message, { lasts: TRIAL_LASTS, isUrgent: true });
    switch (outcome._tag) {
      case "Sent":
        return yield* ask(store.reached(id));
      case "Gone":
        yield* ask(store.removeDevice(id));
        return yield* unavailable("This browser no longer accepts notifications. Turn them on again in that browser.");
      case "Refused":
        return yield* unavailable(`This browser's push service refused the notification (status ${outcome.status})`);
      case "Away":
        return yield* unavailable("This browser's push service isn't accepting notifications right now");
    }
  });

  const seen = Effect.fn("Notifications.seen")(function* (ids: ReadonlyArray<ThreadId>) {
    yield* orDieAway(atomically(store.see(ids)));
    yield* Queue.offer(noticed, undefined);
    yield* channels.poke;
  });

  const inSight = Effect.fnUntraced(function* (ids: ReadonlyArray<ThreadId>) {
    return yield* ask(store.wait(ids, mayBeSeen));
  });

  const channelsInNotifications = channels.list;

  const tell = Effect.fn("Notifications.tell")(function* (
    said: Pick<Pushed, "id" | "tag" | "title" | "body" | "path">,
  ) {
    const message = { ...said, isQuiet: false };
    const send = Effect.fnUntraced(function* (id: DeviceId) {
      const device = yield* ask(store.device(id));
      const outcome =
        device === undefined ? undefined : yield* push(device, message, { lasts: ASKED_LASTS, isUrgent: true });
      yield* outcome?._tag === "Sent" ? ask(store.reached(id)) : Effect.void;
    });
    yield* Effect.forEach(yield* ask(store.devices(undefined)), ({ id }) => send(id), { discard: true });
    yield* channels.tell(said);
  });

  const setChannel = channels.set;

  const tryChannel = channels.try;

  const told = Effect.map(ask(store.standing), (all) =>
    all.map(({ id, threadId, kind, title, body, path, toldAt, isMany }) => ({
      id,
      tag: isMany ? MANY : threadId,
      threadId,
      kind,
      title,
      body,
      path,
      at: toldAt,
    })),
  );

  return Notifications.of({
    key: keyInNotifications,
    devices,
    add,
    remove,
    try: tryInNotifications,
    seen,
    inSight,
    channels: channelsInNotifications,
    tell,
    setChannel,
    tryChannel,
    told,
  });
});

export const NotificationsLive = (options: NotificationOptions = {}) =>
  Layer.effect(Notifications, makeNotifications(options)).pipe(
    Layer.provide(Layer.merge(NotificationStoreLive, ThreadStoreLive)),
  );
