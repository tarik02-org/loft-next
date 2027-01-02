import { makeCourse } from "#/motion/course.ts";
import type { Course, Values } from "#/motion/course.ts";
import { motionOf } from "#/motion/foldMotion.ts";
import { isCalm } from "#/page/appearance.ts";

/** `shut` is from 0 to 1: how far the shade has closed over the target that was left. */
export type RingAt = Values<"left" | "top" | "right" | "bottom" | "shut">;

interface Timing {
  readonly duration: number;
  readonly easing: string;
}

/** Where a spotlight is, for the next one that goes on from there: on the page and in a dialog there is one each. */
export interface SpotlightPlace {
  readonly ring: Course<keyof RingAt>;
  readonly words: Course<"x" | "y">;
  /** How it goes from one target to the next; nothing if it is to be there at once. */
  readonly timing: () => Timing | undefined;
}

/** A little longer than what folds, as it goes further. */
const LONGER = 1.5;

export function makeSpotlightPlace(): SpotlightPlace {
  // Asked once: in the middle of a change the browser would work out all styles for the answer.
  const { duration, easing } = motionOf(document.documentElement);
  return {
    ring: makeCourse(),
    words: makeCourse(),
    timing: () => (isCalm() || duration === 0 ? undefined : { duration: duration * LONGER, easing }),
  };
}
