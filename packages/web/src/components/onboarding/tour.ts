import { makeSpotlightPlace } from "@loft/ui/spotlightPlace";
import type { SpotlightPlace } from "@loft/ui/spotlightPlace";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ComponentType } from "react";
import { createStore } from "zustand";

import type { Spot } from "#/components/onboarding/spots.ts";
import { isDrawn } from "#/start/drawn.ts";

export type Answer = "next" | "back" | "leave";

/** One place that a tour goes to. */
export interface Stop<Id extends string = string> {
  readonly id: Id;
  readonly title: string;
  readonly body: string;
  /** Under the words. */
  readonly Picture?: ComponentType;
  /** What is said in their place while the person is busy with it. */
  readonly Busy?: ComponentType;
  readonly isOptional?: boolean;
  /** Gets there. */
  readonly go: Effect.Effect<void>;
  /** Whether that opens a page, which may be drawn in several steps. */
  readonly opensPage?: boolean;
  readonly spot: Spot;
  readonly side?: "top" | "right" | "bottom" | "left";
  /** Whether it is in the settings, which lie over the page and take all keys and presses. */
  readonly isInSettings?: boolean;
  /**
   * Whether the person is still at what it asks for, which may lead them on to other pages. The tour waits for them there,
   * and is over once they are somewhere else. Without it, it is over as soon as they see no more of what is pointed at.
   */
  readonly isAt?: () => boolean;
  /** Whether the person has done it, and it goes on by itself as soon as what came of it is there. */
  readonly isGoingOn?: () => boolean;
  /** Whether the person is to write there. */
  readonly leavesFocus?: boolean;
  /** Comes to its end once the person has done what it speaks of. */
  readonly done?: Effect.Effect<unknown>;
}

/** What is to be drawn of a tour. */
export interface Shown {
  readonly stop: Stop;
  readonly place: number;
  readonly count: number;
  /** What the way back is called; none before the first stop, if nothing is before the tour. */
  readonly back: string | undefined;
  /** Nothing on the way there, and nothing if it is away while the person is busy. */
  readonly target: HTMLElement | undefined;
  /** The person is busy, with what the stop asks for or with what asks for them: nothing is to lie over that. */
  readonly isAside: boolean;
  readonly isGoingOn: boolean;
  /** Where the one before was drawn, which goes on from there. */
  readonly drawnAt: SpotlightPlace;
  readonly answer: (answer: Answer) => void;
}
export const shownNow = createStore<{ readonly shown: Shown | undefined }>(() => ({ shown: undefined }));
export const hide = Effect.sync(() => {
  shownNow.setState({ shown: undefined });
});

/** The code of its page may have to be loaded first. */
const COMES_WITHIN = "20 seconds";
/** Whoever is elsewhere for so long has gone there, and has not only looked. */
const COMES_BACK_WITHIN = "1 second";
/** What is drawn anew is back by then. */
const BLINK = "200 millis";
/** So often a page that was opened has to look the same before it counts as being there. */
const FRAMES_AT_REST = 4;

/** A page in the background is not drawn, and a tour goes on there too. */
const nextFrame = Effect.callback<void>((resume) => {
  const frame = window.requestAnimationFrame(() => {
    resume(Effect.void);
  });
  return Effect.sync(() => {
    window.cancelAnimationFrame(frame);
  });
}).pipe(Effect.timeoutOption("100 millis"));

/** Until somebody has seen what was changed just now. */
const drawn = Effect.andThen(nextFrame, nextFrame);

export const until = Effect.fnUntraced(function* (isSo: () => boolean) {
  while (!isSo()) {
    yield* nextFrame;
  }
});

/** Whether an element is moved, with what it is in or with all of the page. What goes on without an end moves nothing. */
const isMoved = (element: Element): boolean =>
  document.documentElement.getAnimations({ subtree: true }).some(({ playState, effect }) => {
    if (playState !== "running" || !(effect instanceof KeyframeEffect) || effect.getTiming().iterations === Infinity) {
      return false;
    }
    return effect.pseudoElement === null
      ? effect.target?.contains(element) === true
      : effect.pseudoElement.startsWith("::view-transition");
  });

/** Settings are a dialog too, and lie under what a stop in them opens. */
const isCovered = (target: Element): boolean =>
  [...document.querySelectorAll('[data-slot="dialog-popup"][data-open]')].some(
    (one) => !one.contains(target) && one.checkVisibility(),
  );

/** Whether what is open is there, and not only the place for it: the settings lie over the page. */
const isPageDrawn = (): boolean => {
  const page = document.querySelector("[data-by-address]") ?? document.querySelector("main");
  return page !== null && isDrawn(page);
};

type Find = Spot["find"];

/** What is pointed at and where that is, unless it is still to come or on its way. */
function look(find: Find) {
  const element = find();
  if (element === undefined || element.querySelector("[data-coming]") !== null || isMoved(element)) {
    return undefined;
  }
  const { x, y, width, height } = element.getBoundingClientRect();
  return { element, at: [x, y, width, height].join(" ") };
}

/** What is pointed at, once all of it is there and it stands still. */
const comesToRest = Effect.fn("comesToRest")(function* (find: Find, opensPage = false) {
  let last = look(find);
  let same = 0;
  while (last === undefined || same < (opensPage ? FRAMES_AT_REST : 0)) {
    yield* nextFrame;
    const now = look(find);
    same = now !== undefined && now.element === last?.element && now.at === last.at ? same + 1 : 0;
    last = now;
  }
  last.element.scrollIntoView({ block: "nearest" });
  return last.element;
});

interface Visit extends Pick<Shown, "place" | "count" | "back" | "drawnAt"> {
  readonly isThere: boolean;
  /** What needs the person, if anything can while this is gone through. */
  readonly needs: () => ReadonlyArray<string>;
}

/** Shows a stop until it is answered, done or left. What it points at may be drawn anew meanwhile. */
const visit = Effect.fn("visit")(function* (stop: Stop, { isThere, needs, ...where }: Visit) {
  const answered = yield* Deferred.make<Answer>();
  const isNeeded = () => needs().length > 0;
  const isGoingOn = () => stop.isGoingOn?.() === true;
  const isAt = () => isGoingOn() || (stop.isAt ?? isNeeded)();
  const find = () => (isNeeded() || isGoingOn() || stop.isAt?.() === false ? undefined : stop.spot.find());
  const rests = comesToRest(find, stop.opensPage);

  const show = (target: HTMLElement | undefined, isBusy = false) => {
    const { shown } = shownNow.getState();
    const isOver = isGoingOn();
    const isAside = isBusy && !isOver;
    if (shown?.stop === stop && shown.target === target && shown.isAside === isAside && shown.isGoingOn === isOver) {
      return;
    }
    shownNow.setState({
      shown: {
        ...where,
        stop,
        target,
        isAside,
        isGoingOn: isOver,
        answer: (given) => {
          Deferred.doneUnsafe(answered, Effect.succeed(given));
        },
      },
    });
  };

  /** What was open there when they left may be there again, in the place of what is pointed at. */
  const isElse =
    stop.isAt === undefined
      ? Effect.never
      : until(() => stop.isAt?.() === true && isPageDrawn()).pipe(Effect.andThen(Effect.sleep(COMES_BACK_WITHIN)));
  const isWithout = Effect.raceFirst(isElse, until(isNeeded));
  /** The words answer the press at once: with a target that is there already, and else before anything is opened. */
  const arrive = Effect.gen(function* () {
    const there = stop.opensPage === true ? undefined : look(find);
    if (there !== undefined) {
      show(there.element);
    } else if (shownNow.getState().shown !== undefined) {
      show(undefined);
      yield* drawn;
    }
    if (!isThere) {
      yield* stop.go;
    }
    return yield* Effect.timeoutOption(Effect.raceFirst(rests, Effect.as(isWithout, undefined)), COMES_WITHIN);
  });

  const goesAway = Effect.gen(function* () {
    let back: Option.Option<void> = Option.some(undefined);
    while (Option.isSome(back)) {
      yield* until(() => !isAt());
      back = yield* Effect.timeoutOption(until(isAt), COMES_BACK_WITHIN);
    }
  });
  const waits = until(() => {
    if (isAt()) {
      show(undefined, true);
    } else {
      shownNow.setState({ shown: undefined });
    }
    return false;
  });
  const follow = Effect.fnUntraced(function* (first: HTMLElement | undefined) {
    let target = first;
    for (;;) {
      const pointedAt = target;
      if (pointedAt !== undefined) {
        yield* until(() => {
          const isGone = find() !== pointedAt;
          if (!isGone) {
            show(pointedAt, isCovered(pointedAt));
          }
          return isGone;
        });
        if (isGoingOn()) {
          show(undefined);
        }
        target = Option.getOrUndefined(yield* Effect.timeoutOption(rests, BLINK));
      }
      target ??= yield* Effect.raceFirst(rests, Effect.as(Effect.raceFirst(goesAway, waits), undefined));
      if (target === undefined) {
        return "leave" as const;
      }
    }
  });
  const stay = Effect.gen(function* () {
    const first = yield* arrive;
    return Option.isNone(first)
      ? ("missing" as const)
      : yield* Effect.raceFirst(follow(first.value), Effect.as(stop.done ?? Effect.never, "next" as const));
  });
  return yield* Effect.raceFirst(Deferred.await(answered), stay);
});

/** What comes before this tour and after it, if they are one to the person. */
export interface Joined {
  readonly stopsBefore: number;
  readonly drawnAt: SpotlightPlace;
}

interface Tour<Id extends string> {
  /** Those that there are now: a plugin may bring one or take it away. */
  readonly stops: () => ReadonlyArray<Stop<Id>>;
  /** Where to begin; from the start if that is none of them. */
  readonly from?: string;
  /** Whether the person is there already. */
  readonly isThere?: boolean;
  /** What is before it, to go back to. */
  readonly before?: string;
  readonly joined?: Joined;
  /** How many stops are to come after these. */
  readonly stopsAfter?: number;
  /** What needs the person, by any names. Whoever goes on all the same has seen it. */
  readonly needs?: () => ReadonlyArray<string>;
  readonly onStop?: (id: Id) => void;
}

const nothing = (): ReadonlyArray<string> => [];

/**
 * Goes from stop to stop, past those that cannot be found. Answers how it ended: back before the first one, too. The last
 * one stays to be seen, for what comes after it.
 */
export const runTour = Effect.fn("runTour")(function* <Id extends string>({
  stops,
  from,
  isThere = false,
  before,
  joined,
  stopsAfter = 0,
  needs = nothing,
  onStop,
}: Tour<Id>) {
  const placeOf = (wanted: string | undefined) => stops().findIndex(({ id }) => id === wanted);
  const { stopsBefore, drawnAt } = joined ?? { stopsBefore: 0, drawnAt: makeSpotlightPlace() };
  const seen = new Set<string>();
  let isBegun = false;
  let place = Math.max(0, placeOf(from));
  let step = 1;
  for (let stop = stops()[place]; stop !== undefined; stop = stops()[place]) {
    onStop?.(stop.id);
    const end = yield* visit(stop, {
      isThere: isThere && !isBegun,
      needs: () => needs().filter((one) => !seen.has(one)),
      place: stopsBefore + place,
      count: stopsBefore + stops().length + stopsAfter,
      back: place === 0 ? before : "Back",
      drawnAt,
    });
    isBegun = true;
    if (end === "leave") {
      return "left" as const;
    }
    if (end !== "missing") {
      for (const one of needs()) {
        seen.add(one);
      }
      step = end === "back" ? -1 : 1;
    }
    const now = placeOf(stop.id);
    place = (now === -1 ? place : now) + step;
  }
  return place < 0 ? ("before" as const) : ("done" as const);
});
