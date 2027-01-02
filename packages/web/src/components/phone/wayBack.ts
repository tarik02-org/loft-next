import { unsavedHere } from "@loft/client/unsaved/unsaved";
import { closeTop, followOpening } from "@loft/ui/closing";
import type { Way } from "@loft/ui/pages";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { createBrowserHistory } from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";

import { listOf, openedIn } from "#/components/frame/listed.ts";
import { numberOf, stepsOn } from "#/components/frame/steps.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The tab that is in front, on a phone, where it covers the conversation. */
    readonly tab?: string;
    /** Set where the page before it is the same, and only there so that a step back stays in the app. */
    readonly isAgain?: true;
  }
}

export const THREADS_PAGE = "/threads";

/** A page that the browser goes back to. */
interface Stop {
  /** Of the browser's history, as the router counts it. */
  readonly number: number;
  readonly path: string;
  /** The page of the settings that lies over it. */
  readonly section: string | null;
  readonly projectSettings: string | null;
  /** The one thing of a list that lies over it. */
  readonly opened: string | undefined;
  /** What covers the conversation there. */
  readonly tab: string | undefined;
  readonly isAgain: boolean;
}

/** Those of this window that are known since it was loaded, and which of them it is at. */
let stops: ReadonlyArray<Stop> = [];
let at = 0;
const isOfSettings = ({ section }: Stop) => section !== null;

const stopOf = ({ pathname, search, state }: RouterHistory["location"]): Stop => {
  const query = new URLSearchParams(search);
  return {
    number: numberOf(state),
    path: pathname,
    section: query.get("settings") ?? query.get("projectPage") ?? query.get("projectSettings"),
    projectSettings: query.get("projectSettings"),
    opened: openedIn(pathname, query),
    tab: state.tab,
    isAgain: state.isAgain === true,
  };
};

let isSlidByBrowser = false;

/**
 * The history for the router, in which a step back closes what lies over the page of a phone, and the page stays. The
 * browser has gone by then, and is sent forth again. The router does not hear of it: its own way to hold a step makes all
 * others wait, and who asks for the address meanwhile is told the one before. In a wide window what is gone is passed by
 * in the same way.
 */
export function makeHistory(): RouterHistory {
  let isReturning = false;
  /** Set for the step of who was asked for what they have typed. */
  let isLetGo = false;
  /** Whether the person has to be asked first. They are sent forth again until they have answered. */
  const isAsked = (steps: number): boolean => {
    let isAtOnce = true;
    let mayGo = false;
    unsavedHere.leave({
      go: () => {
        if (isAtOnce) {
          mayGo = true;
        } else {
          isLetGo = true;
          window.history.go(-steps);
        }
      },
    });
    isAtOnce = false;
    return !mayGo;
  };
  const hold = (event: PopStateEvent) => {
    if (isReturning) {
      isReturning = false;
      event.stopImmediatePropagation();
      return;
    }
    const steps = numberOf(history.location.state) - numberOf(event.state);
    if (steps > 0 && isPhoneNow() && closeTop()) {
      isReturning = true;
      event.stopImmediatePropagation();
      window.history.go(steps);
      return;
    }
    if (steps !== 0 && !isLetGo && isAsked(steps)) {
      isReturning = true;
      event.stopImmediatePropagation();
      window.history.go(steps);
      return;
    }
    isLetGo = false;
    // An iPhone slides the page itself after a finger has drawn it from the edge.
    isSlidByBrowser = event.hasUAVisualTransition;
    const { pathname, search } = window.location;
    const further = isPhoneNow() ? undefined : stepsOn(history.location, { pathname, search, state: event.state });
    if (further !== undefined) {
      isReturning = numberOf(event.state) + further === numberOf(history.location.state);
      event.stopImmediatePropagation();
      window.history.go(further);
    }
  };
  // Who listens first hears first, so this is before the history is made.
  window.addEventListener("popstate", hold, { capture: true });
  const history = createBrowserHistory();
  return history;
}

/** Where the history is, which the page may not show yet, and the last one that was drawn. */
let here: Stop | undefined;
let drawn: Stop | undefined;
/** Set for a moment by who goes through the history. */
let goneThrough: { readonly way: Way; readonly isSlidByBrowser: boolean } | undefined;

let isBeside = false;
/** To be called before one goes to a page that is beside this one, as those in the bar are. */
export const goBeside = (): void => {
  isBeside = true;
};

/** A thread with its tabs. Going from one to another is a matter of the dock. */
const isOfDock = ({ path }: Stop) => /^\/(?:threads|projects)\/[^/]+$/.test(path);

/** To be asked once for each page that is drawn: from which step of the history to which, and as what it comes. */
export function nextPage(): {
  readonly from: number;
  readonly to: number;
  readonly way: Way | undefined;
  /** Whether it has tabs, which are drawn after it. */
  readonly hasTabs: boolean;
} {
  const [before, now] = [drawn, here];
  const isLeftAlone = isBeside || isSlidByBrowser;
  drawn = now;
  isBeside = false;
  isSlidByBrowser = false;
  if (before === undefined || now === undefined) {
    return { from: 0, to: 0, way: undefined, hasTabs: false };
  }
  const steps = { from: before.number, to: now.number, hasTabs: isOfDock(now) };
  const isSame = before.path === now.path && before.section === now.section;
  // What is sent where a thread is begun flies into that itself.
  const isBegun = before.path === "/" && isOfDock(now);
  if (isLeftAlone || isSame || isBegun || (isOfDock(before) && isOfDock(now) && before.section === now.section)) {
    return { ...steps, way: undefined };
  }
  const isClosed = before.path === now.path && isOfSettings(before) && !isOfSettings(now);
  // In the place of another one comes only what the way back leads to where no history does.
  return { ...steps, way: isClosed || now.number <= before.number ? "out" : "in" };
}

export interface TabInFront {
  readonly id: string;
  readonly isConversation: boolean;
}
/** As what a tab comes to the front; nothing if it does so without a word. */
export function wayOfTab(before: TabInFront, { id, isConversation }: TabInFront): Way | undefined {
  if (goneThrough?.isSlidByBrowser === true) {
    return undefined;
  }
  if (isConversation) {
    return before.isConversation ? undefined : "out";
  }
  return goneThrough?.way ?? ((stepsWithin({ tab: id }) ?? 0) < 0 ? "out" : "in");
}

/** Remembers them, until what it answers is called. */
export function followWayBack(history: RouterHistory): () => void {
  here = stopOf(history.location);
  stops = [here];
  at = 0;
  const unfollowOpening = followOpening(() => {
    if (at === 0 && isPhoneNow()) {
      // A step back from the first page leaves the app, or loads it anew, and cannot be held.
      const { href, state } = history.location;
      history.push(href, { ...state, isAgain: true });
    }
  });
  const unfollow = history.subscribe(({ location, action }) => {
    if (action.type === "PUSH") {
      at += 1;
      isSlidByBrowser = false;
    } else if (action.type !== "REPLACE") {
      at += "index" in action ? action.index : action.type === "BACK" ? -1 : 1;
    }
    if (at === 0 && action.type === "BACK" && stops[1]?.isAgain === true) {
      history.back();
    }
    const stop = stopOf(location);
    if (action.type !== "PUSH" && action.type !== "REPLACE") {
      goneThrough = { way: stop.number < (here?.number ?? 0) ? "out" : "in", isSlidByBrowser };
      window.setTimeout(() => {
        goneThrough = undefined;
      });
    }
    here = stop;
    if (at < 0) {
      // From before it was loaded.
      stops = [stop, ...stops];
      at = 0;
    } else {
      stops = [...stops.slice(0, at), stop, ...(action.type === "PUSH" ? [] : stops.slice(at + 1))];
    }
  });
  return () => {
    unfollowOpening();
    unfollow();
  };
}

export const wasInProjectSettings = (id: string): boolean => stops[at - 1]?.projectSettings === id;

/** Whether the settings were opened over the page that is behind them. */
export const isOpenedOver = (): boolean => {
  const [before, now] = [stops[at - 1], stops[at]];
  return (
    before !== undefined && now !== undefined && isOfSettings(now) && !isOfSettings(before) && before.path === now.path
  );
};

/** Whether one thing of a list was opened over the page that is behind it: that list, or any other. */
export const isListedOver = (): boolean => {
  const [before, now] = [stops[at - 1], stops[at]];
  return (
    before !== undefined &&
    now !== undefined &&
    !isOfSettings(before) &&
    before.opened === undefined &&
    before.path === (listOf(now.path) ?? now.path)
  );
};

/** What has others behind it. A thread, and where one is begun, have none. */
const isList = ({ path }: Stop) =>
  /^\/(?:threads|projects|environments|agents|pages\/[^/]+|tabs\/[^/]+\/[^/]+)$/.test(path);

const stepsTo = (isWanted: (stop: Stop) => boolean): number | undefined => {
  const found = stops.slice(0, at).findLastIndex(isWanted);
  return found === -1 ? undefined : found - at;
};

export const isConnections = (path: string) => path === "/connections" || path === "/connections/";

export const stepsOutOfConnections = () => stepsTo((stop) => !isConnections(stop.path) && !isOfSettings(stop));

/**
 * How many steps back the list is that this page was opened from; nothing where none is known. Threads that one went
 * through since are left out, and so is the page on which this one was begun. Settings, and one thing of a list, lead back
 * to whatever they were opened from.
 */
export function stepsBack(): number | undefined {
  const now = stops[at];
  if (now !== undefined && isOfSettings(now)) {
    return stepsTo(() => true);
  }
  return now !== undefined && listOf(now.path) !== undefined
    ? stepsTo((stop) => stop.path !== now.path)
    : stepsTo((stop) => (isOfSettings(stop) ? stop.path !== now?.path : isList(stop)));
}

/** Whether the page before this one is of the same project: its conversation, or another of its tabs. */
const isWithin = (stop: Stop | undefined): boolean => stop !== undefined && !isOfSettings(stop) && !isList(stop);
export const isOpenedWithin = (): boolean => stops[at]?.tab !== undefined && isWithin(stops[at - 1]);

/** How many steps back this tab is in front, or the conversation at this address; nothing where it is not before this. */
export function stepsWithin(wanted: { readonly tab: string } | { readonly path: string }): number | undefined {
  for (let index = at; isWithin(stops[index]); index -= 1) {
    const stop = stops[index];
    if ("tab" in wanted ? stop?.tab === wanted.tab : stop?.tab === undefined && stop?.path === wanted.path) {
      return index - at;
    }
  }
  return undefined;
}

let within: (() => boolean) | undefined;
/**
 * Has the way back lead somewhere within the page first, until what it answers is called. `go` answers whether it did:
 * who presses twice may be there already.
 */
export function goBackWithin(go: () => boolean): () => void {
  within = go;
  return () => {
    if (within === go) {
      within = undefined;
    }
  };
}
/** Whether it did. */
export const wentWithin = (): boolean => within?.() === true;

/** The same to one of the first pages. */
export const stepsToPage = (page: string): number | undefined =>
  stepsTo((stop) => stop.path === page && !isOfSettings(stop));
