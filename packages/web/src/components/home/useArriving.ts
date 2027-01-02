import { leftFor, useLeftFor } from "@loft/client/drafts/leftFor";
import type { ThreadId } from "@loft/domain/Thread";
import { isCalm } from "@loft/ui/appearance";
import { LONGER, takeOver } from "@loft/ui/flight";
import { motionOf } from "@loft/ui/foldMotion";
import { useIsSeen } from "@loft/ui/here";
import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

import type { ComposerProps } from "#/components/composer/Composer.tsx";
import { fieldOf } from "#/components/home/Leaving.tsx";

/** What the page before did not have: the head of a thread and its side. */
const COMES = [
  [".dv-tabs-and-actions-container, [data-thread-head]", "0 -0.5rem"],
  ["[data-thread-side]", "0.5rem 0"],
] as const;

function bringIn(dock: Element) {
  if (isCalm()) {
    return;
  }
  for (const [what, from] of COMES) {
    for (const part of dock.querySelectorAll(what)) {
      const { duration, easing } = motionOf(part);
      part.animate({ opacity: [0, 1], translate: [from, "0 0"] }, { duration: duration * LONGER, easing });
    }
  }
}

/** A dock lays out its tabs in the frame after they are made. Nothing in them can have the focus before. */
const LAID_OUT = 2;
const LAST_TRY = 20;

const isFocusLost = () => document.activeElement === document.body;

interface Arriving {
  readonly field: RefObject<HTMLElement | null>;
  readonly composer: RefObject<Parameters<Extract<ComposerProps["ref"], (handle: never) => unknown>>[0]>;
}

/** Has a thread go on from the page that started it: with the message and the field where they were seen last, with what was written since, and with the focus. */
export function useArriving(threadId: ThreadId, { field, composer }: Arriving): void {
  const isSeen = useIsSeen();
  const [wasBehind] = useState(!isSeen);
  const left = useLeftFor(threadId);
  useLayoutEffect(() => {
    if (!isSeen || left === undefined) {
      return;
    }
    const dock = field.current?.closest("[data-dock]");
    const message = dock?.querySelector<HTMLElement>("[data-anchor]:has([data-part])");
    if (wasBehind && message) {
      takeOver(left.sent.id, message, true);
    }
    if (left.isFromPage && dock) {
      bringIn(dock);
    }
    leftFor.arrive(threadId);
    const goOn = (frame: number) => {
      if (field.current === null) {
        return;
      }
      if (frame === (wasBehind ? 0 : LAID_OUT)) {
        takeOver(fieldOf(left.sent), field.current, true);
      }
      if (left.hasFocus && isFocusLost()) {
        composer.current?.focusNow();
        composer.current?.focus("end");
      }
      if (frame < LAID_OUT || (left.hasFocus && isFocusLost() && frame < LAST_TRY)) {
        window.requestAnimationFrame(() => {
          goOn(frame + 1);
        });
      }
    };
    // The text is in the field by then, which is as high as it was, and no key has come in between.
    window.queueMicrotask(() => {
      goOn(0);
    });
  }, [threadId, isSeen, left, wasBehind, field, composer]);
}
