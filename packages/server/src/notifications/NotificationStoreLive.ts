import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { Device, MANY } from "@loft/domain/Notification";
import type { ChannelId, ChannelTells, DeviceId } from "@loft/domain/Notification";
import { ThreadId } from "@loft/domain/Thread";
import type { SessionId } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import {
  ChannelSending,
  NotificationStore,
  Sending,
  StoredChannel,
  StoredChannelSend,
  StoredKey,
  StoredNotice,
  StoredSend,
  StoredTold,
  Target,
} from "./NotificationStore.ts";
import type { NewDevice } from "./NotificationStore.ts";

const asKeys = rows(StoredKey);
const asDevices = rows(Device);
const asTargets = rows(Target);
const asTold = rows(StoredTold);
const asStoredNotices = rows(StoredNotice);
const asStoredSends = rows(StoredSend);
const asChannels = rows(StoredChannel);
const asStoredChannelSends = rows(StoredChannelSend);
const asIds = rows(Schema.Struct({ id: Schema.String }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));
const asNotices = rows(Schema.Struct({ isSeen: Schema.Boolean }));
const asWaits = rows(Schema.Struct({ wait: Schema.NullOr(Schema.Finite) }));
const asCounts = rows(Schema.Struct({ count: Schema.Int, many: Schema.Int }));

export const makeNotificationStore = Effect.fn("makeNotificationStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = yield* makeFitting();

  const lasting = (milliseconds: number) => sql`${milliseconds}::float8 * interval '1 millisecond'`;
  // `notices` are written by triggers, which have no clock but the database's, and are compared with what a server has yet
  // to send. So these three tables go by that alone: `notices`, `push_sends` and `channel_sends`.
  const databaseTime = databaseNow;
  const left = (until: Statement.Fragment) =>
    sql`greatest(0, ceil(extract(epoch FROM ${until} - ${databaseTime}) * 1000))::float8`;
  const target = sql`d.id::text, d.endpoint, d.p256dh, d.auth, d.origin`;
  const toldRows = (condition: Statement.Fragment) =>
    sql`
      SELECT n.thread_id::text AS "threadId", n.id::text, n.kind, n.about, n.title, n.body, n.path,
        ${millisOf(sql, "n.told_at")} AS "toldAt", n.is_over AS "isOver", n.is_many AS "isMany"
      FROM told n WHERE ${condition} ORDER BY n.told_at DESC, n.id
    `;
  const told = (condition: Statement.Fragment) => asTold(toldRows(condition));
  // One that cannot be read must not keep the others from being sent.
  const fittingTold = fitting("told", StoredTold);
  const fittingSendings = fitting("push_sends", Sending);
  const fittingChannelSendings = fitting("channel_sends", ChannelSending);

  const dueAt = (grace: number) =>
    sql`CASE WHEN is_seen THEN noted_at ELSE greatest(noted_at + ${lasting(grace)}, waits_until) END`;
  /** These threads, and those that their agents started for a part of their work. */
  const familyOf = (ids: ReadonlyArray<ThreadId>) => sql`
    SELECT t.id FROM threads t
    WHERE t.id = ANY(${uuids(ids)}::uuid[]) OR t.parent_id = ANY(${uuids(ids)}::uuid[])
  `;
  /** Whether the news are over that something is of. */
  const isOver = sql`CASE WHEN tag = ${MANY}
    THEN NOT EXISTS (SELECT 1 FROM told n WHERE n.is_many AND NOT n.is_over)
    ELSE NOT EXISTS (SELECT 1 FROM told n WHERE n.id = told_id AND NOT n.is_over) END`;
  /** What is on its way of threads whose news are over. What a channel has told is still to be taken back. */
  const dropOver = Effect.andThen(
    sql`DELETE FROM push_sends WHERE ${isOver}`,
    sql`DELETE FROM channel_sends WHERE mark IS NULL AND ${isOver}`,
  );
  const ofChannels = (ids: ReadonlyArray<ChannelId>) => sql`channel = ANY(${[...ids]}::text[])`;
  /** From when on a channel has something to do there; nothing if it has not. */
  const dueOnChannel = sql`coalesce(next_at, CASE WHEN ${isOver} THEN 'epoch'::timestamptz END)`;

  const channelSend = sql`channel, tag, told_id::text AS "toldId", is_quiet AS "isQuiet", mark, tries`;
  const channels = asChannels(
    sql`SELECT id, tells, ${millisOf(sql, "told_at")} AS "toldAt" FROM notification_channels ORDER BY id`,
  );

  const all = Effect.all({
    told: told(sql`true`),
    devices: asTargets(sql`SELECT ${target} FROM push_devices d`),
    keys: asKeys(sql`SELECT public, sealed FROM push_keys`),
    notices: asStoredNotices(sql`SELECT thread_id::text AS id, is_seen AS "isSeen" FROM notices`),
    sends: asStoredSends(
      sql`SELECT id::text, tag, told_id::text AS "toldId", is_quiet AS "isQuiet", tries FROM push_sends`,
    ),
    channels,
    channelSends: asStoredChannelSends(sql`SELECT ${channelSend} FROM channel_sends`),
  });

  const keyInStore = Effect.map(asKeys(sql`SELECT public, sealed FROM push_keys`), ([key]) => key);

  const addKey = Effect.fn("NotificationStore.addKey")(function* ({ public: open, sealed }: StoredKey) {
    yield* sql`INSERT INTO push_keys (public, sealed) VALUES (${open}, ${sealed}) ON CONFLICT DO NOTHING`;
  });

  const dropKey = Effect.fn("NotificationStore.dropKey")(function* ({ public: open }: StoredKey) {
    yield* sql`
      WITH gone AS (DELETE FROM push_keys WHERE public = ${open} RETURNING 1)
      DELETE FROM push_devices WHERE EXISTS (SELECT 1 FROM gone)
    `;
  });

  const devices = Effect.fn("NotificationStore.devices")((here: SessionId | undefined) =>
    Effect.flatMap(now, (time) =>
      asDevices(sql`
        SELECT d.id::text, d.user_agent AS "userAgent",
          coalesce(d.session_id = ${uuid(here ?? null)}::uuid, false) AS "isHere",
          NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = d.session_id AND s.expires_at > ${time}) AS "hasExpired",
          ${millisOf(sql, "d.created_at")} AS "addedAt", ${millisOf(sql, "d.told_at")} AS "toldAt"
        FROM push_devices d ORDER BY d.created_at DESC, d.id
      `),
    ),
  );

  const deviceInStore = Effect.fn("NotificationStore.device")((id: DeviceId) =>
    Effect.map(asTargets(sql`SELECT ${target} FROM push_devices d WHERE d.id = ${uuid(id)}`), ([device]) => device),
  );

  const addDevice = Effect.fn("NotificationStore.addDevice")(function* ({
    address,
    userAgent,
    origin,
    sessionId,
    isNew,
  }: NewDevice) {
    const { endpoint, p256dh, auth } = address;
    if (!isNew && (yield* sql`SELECT 1 FROM push_devices WHERE endpoint = ${endpoint} FOR UPDATE`).length === 0) {
      return false;
    }
    // A browser that got another address does not listen at the one before.
    yield* sql`DELETE FROM push_devices WHERE session_id = ${uuid(sessionId)} AND endpoint <> ${endpoint}`;
    yield* sql`
      INSERT INTO push_devices (session_id, endpoint, p256dh, auth, user_agent, origin, created_at)
      VALUES (${uuid(sessionId)}, ${endpoint}, ${p256dh}, ${auth}, ${userAgent}, ${origin}, ${yield* now})
      ON CONFLICT (endpoint) DO UPDATE SET session_id = EXCLUDED.session_id, p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent, origin = EXCLUDED.origin
    `;
    return true;
  });

  const removeDevice = Effect.fn("NotificationStore.removeDevice")(function* (id: DeviceId) {
    yield* sql`DELETE FROM push_devices WHERE id = ${uuid(id)}`;
  });

  const noticed = Effect.fn("NotificationStore.noticed")((grace: number, most: number) =>
    Effect.map(
      sql`
        SELECT thread_id::text AS id FROM notices WHERE ${dueAt(grace)} <= ${databaseTime}
        ORDER BY noted_at LIMIT ${most}
      `.pipe(asThreads),
      (found) => found.map(({ id }) => id),
    ),
  );

  const untilNotice = Effect.fn("NotificationStore.untilNotice")((grace: number) =>
    Effect.map(
      asWaits(sql`SELECT ${left(sql`min(${dueAt(grace)})`)} AS wait FROM notices HAVING count(*) > 0`),
      ([next]) => next?.wait ?? undefined,
    ),
  );

  const takeNotice = Effect.fn("NotificationStore.takeNotice")(function* (id: ThreadId, grace: number) {
    // First the thread, as whoever writes in it has that before the hint.
    yield* sql`SELECT 1 FROM threads WHERE id = ${uuid(id)} FOR KEY SHARE`;
    const [notice] = yield* sql`
      DELETE FROM notices WHERE thread_id = (
        SELECT thread_id FROM notices WHERE thread_id = ${uuid(id)} AND ${dueAt(grace)} <= ${databaseTime}
        FOR UPDATE SKIP LOCKED
      ) RETURNING is_seen AS "isSeen"
    `.pipe(asNotices);
    return notice;
  });

  const putOff = Effect.fn("NotificationStore.putOff")(function* (id: ThreadId, wait: number) {
    yield* sql`
      INSERT INTO notices (thread_id, noted_at, waits_until)
      VALUES (${uuid(id)}, ${databaseTime}, ${databaseTime} + ${lasting(wait)})
      ON CONFLICT (thread_id) DO NOTHING
    `;
  });

  const waitInStore = Effect.fn("NotificationStore.wait")(function* (ids: ReadonlyArray<ThreadId>, wait: number) {
    yield* sql`
      UPDATE notices SET waits_until = greatest(waits_until, noted_at + ${lasting(wait)})
      WHERE thread_id IN (${familyOf(ids)}) AND NOT is_seen
    `;
  });

  const see = Effect.fn("NotificationStore.see")(function* (ids: ReadonlyArray<ThreadId>) {
    yield* sql`UPDATE notices SET is_seen = true WHERE thread_id IN (${familyOf(ids)}) AND NOT is_seen`;
    const over = yield* sql`
      UPDATE told SET is_over = true WHERE thread_id IN (${familyOf(ids)}) AND NOT is_over RETURNING 1
    `;
    if (over.length > 0) {
      yield* dropOver;
    }
  });

  const toldInStore = Effect.fn("NotificationStore.told")((id: ThreadId) =>
    Effect.map(told(sql`n.thread_id = ${uuid(id)}`), ([last]) => last),
  );

  const tell: NotificationStore["Service"]["tell"] = Effect.fn("NotificationStore.tell")(function* (
    id,
    { kind, about, title, body, path },
    { isMany, isSeen },
  ) {
    // One that nobody is told does not count as told just now.
    const { id: toldId } = yield* sql`
      INSERT INTO told AS n (thread_id, kind, about, title, body, path, is_many, is_over, told_at)
      VALUES (${uuid(id)}, ${kind}, ${about}, ${title}, ${body}, ${path}, ${isMany}, ${isSeen},
        CASE WHEN ${isSeen}::boolean THEN 'epoch' ELSE ${yield* now} END)
      ON CONFLICT (thread_id) DO UPDATE SET id = gen_random_uuid(), kind = EXCLUDED.kind, about = EXCLUDED.about,
        title = EXCLUDED.title, body = EXCLUDED.body, path = EXCLUDED.path, is_many = EXCLUDED.is_many,
        is_over = EXCLUDED.is_over, told_at = greatest(n.told_at, EXCLUDED.told_at)
      RETURNING id::text
    `.pipe(asIds, inserted);
    return toldId;
  });

  const end = Effect.fn("NotificationStore.end")(function* (id: ThreadId) {
    const over = yield* sql`
      UPDATE told SET is_over = true, about = '' WHERE thread_id = ${uuid(id)} AND NOT (is_over AND about = '')
      RETURNING 1
    `;
    if (over.length > 0) {
      yield* dropOver;
    }
  });

  const lately = Effect.fn("NotificationStore.lately")((id: ThreadId, within: number) =>
    Effect.flatMap(now, (time) =>
      sql`
        SELECT count(*)::int AS count, (count(*) FILTER (WHERE is_many))::int AS many
        FROM told WHERE told_at > ${time} - ${lasting(within)} AND thread_id <> ${uuid(id)}
      `.pipe(asCounts, inserted),
    ),
  );

  const recent = Effect.fn("NotificationStore.recent")((within: number) =>
    Effect.flatMap(now, (time) => fittingTold(toldRows(sql`n.told_at > ${time} - ${lasting(within)}`))),
  );

  const standing = fittingTold(toldRows(sql`NOT n.is_over`));

  const queue: NotificationStore["Service"]["queue"] = Effect.fn("NotificationStore.queue")(function* ({
    tag,
    toldId,
    isQuiet,
    kind,
    channels: active = "all",
    individual,
  }) {
    yield* sql`
      INSERT INTO push_sends (device_id, tag, told_id, is_quiet, next_at)
      SELECT id, ${tag}, ${toldId}, ${isQuiet}, ${databaseTime} FROM push_devices
      ON CONFLICT (device_id, tag) DO UPDATE SET told_id = EXCLUDED.told_id, is_quiet = EXCLUDED.is_quiet,
        tries = 0, next_at = EXCLUDED.next_at, busy_until = NULL
    `;
    // A server that has it is let finish: only then is it known by what the next one finds the message.
    const single = individual === undefined ? sql`false` : sql`id = ANY(${[...individual.channels]}::text[])`;
    yield* sql`
      INSERT INTO channel_sends (channel, tag, told_id, is_quiet, next_at)
      SELECT id, CASE WHEN ${single} THEN ${individual?.threadId ?? tag} ELSE ${tag} END,
        ${toldId}, ${isQuiet} AND NOT (${single}), ${databaseTime} FROM notification_channels
      WHERE tells IN ('all', ${kind}) AND ${active === "all" ? sql`true` : sql`id = ANY(${[...active]}::text[])`}
      ON CONFLICT (channel, tag) DO UPDATE SET told_id = EXCLUDED.told_id, is_quiet = EXCLUDED.is_quiet,
        tries = 0, next_at = EXCLUDED.next_at
    `;
  });

  const claim = Effect.fn("NotificationStore.claim")(function* (most: number, busy: number) {
    return yield* sql`
      UPDATE push_sends s SET busy_until = ${databaseTime} + ${lasting(busy)}, tries = s.tries + 1
      FROM push_devices d
      WHERE d.id = s.device_id AND s.id IN (
        SELECT id FROM push_sends
        WHERE next_at <= ${databaseTime} AND (busy_until IS NULL OR busy_until <= ${databaseTime})
        ORDER BY next_at LIMIT ${most} FOR UPDATE SKIP LOCKED
      )
      RETURNING s.id::text, s.tag, s.told_id::text AS "toldId", s.is_quiet AS "isQuiet", s.tries,
        (SELECT row_to_json(device) FROM (SELECT ${target}) device) AS device
    `.pipe(fittingSendings);
  });

  const untilSending = Effect.map(
    asWaits(sql`
      SELECT ${left(sql`min(greatest(next_at, busy_until))`)} AS wait FROM push_sends HAVING count(*) > 0
    `),
    ([next]) => next?.wait ?? undefined,
  );

  const settle = Effect.fn("NotificationStore.settle")(function* ({ id, toldId }: Sending) {
    yield* sql`DELETE FROM push_sends WHERE id = ${uuid(id)} AND told_id = ${uuid(toldId)}`;
  });

  const tryLater = Effect.fn("NotificationStore.tryLater")(function* ({ id, toldId }: Sending, wait: number) {
    yield* sql`
      UPDATE push_sends SET busy_until = NULL, next_at = ${databaseTime} + ${lasting(wait)}
      WHERE id = ${uuid(id)} AND told_id = ${uuid(toldId)}
    `;
  });

  const reached = Effect.fn("NotificationStore.reached")(function* (id: DeviceId) {
    yield* sql`UPDATE push_devices SET told_at = ${yield* now} WHERE id = ${uuid(id)}`;
  });

  const setChannel = Effect.fn("NotificationStore.setChannel")(function* (id: ChannelId, tells: ChannelTells | null) {
    yield* tells === null
      ? sql`DELETE FROM notification_channels WHERE id = ${id}`
      : sql`
          INSERT INTO notification_channels (id, tells) VALUES (${id}, ${tells})
          ON CONFLICT (id) DO UPDATE SET tells = EXCLUDED.tells
        `;
  });

  const claimForChannels = Effect.fn("NotificationStore.claimForChannels")(function* (
    ids: ReadonlyArray<ChannelId>,
    most: number,
    busy: number,
  ) {
    return yield* sql`
      UPDATE channel_sends s SET busy_until = ${databaseTime} + ${lasting(busy)}, tries = s.tries + 1
      FROM (
        SELECT channel, tag, ${isOver} AS over FROM channel_sends
        WHERE ${ofChannels(ids)} AND ${dueOnChannel} <= ${databaseTime}
          AND (busy_until IS NULL OR busy_until <= ${databaseTime})
        ORDER BY next_at LIMIT ${most} FOR UPDATE SKIP LOCKED
      ) due, notification_channels c
      WHERE s.channel = due.channel AND s.tag = due.tag AND c.id = s.channel
      RETURNING s.channel, s.tag, s.told_id::text AS "toldId", s.is_quiet AS "isQuiet", s.mark, s.tries, c.tells,
        due.over AS "isOver"
    `.pipe(fittingChannelSendings);
  });

  const untilChannels = Effect.fn("NotificationStore.untilChannels")((ids: ReadonlyArray<ChannelId>) =>
    Effect.map(
      asWaits(sql`
        SELECT ${left(sql`min(greatest(${dueOnChannel}, busy_until))`)} AS wait FROM channel_sends
        WHERE ${ofChannels(ids)} AND ${dueOnChannel} IS NOT NULL HAVING count(*) > 0
      `),
      ([next]) => next?.wait ?? undefined,
    ),
  );

  const settleOnChannel = Effect.fn("NotificationStore.settleOnChannel")(function* (
    { channel, tag, toldId }: ChannelSending,
    mark: string | null,
  ) {
    yield* sql`
      UPDATE channel_sends SET mark = ${mark}, busy_until = NULL, tries = 0,
        next_at = CASE WHEN told_id = ${uuid(toldId)} THEN NULL ELSE next_at END
      WHERE channel = ${channel} AND tag = ${tag}
    `;
    yield* sql`
      DELETE FROM channel_sends WHERE channel = ${channel} AND tag = ${tag} AND mark IS NULL AND next_at IS NULL
    `;
  });

  const tryChannelLater = Effect.fn("NotificationStore.tryChannelLater")(function* (
    { channel, tag, toldId }: ChannelSending,
    wait: number,
  ) {
    yield* sql`
      UPDATE channel_sends SET busy_until = NULL,
        next_at = CASE WHEN told_id = ${uuid(toldId)} THEN ${databaseTime} + ${lasting(wait)} ELSE next_at END
      WHERE channel = ${channel} AND tag = ${tag}
    `;
  });

  const reachedByChannel = Effect.fn("NotificationStore.reachedByChannel")(function* (id: ChannelId) {
    yield* sql`UPDATE notification_channels SET told_at = ${yield* now} WHERE id = ${id}`;
  });

  return NotificationStore.of({
    all,
    key: keyInStore,
    addKey,
    dropKey,
    devices,
    device: deviceInStore,
    addDevice,
    removeDevice,
    noticed,
    untilNotice,
    takeNotice,
    putOff,
    wait: waitInStore,
    see,
    told: toldInStore,
    tell,
    end,
    lately,
    recent,
    standing,
    queue,
    claim,
    untilSending,
    settle,
    tryLater,
    reached,
    channels,
    setChannel,
    claimForChannels,
    untilChannels,
    settleOnChannel,
    tryChannelLater,
    reachedByChannel,
  });
});

export const NotificationStoreLive = Layer.effect(NotificationStore, makeNotificationStore());
