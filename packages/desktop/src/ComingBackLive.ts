import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow, WindowEvent, WindowOptions } from "./electron/ElectronWindow.ts";
import { explain, explainedBy, OTHER_SERVER, RELOAD } from "./explanation.ts";

/** So often in a row a page that has died is loaded again. */
const MOST = 3;
/** A page that has not died for so long is well, and the next time is the first again. */
const WELL = Duration.toMillis("1 minute");

/** The windows, in which a page that has died comes back. */
export const makeComingBack = Effect.fn("makeComingBack")(function* () {
  const windows = yield* ElectronWindow;

  const open = Effect.fnUntraced(function* (options: WindowOptions) {
    const { otherServer } = options;
    const deaths = yield* Ref.make({ inRow: 0, last: 0 });

    const comeBack = Effect.fnUntraced(function* (address: string, window: OpenWindow) {
      const now = yield* Clock.currentTimeMillis;
      const { inRow } = yield* Ref.updateAndGet(deaths, (before) => ({
        inRow: now - before.last < WELL ? before.inRow + 1 : 1,
        last: now,
      }));
      if (inRow <= MOST) {
        yield* window.reload;
        return;
      }
      // Where not even the explanation lives, another one would not either.
      if (explainedBy(address) !== undefined) {
        return;
      }
      yield* window.load(explain(address, otherServer !== undefined));
      // Nothing would tell the person that this window does not notify them any more.
      if (yield* window.isPutAway) {
        yield* window.bringUp;
      }
    });

    /** What a link of the explanation does. Any other page may have written the same one. */
    const follow = Effect.fnUntraced(function* (event: WindowEvent & { _tag: "HeldBack" }, window: OpenWindow) {
      const isExplained = explainedBy(yield* window.address) !== undefined;
      if (isExplained && event.address === RELOAD) {
        yield* window.reload;
      } else if (isExplained && event.address === OTHER_SERVER) {
        yield* otherServer ?? Effect.void;
      } else {
        yield* options.hear(event, window);
      }
    });

    return yield* windows.open({
      ...options,
      hear: (event, window) =>
        event._tag === "Died"
          ? comeBack(event.address, window)
          : event._tag === "HeldBack"
            ? follow(event, window)
            : options.hear(event, window),
    });
  });

  const { hearFront, canShow, screens } = windows;

  return ElectronWindow.of({ open, hearFront, canShow, screens });
});

export const ComingBackLive = Layer.effect(ElectronWindow, makeComingBack());
