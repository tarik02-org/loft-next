import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { makeMarks, rangesInText } from "@loft/ui/findRanges";
import { unfoldAround } from "@loft/ui/linePlaces";
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";

import { useFindBar, useLooking, useRedrawing } from "./find.ts";

const pageIn = (root: Element | null) => root?.querySelector("[data-anchored-scroll]") ?? undefined;

interface OnPage {
  readonly range: Range;
  /** The `data-anchor` of the row it is in. */
  readonly anchor: string;
  /** Which one of all texts on the page it is in, from 0 on. */
  readonly text: number;
}
const NONE: ReadonlyArray<OnPage> = [];

const textsIn = (page: Element) => [...page.querySelectorAll("[data-find='']")];

function look(page: Element, phrase: string): ReadonlyArray<OnPage> {
  return textsIn(page).flatMap((element, text) => {
    return rangesInText(element, [phrase]).map((range) => {
      const row = range.startContainer.parentElement?.closest<HTMLElement>("[data-anchor]");
      return { range, anchor: row?.dataset["anchor"] ?? "", text };
    });
  });
}

/** All that match in the texts of a page, which are in elements with `data-find`. */
function makeMatches(root: RefObject<HTMLElement | null>, phrase: string) {
  let found = NONE;
  return {
    get: () => found,
    subscribe: (onChange: () => void) => {
      const page = pageIn(root.current);
      if (phrase === "" || page === undefined) {
        return () => undefined;
      }
      const lookAgain = () => {
        found = look(page, phrase);
        onChange();
      };
      lookAgain();
      // It may be another text by now, and code gets its colors later, in other nodes.
      const observer = new MutationObserver(lookAgain);
      observer.observe(page, { childList: true, characterData: true, subtree: true });
      return () => {
        observer.disconnect();
      };
    },
  };
}

/** Looks through a page as it is drawn: what it shows is not what is written. Nothing is looked for without a phrase. */
export function useMatchesOnPage(root: RefObject<HTMLElement | null>, phrase: string): ReadonlyArray<OnPage> {
  // Subscribed to again only for other words.
  const { get, subscribe } = useMemo(() => makeMatches(root, phrase), [root, phrase]);
  return useSyncExternalStore(subscribe, get);
}

interface FindOptions {
  /** What it looks through: "Find in the issue". */
  readonly label: string;
  /** What its `AnchoredScroll` is in, with `data-find-marks`. */
  readonly root: RefObject<HTMLElement | null>;
  readonly scroll: RefObject<AnchoredScrollHandle | null>;
  /** Whether the page is not there, or another one in its place. */
  readonly isOff?: boolean;
}

/** Looks for words on a page that is drawn as a whole, with the keys that do it in a thread. */
export function useFindOnPage({ label, root, scroll, isOff = false }: FindOptions) {
  /** By the number among all that match. */
  const looking = useLooking<number>(() => {
    const page = pageIn(root.current);
    if (page === undefined) {
      return 0;
    }
    const top = page.getBoundingClientRect().top;
    return textsIn(page).findIndex((element) => {
      const { bottom, height } = element.getBoundingClientRect();
      return height > 0 && bottom > top;
    });
  });
  const [marks] = useState(makeMarks);
  const { phrase, chosen, from } = looking;
  const matches = useMatchesOnPage(root, isOff ? "" : phrase);
  const number =
    chosen?.phrase === phrase
      ? Math.min(chosen.one, matches.length - 1)
      : Math.max(
          0,
          matches.findIndex(({ text }) => text >= from),
        );
  const current = matches[number];

  const reached = useRef<string>(undefined);
  const [unfolded, setUnfolded] = useState(0);
  const key = current === undefined ? undefined : `${phrase} ${number} ${chosen?.step ?? 0} ${unfolded}`;
  const reach = useEffectEvent(() => {
    if (current === undefined || key === reached.current) {
      return;
    }
    if (unfoldAround(current.range)) {
      // It has its place only then.
      window.requestAnimationFrame(() => {
        setUnfolded((times) => times + 1);
      });
      return;
    }
    if (scroll.current?.show(current.range) === true) {
      reached.current = key;
    }
  });
  useLayoutEffect(() => {
    if (key !== undefined) {
      reach();
    }
  }, [key]);
  useRedrawing({
    root,
    isOn: matches.length > 0,
    draw: () => {
      marks.draw(
        matches.map(({ range }) => range),
        current?.range,
      );
    },
    onSize: reach,
    onEnd: marks.clear,
  });

  const start = () => {
    reached.current = undefined;
    looking.start();
  };
  return {
    start: isOff ? undefined : start,
    /** Whether somebody looks for something, also in what is folded. */
    isLooking: looking.isOpen && !isOff,
    bar: useFindBar(looking, {
      label,
      phrase,
      total: phrase === "" ? undefined : matches.length,
      number: current === undefined ? undefined : number,
      at: current?.text,
      beside: (by) => (number + by + matches.length) % matches.length,
      start: isOff ? undefined : start,
    }),
  };
}
