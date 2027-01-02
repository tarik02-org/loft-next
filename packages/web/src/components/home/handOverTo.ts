import type { Sent } from "@loft/client/message/sent";
import type { OpenThreads } from "@loft/client/thread/OpenThreads";
import type { Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { RefObject } from "react";

import { inPlace } from "#/components/home/Leaving.tsx";

/** The longest that the page waits to be left once its thread is opened. */
const LONGEST_LEAVE = "3 seconds";

interface HandOverOptions {
  readonly sent: Sent;
  /** Empty once somebody has left the page. */
  readonly field: RefObject<HTMLElement | null>;
  readonly isWithoutTabs: boolean;
  readonly threads: OpenThreads["Service"];
  /** What the page calls as it goes. */
  readonly onGone: RefObject<(() => void) | undefined>;
  readonly onStarted: (thread: Thread, onOpen: () => void) => Effect.Effect<void>;
  /** Keeps how the page looks, for the thread to go on from. */
  readonly leave: () => void;
  /** Has what was written since go on in the field of the thread, and calls `onThere` once it is there. */
  readonly writeOn: (onThere: () => void) => void;
}

/** Shows a thread that was started in place of the page that it was started from. */
export const handOverTo = Effect.fnUntraced(function* (
  started: Thread,
  { sent, field, isWithoutTabs, threads, onGone, onStarted, leave, writeOn }: HandOverOptions,
) {
  yield* inPlace(sent, field.current);
  yield* threads.ahead(started.id);
  const isLeft = field.current === null;
  if (isWithoutTabs && !isLeft) {
    const gone = Promise.withResolvers<void>();
    const written = Promise.withResolvers<void>();
    let isOpened = false;
    onGone.current = () => {
      if (isOpened) {
        leave();
      }
      writeOn(written.resolve);
      gone.resolve();
    };
    yield* onStarted(started, () => {
      isOpened = true;
    });
    const left = yield* Effect.timeoutOption(
      Effect.promise(() => gone.promise),
      LONGEST_LEAVE,
    );
    if (Option.isSome(left)) {
      // The draft has it until then, and goes after this.
      yield* Effect.promise(() => written.promise);
    }
    return;
  }
  if (!isLeft) {
    yield* Effect.timeoutOption(threads.readyAhead(started.id) ?? Effect.void, LONGEST_LEAVE);
    leave();
  }
  yield* Effect.callback<void>((resume) => {
    writeOn(() => {
      resume(Effect.void);
    });
  });
  yield* onStarted(started, () => undefined);
});
