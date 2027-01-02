import { Caller } from "@loft/plugin/server/Caller";
import { place } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Told } from "@loft/plugin/server/Told";
import type { At, PlacedText } from "@loft/plugin/server/Told";
import * as Effect from "effect/Effect";

import type { MemoryLine, MemoryScope } from "../Memory.ts";
import { Memories } from "./Memories.ts";
import { isChosen, memoryPrompt } from "./prompt.ts";

/** Nothing for one that applies everywhere. */
const placeOf = (scope: MemoryScope): ReadonlyArray<string> => {
  switch (scope._tag) {
    case "Global":
      return [];
    case "Zone":
      return [place.zone(scope.zoneId)];
    case "Project":
      return [place.project(scope.projectId)];
    case "Repository":
      return [place.repository(scope.repository)];
    case "Environment":
      return [place.environment(scope.environmentId)];
  }
};
const placesOf = (memories: ReadonlyArray<MemoryLine>) => [...new Set(memories.flatMap(({ scope }) => placeOf(scope)))];

/** What agents are told of memory: how to use it, and which there are where they work. */
export const context = Told.addMade(
  Effect.gen(function* () {
    const memories = yield* Memories;
    const threads = yield* Threads;

    const tellAt = Effect.fnUntraced(function* ({
      where,
      isForOutside,
    }: At): Effect.fn.Return<PlacedText, never, Caller> {
      if (isForOutside) {
        return { text: memoryPrompt(null, where), about: [] };
      }
      const all = yield* memories.find("", where);
      const { threadId } = yield* Caller;
      // The first message alone, which stays: by the last one it would be another list each time.
      const said = isChosen(all, where)
        ? yield* Effect.orElseSucceed(threads.said(threadId, 0), () => undefined)
        : undefined;

      return {
        text: memoryPrompt(all, where, said?.first),
        about: placesOf(all),
        // What this thread remembered itself it knows.
        news: placesOf(all.filter((memory) => memory.threadId !== threadId)),
      };
    });
    return [{ id: "list", title: "Memory", when: "place", tellAt }];
  }),
);
