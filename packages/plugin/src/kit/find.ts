import type { FindBarProps } from "@loft/ui/FindBar";
import { onResize } from "@loft/ui/onResize";
import { useIsLong } from "@loft/ui/useIsLong";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";
import { useContext, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { useOffers } from "../client/Command.ts";
import { useView } from "../client/view.tsx";
import { TabHereContext } from "../host/clientContexts.ts";

// What a tab with a find bar needs, whatever it looks through: first `useLooking`, which says what is looked for, and
// then, with what was found, `useFindBar`. `useRedrawing` keeps the marks over what is on the page.

/**
 * What somebody looks for, and what they went to. `whereNow` says where they are, as a number that grows from the first
 * to the last: from there on it is looked for first.
 */
export function useLooking<One>(whereNow: () => number) {
  const [words, setWords] = useView("find", Schema.String, "");
  const [asked, setAsked] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [from, setFrom] = useState(0);
  /** One that a person went to, with the times they did: to go to the same one again scrolls there again. */
  const [chosen, setChosen] = useState<{ readonly phrase: string; readonly one: One; readonly step: number }>();
  const returnTo = useRef<Element>(null);
  const typed = SearchWords.phrase(useDeferredValue(words));
  return {
    /** Nothing while nobody looks for something. */
    phrase: isOpen ? typed : "",
    words,
    asked,
    isOpen,
    from,
    chosen,
    /** With `isAnew` as if it was not open. */
    start: (isAnew = false) => {
      if (!isOpen || isAnew) {
        returnTo.current = isOpen ? returnTo.current : document.activeElement;
        setFrom(whereNow());
        setChosen(undefined);
        setIsOpen(true);
      }
      setAsked((times) => times + 1);
    },
    end: () => {
      setIsOpen(false);
    },
    /** Answers whether what had it has it again: it may be gone, or nothing had it. */
    giveFocusBack: (): boolean => {
      const { current: before } = returnTo;
      if (!(before instanceof HTMLElement) || before === document.body || !before.isConnected) {
        return false;
      }
      before.focus({ preventScroll: true });
      return document.activeElement === before;
    },
    write: (next: string, at: number | undefined) => {
      setFrom(at ?? from);
      setWords(next);
    },
    choose: (phrase: string, one: One | undefined) => {
      setChosen(one === undefined ? undefined : { phrase, one, step: (chosen?.step ?? 0) + 1 });
    },
  };
}

interface Found<One> {
  readonly label?: string;
  /** What these were found by. */
  readonly phrase: string;
  /** How many there are; nothing while that is not known. */
  readonly total: number | undefined;
  /** Which one is the current one, from 0 on. */
  readonly number: number | undefined;
  /** Where that is, as `whereNow` says it. */
  readonly at: number | undefined;
  readonly error?: string | undefined;
  /** What is on its way: an answer about other words than `phrase`, or more of what is looked through or gone to. */
  readonly waitsFor?: "answer" | "more" | undefined;
  /** What could not be looked through, in words. */
  readonly lacks?: string | undefined;
  /** The one after the current one, or before it. */
  readonly beside: (by: 1 | -1) => One | undefined;
  /** Nothing where there is nothing to look through. */
  readonly start: (() => void) | undefined;
  /** Before it is closed by hand. */
  readonly onClose?: () => void;
}

/** The bar and its commands, for what `useLooking` says. Nothing while it is not open. */
export function useFindBar<One>(
  looking: ReturnType<typeof useLooking<One>>,
  { label, phrase, total, number, at, error, waitsFor, lacks, beside, start, onClose }: Found<One>,
): FindBarProps | undefined {
  const tab = useContext(TabHereContext);
  const isWaiting = waitsFor !== undefined;
  const isSearching = useIsLong(isWaiting) && isWaiting;
  const step = (by: 1 | -1) => {
    // The first of the new ones is shown as they come, and nobody has seen that yet.
    if (waitsFor !== "answer") {
      looking.choose(phrase, beside(by));
    }
  };
  const stepBy = (by: 1 | -1) =>
    total === undefined || total === 0
      ? undefined
      : () => {
          step(by);
        };
  useOffers(
    { "thread.find": start, "thread.findNext": stepBy(1), "thread.findPrevious": stepBy(-1) },
    // In any other tab, the browser's own search is of more use.
    { when: () => tab?.isActive() ?? true },
  );
  return looking.isOpen && start !== undefined
    ? {
        ...(label === undefined ? {} : { label }),
        words: looking.words,
        asked: looking.asked,
        count: total === undefined ? undefined : { current: number === undefined ? 0 : number + 1, total },
        isSearching,
        lacks,
        error,
        onChange: (next) => {
          looking.write(next, at);
        },
        onStep: isSearching && waitsFor === "answer" ? undefined : step,
        onClose: () => {
          onClose?.();
          looking.end();
          if (!looking.giveFocusBack()) {
            tab?.focus();
          }
        },
      }
    : undefined;
}

/** For a page that has a field of its own to search it: the key of the find bar goes there. Answers what does so. */
export function useFindField(field: RefObject<HTMLInputElement | null>): () => void {
  const tab = useContext(TabHereContext);
  const start = () => {
    field.current?.focus();
    field.current?.select();
  };
  useOffers({ "thread.find": start }, { when: () => tab?.isActive() ?? true });
  return start;
}

interface RedrawingOptions {
  readonly root: RefObject<HTMLElement | null>;
  readonly isOn: boolean;
  readonly draw: () => void;
  /** Before that, at once, when there is another size: a tab that comes to the front has one only then. */
  readonly onSize?: () => void;
  readonly onEnd: () => void;
}

/** Draws what lies over the page, and again when there is something else on it or in sight. */
export function useRedrawing({ root, isOn, draw, onSize, onEnd }: RedrawingOptions): void {
  const drawNow = useEffectEvent(draw);
  const tellSize = useEffectEvent(() => onSize?.());
  const end = useEffectEvent(onEnd);
  useLayoutEffect(() => {
    if (isOn) {
      drawNow();
    }
  });
  useEffect(() => {
    const element = root.current;
    if (element === null || !isOn) {
      return undefined;
    }
    let frame: number | undefined;
    const drawSoon = () => {
      frame ??= window.requestAnimationFrame(() => {
        frame = undefined;
        drawNow();
      });
    };
    // What is written, unfolded or colored later has other nodes.
    const observer = new MutationObserver(drawSoon);
    observer.observe(element, {
      attributeFilter: ["data-partial"],
      childList: true,
      characterData: true,
      subtree: true,
    });
    // Scrolling is told only to what scrolls, and to those around it before that.
    element.addEventListener("scroll", drawSoon, { capture: true, passive: true });
    const stopSizes = onResize([element], () => {
      tellSize();
      drawSoon();
    });
    return () => {
      element.removeEventListener("scroll", drawSoon, { capture: true });
      observer.disconnect();
      stopSizes();
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
      }
      end();
    };
  }, [isOn, root]);
}
