import { ask } from "@loft/database/Store";
import { levelIn } from "@loft/domain/Settings";
import type { Work as WorkOfPlugins } from "@loft/plugin/server/Work";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { History } from "../history/History.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import type { ThreadStore } from "../history/ThreadStore.ts";
import { familyOf, makeReadable } from "../threads/readable.ts";
import { countingIn, joined, levelParties } from "../history/Mark.ts";
import { markOf, standingOf } from "./standing.ts";

export const makePluginReach = Effect.fn("makePluginReach")(function* () {
  const ceilings = yield* Ceilings;
  const marks = yield* MarkStore;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const services = yield* Effect.context<Ceilings | History | Projects | Threads | ThreadStore>();
  return {
    reachOf: Effect.fn("Work.reachOf")(function* (call) {
      const caller = yield* Effect.orDie(threads.meta(call.threadId));
      const { projectId } = caller;
      const [own, ofProject] = yield* Effect.all([
        Effect.orDie(projects.settingsOf(caller)),
        Effect.map(Effect.orDie(projects.equipped(projectId)), ({ settings }) => settings),
      ]);
      const ceiling = yield* ceilings.of(call);
      const family = yield* familyOf(projects, projectId);
      const reached = new Set(ceiling === undefined ? [] : (yield* ceiling.projects).map(({ id }) => id));
      const readable = yield* Effect.provideContext(makeReadable(projectId), services);
      return {
        isForOutside: ceiling !== undefined,
        // What only the thread says of itself has to go along, as what is set up may begin in another one.
        standing: yield* standingOf(
          joined([
            countingIn(yield* ask(marks.of(call)), caller.levelChosenAt),
            levelParties([levelIn(own), ...own.agentLevels.map(({ value }) => value)], levelIn(ofProject), {
              threadId: call.threadId,
              at: yield* Clock.currentTimeMillis,
            }),
          ]),
        ),
        standsBehind: (standing) => Effect.flatMap(markOf(standing), (made) => ceilings.hadMade(call, made)),
        hasProject: (id) => ceiling === undefined || id === projectId || reached.has(id),
        hasZone: (id) => ceiling === undefined || ceiling.reachesZone(id),
        threads: Effect.fnUntraced(function* (ids) {
          const found = yield* Effect.forEach(new Set(ids), (id) =>
            // It says that there is none, also where whoever wrote may not read at all.
            Effect.orElseSucceed(readable.thread(id, call), () => undefined),
          );
          return new Set(
            found.flatMap((thread) => (thread === undefined || !family.has(thread.projectId) ? [] : [thread.id])),
          );
        }),
      };
    }),
  } satisfies Partial<WorkOfPlugins["Service"]>;
});
