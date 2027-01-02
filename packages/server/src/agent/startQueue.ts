import { passingOver, throughOutages } from "@loft/database/statements";
import { inFamily } from "@loft/domain/projectTree";
import type { Change } from "@loft/domain/Change";
import type * as Thread from "@loft/domain/Thread";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Access } from "../access/Access.ts";
import { Changes } from "../changes/Changes.ts";
import type { QueuedThread } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { makeReadable } from "../threads/readable.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { Subagents } from "./Subagents.ts";

/** Another server may have had the ones that are done, and be gone without a word. */
const LOOK_AGAIN = Duration.minutes(1);

/** What may let one begin, or never: how many may be at work, what is allowed, and whether who asked is still there. */
const DECIDES: ReadonlySet<Change> = new Set(["agents", "settings", "presets", "zones", "policies", "projects"]);

/** Why one does not begin, for the agent that started it, and for the person who looks at it. */
interface Refusal {
  readonly toAgent: string;
  readonly toPerson: string;
}
const DELETED: Refusal = {
  toAgent: "The thread that started it was deleted.",
  toPerson: "Not started: the thread that asked for this was deleted.",
};
const OUT_OF_REACH: Refusal = {
  toAgent: "You do not reach its project any more.",
  toPerson: "Not started: the thread that asked for this can't reach this project anymore.",
};
const forbidden = (toAgent: string): Refusal => ({
  toAgent,
  toPerson: "Not started: your settings no longer let agents start this.",
});

/** Has threads that wait for their turn begin as places are free, or not at all if that was forbidden meanwhile. */
export const makeStartQueue = Effect.fn("makeStartQueue")(function* (
  wake: (id: Thread.ThreadId) => Effect.Effect<void>,
) {
  const access = yield* Access;
  const projects = yield* Projects;
  const events = yield* ThreadEvents;
  const subagents = yield* Subagents;
  const threads = yield* Threads;
  const { topics } = yield* Changes;

  /** Why one may not begin any more, by what is said now. */
  const refusalOf = Effect.fnUntraced(function* ({ id, projectId, askedBy, callId, by }: QueuedThread) {
    const asker = askedBy === null ? undefined : Option.getOrUndefined(yield* Effect.option(threads.meta(askedBy)));
    if (asker === undefined) {
      return DELETED;
    }
    const agent = (yield* Effect.orDie(threads.meta(id))).agent;
    if (agent?.isRemoved) {
      return {
        toAgent: `The agent ${agent.name} was removed.`,
        toPerson: `Not started: the agent ${agent.name} was removed.`,
      };
    }
    const call = { threadId: asker.id, callId };
    const from = by === "project.start" ? asker.projectId : projectId;
    const readable = yield* makeReadable(asker.projectId);
    const place = yield* readable.project(from, call, "act");
    if (place === undefined) {
      return OUT_OF_REACH;
    }
    const own = yield* readable.project(asker.projectId, call);
    if (own === undefined) {
      return OUT_OF_REACH;
    }
    const destination = by === "project.start" ? yield* readable.project(projectId, call) : place;
    if (destination === undefined) {
      return OUT_OF_REACH;
    }
    if (!inFamily(own, destination)) {
      const send = yield* access.evaluate(call, {
        _tag: "Action",
        action: { kind: "thread.send", target: destination.id, detail: "" },
      });
      if (send.word !== "allow") {
        return forbidden(send.refusal ?? "Sending work to this project needs permission again.");
      }
    }
    if (by === "thread.start" && (yield* access.escalation(call, { id, queued: true })).lowering !== undefined) {
      const permission = yield* access.evaluate(call, {
        _tag: "Action",
        action: { kind: "thread.escalate", target: destination.id, detail: "" },
      });
      if (permission.word !== "allow") {
        return forbidden(permission.refusal ?? "Starting work with more permissions needs approval again.");
      }
    }
    const { refusal } = yield* access.evaluate(call, {
      _tag: "Action",
      action: { kind: by, target: place.name, detail: "" },
    });
    return refusal === undefined ? undefined : forbidden(refusal);
  });

  /** Whether there was a place for it. */
  const advance = Effect.fnUntraced(function* (one: QueuedThread) {
    const { id, askedBy } = one;
    const places =
      askedBy === null ? undefined : Option.getOrUndefined(yield* Effect.option(threads.placesOf(askedBy)));
    if (places !== undefined && places.atWork >= places.most) {
      return false;
    }
    const begun = yield* projects.withTree(
      Effect.gen(function* () {
        const refusal = yield* refusalOf(one);
        return refusal === undefined && askedBy !== null
          ? yield* threads.beginQueued(id, askedBy).pipe(
              Effect.catchTags({
                NotFound: () => Effect.succeed(false),
                Rejected: ({ detail }) => Effect.succeed({ toAgent: detail, toPerson: `Not started: ${detail}` }),
              }),
            )
          : (refusal ?? DELETED);
      }),
    );
    if (begun === true) {
      yield* wake(id);
    } else if (begun !== false) {
      const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(id)));
      yield* thread === undefined
        ? Effect.void
        : subagents.cancelStart(
            thread,
            { state: "failed", text: `It did not begin. ${begun.toAgent}` },
            begun.toPerson,
          );
    }
    return true;
  });
  const advanceAll = Effect.fnUntraced(function* (line: ReadonlyArray<QueuedThread>) {
    for (const one of line) {
      if (!(yield* advance(one))) {
        return;
      }
    }
  });

  /** Whether some waited at the last look: the end of a run is only worth another one then. */
  let isWaited = true;
  const round = Effect.gen(function* () {
    // Before it is asked for, so that one that comes from here on is not missed.
    isWaited = true;
    const queued = yield* threads.queued;
    isWaited = queued.length > 0;
    yield* Effect.forEach(
      Map.groupBy(queued, ({ askedBy }) => askedBy).values(),
      (line) => advanceAll(line).pipe(passingOver("Threads that wait for their turn did not begin")),
      { discard: true },
    );
    return LOOK_AGAIN;
  }).pipe(throughOutages);

  const news = yield* Queue.sliding<void>(1);
  yield* Stream.mergeAll(
    [
      events.queued,
      events.settled.pipe(
        Stream.filter(() => isWaited),
        Stream.map(() => undefined),
      ),
      topics.pipe(
        Stream.filter((all) => isWaited && all.some((one) => DECIDES.has(typeof one === "string" ? one : one.topic))),
        Stream.map(() => undefined),
      ),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Stream.runForEach(() => Queue.offer(news, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* keepLooking({
    round,
    news: Queue.take(news),
    broken: "It was not looked for threads that wait for their turn",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  return {
    /** Answers whether it waited for its turn: then it never begins by itself, and there is no more to stop. */
    stop: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(id)));
      return (
        thread?.queuedAt !== undefined &&
        (yield* subagents.cancelStart(thread, { state: "stopped", text: "It was stopped before it began." }))
      );
    }),
  };
});
