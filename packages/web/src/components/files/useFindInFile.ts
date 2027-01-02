import { firstFrom, matchesIn } from "@loft/client/files/findInText";
import type { Match } from "@loft/client/files/findInText";
import { useFindBar, useLooking, useRedrawing } from "@loft/plugin/kit/find";
import { useMatchesOnPage } from "@loft/plugin/kit/useFindOnPage";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { makeMarks, rangesIn } from "@loft/ui/findRanges";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { unfoldAround } from "@loft/ui/linePlaces";

/** Lines beside those in sight that are marked too, for the next moment of scrolling. */
const AROUND = 60;
const LEAST_LINE_HEIGHT = 10;

interface FindOptions {
  /** The text as it is in the file; none where there is no text. */
  readonly code: string | undefined;
  /** Whether it is drawn as a text to read, and not line by line. */
  readonly isRead?: boolean;
  readonly root: RefObject<HTMLElement | null>;
  readonly scroll: RefObject<AnchoredScrollHandle | null>;
}

export const lineIn = (root: Element | null, line: number) => root?.querySelector(`[data-anchor="${line}"]`) ?? null;

/** Looks for words in the text of a file, with the keys that do it in a thread. */
export function useFindInFile({ code, isRead = false, root, scroll }: FindOptions) {
  const firstLine = () => Number(scroll.current?.firstInSight() ?? 1);
  /** By the number among all that match. */
  const looking = useLooking<number>(firstLine);
  const [marks] = useState(makeMarks);

  const { phrase, chosen, from } = looking;
  const read = useMatchesOnPage(root, code === undefined || !isRead ? "" : phrase);
  const matches: ReadonlyArray<Match> =
    code === undefined || phrase === ""
      ? []
      : isRead
        ? read.map(({ anchor }, nth) => ({ line: Number(anchor === "" ? 1 : anchor), nth }))
        : matchesIn(code, phrase);
  const number = chosen?.phrase === phrase ? Math.min(chosen.one, matches.length - 1) : firstFrom(matches, from);
  const current = matches[number];

  const drawn = useRef<{ readonly read: typeof read; readonly number: number }>(undefined);
  const draw = () => {
    if (isRead) {
      // All of it is on the page, and a scroll changes nothing.
      if (drawn.current?.read !== read || drawn.current.number !== number) {
        marks.draw(
          read.map(({ range }) => range),
          read[number]?.range,
        );
        drawn.current = { read, number };
      }
      return;
    }
    const top = firstLine();
    const height = root.current?.clientHeight ?? 0;
    // A letter may be in all of a long file.
    const near = matches.filter(
      ({ line, nth }) => nth === 0 && line > top - AROUND && line < top + height / LEAST_LINE_HEIGHT + AROUND,
    );
    const inLine = (line: number) => {
      const row = lineIn(root.current, line);
      return row === null ? [] : rangesIn(row, [phrase]);
    };
    marks.draw(
      near.flatMap(({ line }) => inLine(line)),
      current === undefined ? undefined : inLine(current.line)[current.nth],
    );
  };
  const key = current === undefined ? undefined : `${phrase} ${current.line} ${current.nth} ${chosen?.step ?? 0}`;
  const reach = useEffectEvent(() => {
    const range = isRead ? read[number]?.range : undefined;
    if (range !== undefined) {
      unfoldAround(range);
      scroll.current?.show(range);
      return;
    }
    const row = current === undefined ? null : lineIn(root.current, current.line);
    if (row !== null && current !== undefined) {
      scroll.current?.show(rangesIn(row, [phrase])[current.nth] ?? row);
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
    draw,
    onEnd: () => {
      marks.clear();
      drawn.current = undefined;
    },
  });

  const start = () => {
    looking.start();
  };
  return {
    start,
    bar: useFindBar(looking, {
      label: "Find in the file",
      phrase,
      total: phrase === "" ? undefined : matches.length,
      number: current === undefined ? undefined : number,
      at: current?.line,
      beside: (by) => (number + by + matches.length) % matches.length,
      start: code === undefined ? undefined : start,
    }),
  };
}
