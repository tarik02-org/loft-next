import { throughOutages } from "@loft/database/statements";
import type { Change, News } from "@loft/domain/Change";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import type { HeldThreads } from "../history/ThreadStore.ts";
import { Threads } from "./Threads.ts";

/** What decides of a level, in all places. */
const DECIDES: ReadonlySet<Change> = new Set(["agents", "settings", "presets", "zones", "policies", "projects"]);

export const heldBy = (news: ReadonlyArray<News>): HeldThreads | undefined => {
  if (news.some((one) => typeof one === "string" && DECIDES.has(one))) {
    return { _tag: "All" };
  }
  const ids = news.flatMap((one) => (typeof one !== "string" && one.topic === "projects" ? one.ids : []));
  return ids.length === 0 ? undefined : { _tag: "Projects", ids };
};

/** Follows what places say of levels with what is written down for servers that know no agents. */
export const HeldLevelsLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const threads = yield* Threads;
    const { topics } = yield* Changes;
    yield* topics.pipe(
      Stream.runForEach((news) => {
        const held = heldBy(news);
        return held === undefined ? Effect.void : threads.holdLevels(held).pipe(throughOutages);
      }),
      Effect.forkScoped,
    );
  }),
);
