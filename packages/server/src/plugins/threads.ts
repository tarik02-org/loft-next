import { ask, makeAtomically, orDieAway, uuids } from "@loft/database/Store";
import type { PluginId } from "@loft/domain/Plugin";
import { isStatusAsked } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import type { NewItem, Threads as ThreadsOfPlugins } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { History } from "../history/History.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { makeLines } from "../history/lines.ts";
import { Repositories } from "../repositories/Repositories.ts";
import { PutAway } from "../threads/PutAway.ts";
import { EndedThreads } from "../threads/EndedThreads.ts";
import { HappeningStore } from "../threads/HappeningStore.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { shortened, titleOf } from "../threads/threadTitles.ts";
import { Threads } from "../threads/Threads.ts";

/** So many items are looked at for the first message. */
const BEFORE_FIRST = 10;

export const makePluginThreads = Effect.fn("makePluginThreads")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const happenings = yield* HappeningStore;
  const store = yield* ThreadStore;
  const atomically = yield* makeAtomically();
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const ended = yield* EndedThreads;
  const events = yield* ThreadEvents;
  const putAway = yield* PutAway;
  const history = yield* History;
  const { isShown, line } = makeLines(sql);
  const repositories = yield* Repositories;

  /** Puts them where there is none with the key, and answers whether there was one to put. */
  const put = Effect.fnUntraced(function* (
    plugin: PluginId,
    id: ThreadId,
    items: ReadonlyArray<NewItem>,
    wakes: boolean,
  ) {
    const added = yield* Effect.forEach(
      items,
      Effect.fnUntraced(function* ({ key, item }) {
        const kept = `${plugin}:${key}`;
        // Its row stays, so that the key counts once. One that wakes nobody is told already, as far as that goes.
        const isNew = yield* happenings.add({
          threadId: id,
          key: kept,
          same: kept,
          happening: null,
          subscriptionId: null,
          isTold: !wakes,
          ceiling: null,
        });
        if (isNew) {
          yield* history.note(id, item);
        }
        return isNew;
      }),
    );
    return added.includes(true);
  });

  /** As a plugin has them. */
  return (plugin: PluginId) =>
    ({
      get: threads.get,
      some: (ids) => ask(store.some(ids)),
      startedBy: (id) =>
        Effect.map(threads.begunWork(id), (all) => all.flatMap(({ threadId, beside }) => [threadId, ...beside])),
      begun: events.begun,
      begins: events.begins,
      settled: events.settled,
      ended: ended.get,
      putAway: putAway.among,
      putAways: putAway.changes,
      leadOf: (id) =>
        ask(store.ofProject(id)).pipe(
          Effect.flatMap((ids) => ask(store.some(ids))),
          Effect.map((all) => all.find(({ closedAt }) => closedAt === null)?.id),
        ),
      said: Effect.fn("Threads.said")(function* (id, most) {
        yield* threads.meta(id);
        // In this order, as a message that waits becomes an item. Something may stand before the first one.
        const waiting = yield* pending(inbox, id);
        const around = yield* history.itemsAround(id, 1, BEFORE_FIRST);
        const [first] = [
          ...around.map(({ position, content }) => ({ position, content })),
          ...waiting.map(({ message }) => ({ position: Number.MAX_SAFE_INTEGER, content: message })),
        ].flatMap(({ position, content }) => (content._tag === "User" ? [{ position, content }] : []));
        if (first === undefined) {
          return undefined;
        }
        const last = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: ["User", "Assistant"], most });
        return {
          line: titleOf(first.content, first.content.attachments ?? []),
          first: first.content.text,
          last: last.flatMap(({ position, content }) =>
            position > first.position &&
            (content._tag === "User" || content._tag === "Assistant") &&
            !isStatusAsked(content) &&
            content.text !== ""
              ? [{ isAgent: content._tag === "Assistant", text: content.text }]
              : [],
          ),
        };
      }),
      retitle: Effect.fn("Threads.retitle")(function* (id, { was, is }) {
        yield* threads.retitle(id, { was, is: shortened(is) });
        return (yield* threads.meta(id)).title;
      }),
      checkouts: Effect.fn("Threads.checkouts")(function* (projectId) {
        // Whoever asks as an agent comes to rest would else not see where it has just been, and may not ask again.
        yield* repositories.noticed(projectId);
        return yield* Effect.forEach(
          yield* repositories.checkouts(projectId),
          (checkout) =>
            Effect.map(
              Effect.orElseSucceed(repositories.branch(checkout), () => null),
              (branch) => ({
                ...checkout,
                branch,
              }),
            ),
          { concurrency: 4 },
        );
      }),
      add: Effect.fn("Threads.add")(function* (id, items, { wakes, remember }) {
        const isAdded = yield* Effect.gen(function* () {
          // It stays until they are written, and nobody else writes in it meanwhile.
          if ((yield* store.takePositions(id, 0)) === undefined) {
            return false;
          }
          const isNew = yield* put(plugin, id, items, wakes);
          yield* remember;
          return isNew;
        }).pipe(atomically, orDieAway);
        if (isAdded) {
          yield* events.publish({ _tag: "Stored", threadId: id });
          yield* wakes ? events.publish({ _tag: "Wakes" }) : Effect.void;
        }
      }),
      line: (ids) =>
        line(
          sql`b.is_current AND ${ids === undefined ? sql`true` : sql`b.thread_id = ANY(${uuids(ids)}::text[]::uuid[])`}`,
        ),
      isShown: (position) => isShown(position),
      zones: sql`(
        SELECT b.id AS branch_id, p.zone_id FROM branches b
        JOIN threads t ON t.id = b.thread_id JOIN projects p ON p.id = t.project_id WHERE p.zone_id IS NOT NULL AND p.deleted_at IS NULL
      )`,
    }) satisfies Partial<ThreadsOfPlugins["Service"]>;
});
