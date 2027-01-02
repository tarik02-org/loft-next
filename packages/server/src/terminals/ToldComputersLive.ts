import { passingOver, throughOutages } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { isNeighborGone } from "../cluster/neighborGone.ts";
import { Changes } from "../changes/Changes.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { Terminals } from "./Terminals.ts";

const isAbout = (news: unknown) => news === "terminals" || news === "computers";

/** Tells people's own computers what runs on each, whenever that is something else. */
export const ToldComputersLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { topics } = yield* Changes;
    const links = yield* ComputerLinks;
    const terminals = yield* Terminals;
    const tell = Effect.flatMap(
      links.present,
      Effect.forEach(
        Effect.fnUntraced(function* (id) {
          const running = yield* terminals.runningIn(id);
          yield* links.tellRunning(
            id,
            running.map(({ title, thread }) => ({ command: title, thread: thread?.title ?? "" })),
          );
        }),
        { discard: true },
      ),
    );
    yield* topics.pipe(
      Stream.filter((all) => all.some(isAbout)),
      Stream.runForEach(() =>
        throughOutages(tell).pipe(
          Effect.catchDefect((defect) =>
            isNeighborGone(defect)
              ? Effect.logDebug("Computers were not told what runs there, as their server is gone")
              : Effect.die(defect),
          ),
          passingOver("Computers were not told what runs there"),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
