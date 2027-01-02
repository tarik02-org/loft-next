import { BranchId } from "@loft/domain/Thread";
import { query } from "@loft/database/statements";
import { millisOf, rows, uuids } from "@loft/database/Store";
import type { Found, FoundThread, Hit, SearchFor } from "@loft/domain/Search";
import type { Speaker } from "@loft/domain/Speaker";
import * as Thread from "@loft/domain/Thread";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { History } from "../history/History.ts";
import { itemKey } from "../history/itemKey.ts";
import type { Telling } from "../history/told.ts";
import { gramsOfWord, isLongEnough } from "../history/grams.ts";
import { makeLines } from "../history/lines.ts";
import { Search } from "./Search.ts";
import type { Seeker, SeekerOutside } from "./Search.ts";
import { placeOf, searchableIn } from "../history/searchable.ts";
import { makeShownThread } from "./shown.ts";
import { shownOf, snippetOf } from "./snippet.ts";

/** How much one search answers with. */
const HITS_OF_THREAD = 3;
const MOST_HITS = 150;
const MOST_NAMED = 20;

const HitRow = Schema.Struct({
  threadId: Thread.ThreadId,
  branchId: BranchId,
  position: Schema.Int,
  part: Schema.Int,
  at: Schema.Finite,
  ofThread: Schema.Int,
});
const NamedRow = Schema.Struct({
  id: Thread.ThreadId,
  title: Schema.String,
  /** Of what it is in, and what that is inside of. */
  names: Schema.String,
});
const asHits = rows(HitRow);
const asNamed = rows(NamedRow);

/** Whose words are told outside, beside those of the threads that somebody works in. */
const TOLD: ReadonlyArray<Speaker> = ["person", "automation", "agent", "otherAgent", "outside"];

/** A thread as somebody sees it. Another branch is read anew. */
interface ShownKey {
  readonly threadId: Thread.ThreadId;
  readonly branchId: BranchId;
}

const withinReach = (seeker: Seeker | SeekerOutside | undefined) => {
  const family = seeker !== undefined && "threadId" in seeker ? seeker.family?.projects : undefined;
  const within = seeker?.limits?.within;
  return family === undefined ? within : within === undefined ? [...family] : within.filter((id) => family.has(id));
};

export const makeSearch = Effect.fn("makeSearch")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const history = yield* History;
  const { isShown, line } = makeLines(sql);

  const reachable = (seeker: Seeker | SeekerOutside | undefined) => {
    const within = withinReach(seeker);
    const isWithin = within === undefined ? sql`true` : sql`w.id = ANY(${uuids(within)}::uuid[])`;
    return seeker !== undefined && "threadId" in seeker
      ? sql`(t.id = ${seeker.threadId}::uuid OR (${isWithin} AND (
          w.id = ${seeker.projectId}::uuid OR w.zone_id = ${seeker.zoneId}::uuid
        )))`
      : isWithin;
  };

  const shownTo = (threadId: Thread.ThreadId, tell: Telling) =>
    makeShownThread((position) => Effect.flatMap(history.itemsAfter(threadId, position), tell));
  // Who looks for something in a thread asks with each letter.
  const shown = yield* RcMap.make({
    lookup: ({ threadId }: ShownKey) => shownTo(threadId, Effect.succeed),
    idleTimeToLive: Duration.minutes(1),
  });

  const inThread: Search["Service"]["inThread"] = Effect.fn("Search.inThread")(function* (id, said, options) {
    const { tell, notes } = options ?? {};
    const phrase = SearchWords.phrase(said);
    if (phrase === "") {
      return [];
    }
    const { matches } = yield* tell === undefined
      ? RcMap.get(shown, { threadId: id, branchId: yield* history.branch(id) })
      : shownTo(id, tell);
    return yield* matches(phrase, notes);
  }, Effect.scoped);

  const find = Effect.fn("Search.find")(function* (
    { words: said, who, projectIds }: SearchFor,
    seeker?: Seeker | SeekerOutside,
  ) {
    const words = SearchWords.of(said);
    const nothing: Found = { threads: [], isCut: false };
    if (words.length === 0) {
      return nothing;
    }
    const limits = seeker?.limits;
    const known = withinReach(seeker);
    const isKnown = (id: string) => (known === undefined ? sql`true` : sql`${sql(id)}::text = ANY(${known})`);
    const own = seeker !== undefined && "threadId" in seeker ? seeker.threadId : null;
    const visible = sql`w.deleted_at IS NULL AND ${reachable(seeker)} AND ${projectIds === undefined ? sql`true` : sql`w.id = ANY(${uuids(projectIds)}::uuid[])`}`;

    // There are few titles, and the database could not fold them.
    const titles =
      who === undefined
        ? yield* sql`
            WITH RECURSIVE called AS (
              SELECT p.id, CASE WHEN ${isKnown("p.id")} THEN p.name ELSE '' END AS names
              FROM projects p WHERE p.parent_id IS NULL
              UNION ALL
              SELECT i.id, c.names || E'\n' || CASE WHEN ${isKnown("i.id")} THEN i.name ELSE '' END
              FROM projects i JOIN called c ON c.id = i.parent_id
            )
            SELECT t.id::text, t.title, c.names FROM threads t JOIN projects w ON w.id = t.project_id
            JOIN called c ON c.id = w.id WHERE ${visible} ORDER BY t.updated_at DESC, t.id
          `.pipe(asNamed, query)
        : [];
    const named = titles.filter(({ title, names }) => {
      const text = SearchWords.fold(`${title}\n${names}`);
      return words.every((word) => text.includes(word));
    });

    const long = words.filter(isLongEnough);
    const found =
      long.length === 0
        ? []
        : yield* sql`
            WITH RECURSIVE ${line(sql`
              b.is_current AND EXISTS (
                SELECT 1 FROM threads t JOIN projects w ON w.id = t.project_id
                WHERE t.id = b.thread_id AND ${visible}
              )
            `)}, hits AS (
              -- A thread shows it if its branch does, and of those that do it is one.
              SELECT DISTINCT ON (s.branch_id, s.position, s.part)
                l.thread_id, s.branch_id, s.position, s.part, s.said_at
              FROM search_texts s
              JOIN line l ON l.branch_id = s.branch_id AND ${isShown(sql`s.position`)}
              JOIN branches b ON b.id = s.branch_id JOIN threads t ON t.id = l.thread_id
              WHERE s.grams @> ${long.flatMap(gramsOfWord)}::int[]
                AND ${sql.and(words.map((word) => sql`strpos(s.text, ${word}) > 0`))}
                AND ${who === undefined ? sql`true` : sql`s.who = ${who}`}
                AND ${limits === undefined ? sql`true` : sql`(${sql.in("s.who", TOLD)} OR l.thread_id = ${own}::uuid)`}
              ORDER BY s.branch_id, s.position, s.part, l.thread_id = ${own}::uuid DESC NULLS LAST,
                l.thread_id = b.thread_id DESC NULLS LAST, t.updated_at DESC, t.id
            ), placed AS (
              SELECT *, row_number() OVER (
                PARTITION BY thread_id ORDER BY said_at DESC, position DESC, part DESC
              ) AS place, count(*) OVER (PARTITION BY thread_id) AS of_thread,
                max(said_at) OVER (PARTITION BY thread_id) AS newest
              FROM hits
            ), shown AS (
              SELECT * FROM placed WHERE place <= ${HITS_OF_THREAD}
              ORDER BY newest DESC, thread_id, place LIMIT ${MOST_HITS + 1}
            )
            SELECT thread_id::text AS "threadId", branch_id::text AS "branchId", position::int, part, of_thread::int AS "ofThread",
              ${millisOf(sql, "said_at")} AS at
            FROM shown ORDER BY newest DESC, thread_id, place
          `.pipe(asHits, query);

    const isNamed = new Set(named.slice(0, MOST_NAMED).map(({ id }) => id));
    const byThread = Map.groupBy(found.slice(0, MOST_HITS), ({ threadId }) => threadId);
    const items = yield* history.at(found);
    const contents = new Map(items.map((item) => [itemKey(item), item.content]));
    const family = seeker !== undefined && "threadId" in seeker ? seeker.family : undefined;
    const allowed = limits === undefined ? items : yield* limits.tell(items);
    const heard = family === undefined ? allowed : yield* family.tell(allowed);
    const told = new Map(items.map((item, index) => [itemKey(item), heard[index]?.content]));
    const threads = [...new Set([...isNamed, ...byThread.keys()])].map((threadId): FoundThread => {
      const ofThread = byThread.get(threadId) ?? [];
      const hits = ofThread.flatMap(({ branchId, position, part, at }): ReadonlyArray<Hit> => {
        const isLimited = (limits !== undefined || family !== undefined) && threadId !== own;
        const content = (isLimited ? told : contents).get(itemKey({ branchId, position }));
        const match = content === undefined ? undefined : searchableIn(content).find((one) => one.part === part);
        return content === undefined ||
          match === undefined ||
          // What limits leave out of an item may be all that was found in it.
          (isLimited && !words.every((word) => SearchWords.fold(match.text).includes(word)))
          ? []
          : [
              {
                place: placeOf(position, content, part),
                who: match.who,
                at,
                // An agent finds what another one said as it was written.
                snippet: snippetOf(
                  seeker === undefined && match.who === "agent" ? shownOf(match.text, words) : match.text,
                  words,
                ),
              },
            ];
      });
      return {
        threadId,
        isNamed: isNamed.has(threadId),
        hits,
        more: hits.length < ofThread.length ? 0 : (ofThread[0]?.ofThread ?? hits.length) - hits.length,
      };
    });
    return {
      threads: threads.filter((one) => one.isNamed || one.hits.length > 0),
      isCut: found.length > MOST_HITS || named.length > MOST_NAMED,
    };
  });

  return Search.of({ inThread, find });
});

export const SearchLive = Layer.effect(Search, makeSearch());
