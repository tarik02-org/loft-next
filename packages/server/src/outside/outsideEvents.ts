import { inserted } from "@loft/database/statements";
import { ask, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { News } from "@loft/domain/Change";
import { mentionHref } from "@loft/domain/Mention";
import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import * as Thread from "@loft/domain/Thread";
import type { JsonObject } from "@loft/mcp/McpContent";
import type { McpHappened, McpServedEvent } from "@loft/mcp/McpServing";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { Requests } from "../access/Requests.ts";
import type { Outsider } from "../auth/Auth.ts";
import { Changes } from "../changes/Changes.ts";
import { ASKS, decodeAbout, ENDED, FAILED, linkedIn, OWN, wordsForOutside } from "../events/ownEvents.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { lastWordOf } from "../threads/lastWord.ts";
import { History } from "../history/History.ts";
import { Outside } from "./Outside.ts";

/** Where somebody has got to: the time and the key of the last thing that they were told, or looked at. */
export interface Place {
  /** In microseconds, as a text: they do not fit into a number that JavaScript has. */
  readonly at: string;
  readonly key: string;
}

export const EndedTurn = Schema.Struct({
  at: Schema.String,
  key: Schema.String,
  threadId: Thread.ThreadId,
  branchId: Thread.BranchId,
  /** Its first item. */
  first: Schema.Int,
  /** Where the next turn begins. */
  next: Schema.NullOr(Schema.Int),
  hasFailed: Schema.Boolean,
});
export type EndedTurn = typeof EndedTurn.Type;

export interface TurnsOf {
  /** All threads of these, but not subagents. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  /** Only this one of them, which may be a subagent. */
  readonly threadId?: Thread.ThreadId | undefined;
  readonly onlyFailed: boolean;
}

const asEnded = rows(EndedTurn);
const asNow = rows(Schema.Struct({ at: Schema.String }));

/** The turns that threads have come to the end of, in the order of that, for whoever goes on from a place among them. */
export const makeEndedTurnQueries = Effect.fn("makeEndedTurnQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const micros = (column: string) => sql`floor(extract(epoch FROM ${sql(column)}) * 1000000)::bigint`;

  return {
    /** The time by which their ends are told. */
    now: Effect.flatMap(now, (time) =>
      sql`SELECT ${micros("now")}::text AS at FROM (SELECT ${time} AS now) n`.pipe(
        asNow,
        inserted,
        Effect.map(({ at }) => at),
      ),
    ),
    /**
     * Those after a place, in whichever version of a thread. What has ended within the last `lag` milliseconds is left for
     * later: another one may still come before it.
     */
    after: ({ projectIds, threadId, onlyFailed }: TurnsOf, { at, key }: Place, most: number, lag: number) =>
      Effect.flatMap(now, (time) =>
        asEnded(sql`
          WITH page AS (
            SELECT e.at, e.key, e.thread_id, e.branch_id, e.first_position, e.has_failed FROM (
              SELECT ${micros("u.ended_at")} AS at, u.branch_id || '/' || u.ordinal AS key, b.thread_id, u.branch_id,
                u.first_position, u.state = 'failed' AS has_failed
              FROM turns u JOIN branches b ON b.id = u.branch_id JOIN threads t ON t.id = b.thread_id
              WHERE t.project_id = ANY(${uuids(projectIds)}::uuid[])
                AND ${threadId === undefined ? sql`t.parent_id IS NULL` : sql`t.id = ${uuid(threadId)}`}
                AND u.ended_at IS NOT NULL
                AND u.ended_at >= to_timestamp(${at}::bigint / 1000000)
                AND u.ended_at < ${time} - make_interval(secs => ${lag / 1000}::float8)
                AND ${onlyFailed ? sql`u.state = 'failed'` : sql`true`}
            ) e
            WHERE (e.at, e.key) > (${at}::bigint, ${key}::text)
            ORDER BY e.at, e.key LIMIT ${most}
          )
          SELECT p.at::text, p.key, p.thread_id::text AS "threadId", p.branch_id::text AS "branchId",
            p.first_position::float8 AS first,
            (
              SELECT min(n.first_position) FROM turns n
              WHERE n.branch_id = p.branch_id AND n.first_position > p.first_position
            )::float8 AS next,
            p.has_failed AS "hasFailed"
          FROM page p
          ORDER BY p.at, p.key
        `),
      ),
  };
});
export type EndedTurnQueries = Effect.Success<ReturnType<typeof makeEndedTurnQueries>>;

/** What is written gets its time as its transaction begins, so one may come after another with a later time. */
const LAG = Duration.seconds(1);
/** So who is told of something looks for it only then. */
const SETTLED = Duration.sum(LAG, Duration.millis(100));

/** Whether what changed may be an end of a turn, before which its thread rests, or of this thread. */
const isOfThreads = (news: News, id: string | undefined): boolean =>
  typeof news === "string"
    ? news === "threads"
    : news.topic === "threads" && (id === undefined || news.ids.some((one) => one === id));

const inputSchema = {
  type: "object",
  properties: {
    thread: { type: "string", description: "The link of one thread, loft:thread/…, which may be a subagent" },
    project: {
      type: "string",
      description: "The link of a project, loft:project/…. Without it and a thread, all that you reach",
    },
    inside: { type: "boolean", description: "Whether projects inside that one count too, however deep" },
  },
};

const cursorOf = ({ at, key }: Place) => `${at}:${key}`;
const CURSOR = /^(?<at>\d{1,18}):(?<key>[\w/-]*)$/;
const placeOf = (cursor: string): Place | undefined => {
  const { at, key } = CURSOR.exec(cursor)?.groups ?? {};
  return at === undefined || key === undefined ? undefined : { at, key };
};

/** What somebody listens to of what they reach: where a place in it tells nothing of anything else. */
interface Heard {
  /** All threads of these, but those of subagents where they are not meant. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  /** Only this one. */
  readonly threadId?: Thread.ThreadId;
}

/** Something that happened, in the order of places. */
interface Happened extends Place {
  readonly threadId: Thread.ThreadId;
  readonly data: (thread: Thread.Thread) => Effect.Effect<Readonly<Record<string, string>>>;
}

/**
 * The events that Loft has for its own threads, for programs outside. They are read from what is kept anyway, after a
 * place in it, so nobody misses one who comes back later, also after a restart.
 */
export const makeOutsideEventsWith = Effect.fn("makeOutsideEvents")(function* (turns: EndedTurnQueries) {
  const { topics } = yield* Changes;
  const history = yield* History;
  const outside = yield* Outside;
  const requests = yield* Requests;
  const threadStore = yield* ThreadStore;

  const lag = Duration.toMillis(LAG);

  const endedSince = (onlyFailed: boolean) =>
    Effect.fnUntraced(function* (heard: Heard, place: Place, most: number): Effect.fn.Return<ReadonlyArray<Happened>> {
      const found = yield* ask(turns.after({ ...heard, onlyFailed }, place, most, lag));
      return found.map(({ at: ended, key: turn, threadId, branchId, first, next, hasFailed }) => ({
        at: ended,
        key: turn,
        threadId,
        data: Effect.fnUntraced(function* () {
          // The thread may show another version by now.
          const items = (yield* history.itemsOf(branchId, first - 1)).filter(
            ({ position }) => next === null || position < next,
          );
          const { state, text } = lastWordOf(items, hasFailed);
          return { state, text };
        }),
      }));
    });

  /** Those that still wait for the person. */
  const askedSince = Effect.fnUntraced(function* (
    { projectIds, threadId: only }: Heard,
    { at, key }: Place,
    most: number,
  ): Effect.fn.Return<ReadonlyArray<Happened>> {
    const until = (yield* Clock.currentTimeMillis) - lag;
    const after = Number(at) / 1000;
    const open = (yield* requests.open).filter(
      ({ id, createdAt }) => createdAt < until && (createdAt > after || (createdAt === after && id > key)),
    );
    // What a subagent does is for its own agent, but what it asks waits for the person like all else.
    const heard = new Set(
      (yield* ask(threadStore.some([...new Set(open.map(({ threadId }) => threadId))])))
        .filter(({ id, projectId }) => projectIds.includes(projectId) && (only === undefined || id === only))
        .map(({ id }) => id),
    );
    return open
      .filter(({ threadId }) => heard.has(threadId))
      .toSorted((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))
      .slice(0, most)
      .map(({ id, threadId, ask: asked, createdAt }) => ({
        at: `${createdAt}000`,
        key: id,
        threadId,
        data: () => Effect.succeed({ asks: wordsForOutside(asked) }),
      }));
  });

  /** What a subscription is about, if it is there and in reach; or else what is wrong. */
  const subject = Effect.fnUntraced(function* (who: Outsider, input: JsonObject): Effect.fn.Return<Heard, string> {
    const about = yield* decodeAbout(input).pipe(Effect.catchTag("SchemaError", ({ message }) => Effect.fail(message)));
    const projects = yield* outside.projects(who);
    const projectIds = projects.map(({ id }) => id);
    if (about.thread !== undefined) {
      const id = linkedIn("thread", about.thread);
      const thread =
        id === undefined
          ? undefined
          : Option.getOrUndefined(yield* Effect.option(outside.thread(who, Thread.ThreadId.make(id))));
      return thread === undefined
        ? yield* Effect.fail("There is no such thread, or you do not reach it")
        : { projectIds, threadId: thread.id };
    }
    if (about.project === undefined) {
      return { projectIds };
    }
    const id = linkedIn("project", about.project);
    const projectId = projectIds.find((one) => one === id);
    if (projectId === undefined) {
      return yield* Effect.fail("There is no such project, or you do not reach it");
    }
    const known = byId(projects);
    const isInside = (one: ProjectId) => lineTo<ProjectId, Project>(known, one).some((above) => above.id === projectId);
    return { projectIds: about.inside === true ? projectIds.filter(isInside) : [projectId] };
  });

  const since = (
    name: string,
    happened: (heard: Heard, place: Place, most: number) => Effect.Effect<ReadonlyArray<Happened>>,
  ) =>
    Effect.fn("OutsideEvents.since")(function* (
      who: Outsider,
      input: JsonObject,
      cursor: string | null,
      most: number,
    ): Effect.fn.Return<McpHappened> {
      const place = cursor === null ? undefined : placeOf(cursor);
      if (place === undefined) {
        return { events: [], cursor: cursorOf({ at: yield* ask(turns.now), key: "" }), hasMore: false };
      }
      const heard = Option.getOrUndefined(yield* Effect.option(subject(who, input)));
      // One more than is told, to say whether there is more.
      const all = heard === undefined ? [] : yield* happened(heard, place, most + 1);
      const found = all.slice(0, most);
      const reached = yield* outside.threads(who, [...new Set(found.map(({ threadId }) => threadId))]);
      const byThread = new Map(reached.map((thread) => [thread.id, thread]));
      const events = yield* Effect.forEach(found, ({ at, key, threadId, data }) =>
        Effect.gen(function* () {
          const thread = byThread.get(threadId);
          if (thread === undefined) {
            // It has just gone out of reach.
            return [];
          }
          return [
            {
              id: `${name}:${key}:${at}`,
              at: Iso.of(Math.floor(Number(at) / 1000)),
              data: {
                thread: mentionHref({ kind: "thread", id: threadId }),
                title: thread.title,
                project: mentionHref({ kind: "project", id: thread.projectId }),
                ...(yield* data(thread)),
              },
            },
          ];
        }),
      );
      // Where nothing is told, nothing says that there was something: the place is the one that they came with.
      return { events: events.flat(), cursor: cursorOf(found.at(-1) ?? place), hasMore: all.length > most };
    });

  /** By the database, whoever runs the thread. */
  const stirs = (name: string) => (_who: Outsider, input: JsonObject) => {
    const { thread } = input;
    const id = typeof thread === "string" ? linkedIn("thread", thread) : undefined;
    return topics.pipe(
      Stream.filter((all) => all.some((news) => (name === ASKS ? news === "requests" : isOfThreads(news, id)))),
      Stream.mapEffect(() => Effect.sleep(SETTLED)),
    );
  };

  const reads = {
    [ENDED]: endedSince(false),
    [FAILED]: endedSince(true),
    [ASKS]: askedSince,
  };
  return OWN.events.flatMap(({ name, description }): ReadonlyArray<McpServedEvent<Outsider>> => {
    const happened = Object.entries(reads).find(([of]) => of === name)?.[1];
    return happened === undefined
      ? []
      : [
          {
            name,
            description: description.replace("another thread", "a thread"),
            inputSchema,
            refusal: (who, input) =>
              Effect.match(subject(who, input), { onSuccess: () => undefined, onFailure: (reason) => reason }),
            stirs: stirs(name),
            since: since(name, happened),
          },
        ];
  });
});

export const makeOutsideEvents = Effect.fn("makeOutsideEvents")(function* () {
  return yield* makeOutsideEventsWith(yield* makeEndedTurnQueries());
});
