import { unheard } from "@loft/utils/answering";
import { Topic } from "@loft/domain/Change";
import type { Change, ChangedRows, News } from "@loft/domain/Change";
import { STATUSES } from "@loft/plugin/statuses";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { queryClient } from "#/connection/client.ts";
import { KEYS, READ_WITH } from "#/connection/keys.ts";
import type { ToldKey } from "#/connection/keys.ts";
import { readRows } from "#/queries/rows.ts";
import { makeSpaced } from "#/queries/spaced.ts";
import { following, loft } from "#/connection/rpc.ts";

const isOwn: (change: Change) => change is Topic = Schema.is(Topic);

const isRows = (news: News): news is ChangedRows => typeof news !== "string";

/** Those of a plugin's topic begin with its ID and the plugin's own name for the topic. */
const keysOf = (change: Change): ReadonlyArray<ReadonlyArray<string>> =>
  isOwn(change) ? READ_WITH[change] : [change.split("/")];

/**
 * What a plugin has may use a credential, be something that threads work with or wait for, say that work is done, or be
 * kept for projects.
 */
const WITH_PLUGINS = [KEYS.secrets, KEYS.equipment, KEYS.waits, KEYS.outcomes, [...KEYS.projects, "kept"]];
/** These are lists of all that there is, and some plugins change something many times a minute. */
const PAUSE = Duration.seconds(5);
/** Statuses are told with each answer of a service, for a time that only its page in the settings shows. */
const isWithLists = (news: News): boolean => !isRows(news) && !isOwn(news) && news.split("/")[1] !== STATUSES;

/** What is read with the rows of a list. Of threads, it is kept by the thread, but for what they wait for: that is of others too. */
const besideRows = (rows: ChangedRows): ReadonlyArray<ReadonlyArray<string>> => {
  const { topic, ids } = rows;
  if (rows.topic === "threads" && rows.onlyUnread) {
    return [];
  }
  const beside = READ_WITH[topic].filter((key) => key !== KEYS[topic]);
  return topic === "threads"
    ? beside.flatMap((key): ReadonlyArray<ReadonlyArray<string>> =>
        key === KEYS.waits ? [key] : ids.map((id) => [key[0], id]),
      )
    : beside;
};

const readAgain = (keys: ReadonlyArray<ReadonlyArray<string>>) =>
  Effect.sync(() => {
    for (const queryKey of new Map(keys.map((key) => [key.join("/"), key])).values()) {
      void queryClient.invalidateQueries({ queryKey });
    }
  });

/** For queries of `READ_WITH`: what the cache has stays right until the server says otherwise. */
export const toldBy = <const Key extends readonly [ToldKey[0], ...ReadonlyArray<unknown>]>(queryKey: Key) => ({
  queryKey,
  staleTime: Infinity,
});

/**
 * Keeps the cache as the server is. To be run before anything is asked, so no change falls in between. `onUpdates` is
 * called when the server may have another app.
 */
export const followChanges = (onUpdates = () => {}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const lists = yield* makeSpaced(readAgain(WITH_PLUGINS), PAUSE);

    yield* following(
      () => loft["changes.watch"](),
      Effect.fnUntraced(function* (all) {
        const keys = all.flatMap((news) => (isRows(news) ? besideRows(news) : keysOf(news)));
        yield* readAgain(keys);
        // All topics are told after a lost connection, and the lists are among what is read with those.
        const isRead = WITH_PLUGINS.every(([list]) =>
          keys.some(([first, more]) => first === list && more === undefined),
        );
        if (!isRead && all.some(isWithLists)) {
          yield* lists.ask;
        }
        if (all.includes("updates")) {
          onUpdates();
        }
        for (const rows of all.filter(isRows)) {
          unheard(readRows(rows));
        }
      }),
    );
  }).pipe(Effect.scoped);
