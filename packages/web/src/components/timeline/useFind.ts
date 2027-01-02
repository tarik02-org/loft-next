import { usePhraseInThread } from "@loft/client/queries/search";
import type { Request } from "@loft/domain/Request";
import type { ItemPlace, Match } from "@loft/domain/Search";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import type { useViewSet } from "@loft/plugin/client/view";
import { MARKED_MILLISECONDS, useWanted } from "@loft/plugin/client/wanted";
import { useFindBar, useLooking, useRedrawing } from "@loft/plugin/kit/find";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { isAnswer, makeMarks, quotesInRow, rangesIn } from "@loft/ui/findRanges";
import { useIsLong } from "@loft/ui/useIsLong";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

import { useOpened } from "@loft/client/conversation/useOpened";
import { wantedInThread } from "@loft/client/thread/wanted";
import type { WantedInThread } from "@loft/client/thread/wanted";
import {
  anchorOf,
  firstFrom,
  leaveBeside,
  numberOf,
  occurrenceAt,
  openingsFor,
  positionOf,
  toldBeside,
  totalOf,
} from "@loft/client/thread/find";
import type { Occurrence } from "@loft/client/thread/find";
import { useThreadView } from "@loft/client/thread/openThread";
import type { OpenThread } from "@loft/client/thread/openThread";
import { gapAt } from "@loft/client/thread/threadView";

const NONE: ReadonlySet<string> = new Set();
const NO_MATCHES: ReadonlyArray<Match> = [];
const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };

/** What to bring into sight, as soon as it is on the page. */
interface Goal {
  /** The same for as long as it is about the same. */
  readonly key: string | WantedInThread;
  readonly place: ItemPlace;
  readonly nth: number;
  readonly ranges: (row: Element) => ReadonlyArray<Range>;
}

/** What a search or a reference has led to, in its row. */
function wantedIn(row: Element, { words, quote }: WantedInThread): ReadonlyArray<Range> {
  if (quote === undefined) {
    return rangesIn(row, words);
  }
  const all = quotesInRow(row, quote.words, (element) => isAnswer(element) === quote.isAnswer);
  const found = all[quote.nth] ?? all[0];
  return found === undefined ? [] : [found];
}

interface FindOptions {
  /** What somebody has opened. */
  readonly kept: ReturnType<typeof useViewSet>;
  readonly threadId: Thread.ThreadId;
  readonly thread: OpenThread;
  readonly turns: ReadonlyArray<Thread.Turn>;
  readonly running: boolean;
  readonly subagents: ReadonlyArray<Thread.Thread>;
  readonly requests: ReadonlyArray<Request>;
  readonly look: ThreadLook;
  readonly scroll: RefObject<AnchoredScrollHandle | null>;
  /** What the rows are in. */
  readonly root: RefObject<HTMLElement | null>;
}

/** All that shows an item: what it told other agents stands with what those asked. */
const partsOf = (root: Element, id: string | undefined): ReadonlyArray<Element> =>
  [id, toldBeside(id)].flatMap((one) =>
    one === undefined ? [] : Array.from(root.querySelectorAll(`[data-anchor="${CSS.escape(one)}"]`)),
  );

/**
 * What is open in a thread, with what is found in it: a phrase, or what a search over all threads led to. The server
 * says in which places a phrase is. The page reads the thread back to them, and opens, scrolls to and marks them.
 */
export function useFind({
  kept,
  threadId,
  thread,
  turns,
  running,
  subagents,
  requests,
  look,
  scroll,
  root,
}: FindOptions) {
  const looking = useLooking<Occurrence>(() => positionOf(turns, scroll.current?.firstInSight() ?? ""));
  const reached = useRef<Goal["key"]>(undefined);
  const [marks] = useState(makeMarks);
  const wanted = useWanted(wantedInThread, threadId);

  const isSearching = looking.phrase !== "";
  const settled = useSettledDown(looking.phrase);
  // With the next letter nobody waits for the words before it any more.
  const asked = settled === looking.phrase ? settled : "";
  const { data, error } = usePhraseInThread(threadId, asked, turns.at(-1)?.items.at(-1)?.position ?? 0);
  const matches = !isSearching || data === undefined ? NO_MATCHES : data.matches;
  const phrase = data?.phrase ?? "";
  const isAsking = isSearching && error === null && phrase !== looking.phrase;
  const isAskingLong = useIsLong(isAsking) && isAsking;
  const { chosen } = looking;
  const isChosen = chosen?.phrase === phrase && numberOf(matches, chosen.one) !== undefined;
  const current = isChosen ? chosen.one : firstFrom(matches, looking.from);
  const number = current === undefined ? undefined : numberOf(matches, current);

  const gaps = useThreadView(thread, (view) => view.gaps);
  const later = useThreadView(thread, (view) => view.later);
  // By hand: the compiler cannot tell that what takes it leaves it as it is, and would remember nothing that comes of it.
  const input = useMemo(
    () => ({
      turns,
      gaps,
      later,
      live: NOTHING_LIVE,
      running,
      children: subagents,
      requests,
      look,
      expanded: kept.names,
    }),
    [turns, gaps, later, running, subagents, requests, look, kept.names],
  );
  const goal: Goal | undefined =
    wanted !== undefined
      ? { key: wanted, place: wanted.place, nth: 0, ranges: (row) => wantedIn(row, wanted) }
      : current !== undefined
        ? {
            key: JSON.stringify([phrase, current.place, current.nth, isChosen ? chosen.step : 0]),
            place: current.place,
            nth: current.nth,
            ranges: (row) => rangesIn(row, [phrase]),
          }
        : undefined;
  const goalId = goal === undefined ? undefined : anchorOf(input, goal.place);
  // Only while it is shown: what was opened for the one before folds again.
  const goalPosition = goal?.place.position ?? 0;
  const openings = goalId === undefined ? NONE : openingsFor(input, goalId, goalPosition);
  // One that is further up is read first, and again where the thread begins anew meanwhile: the gap is another one then.
  const goalGap = gapAt({ gaps }, goalPosition);
  const goalKey = goal?.key;
  useEffect(() => {
    if (goalPosition > 0 && goalGap !== undefined) {
      thread.goTo(goalPosition);
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- gone to again, it is asked for again if that failed
  }, [thread, goalPosition, goalGap, goalKey]);

  /** The elements that have some. */
  const matching = new Set([
    ...matches.flatMap(({ place }) => {
      const id = anchorOf(input, place);
      return [id, toldBeside(id)];
    }),
    ...leaveBeside(requests, matches),
  ]);
  const open = useOpened(kept, openings, goalKey);

  const draw = () => {
    const rows = root.current;
    if (rows === null) {
      return;
    }
    if (wanted !== undefined) {
      const parts = reached.current === wanted ? partsOf(rows, goalId) : [];
      marks.draw(parts.flatMap((row) => wantedIn(row, wanted)));
      return;
    }
    if (isAskingLong) {
      // They are those of other words than the bar has by now.
      marks.clear();
      return;
    }
    // Only about what is in sight: a letter may be in all of a long thread, a hundred thousand times.
    const height = rows.clientHeight;
    const top = rows.getBoundingClientRect().top;
    const seen = [...rows.querySelectorAll<HTMLElement>("[data-anchor]")].flatMap((row) => {
      const rect = row.getBoundingClientRect();
      const isNear = rect.bottom > top - height && rect.top < top + 2 * height;
      return isNear ? [[row.dataset["anchor"], row] as const] : [];
    });
    const all = seen.flatMap(([id, row]) => (matching.has(id ?? "") ? rangesIn(row, [phrase]) : []));
    const found = partsOf(rows, goalId).flatMap((row) => rangesIn(row, [phrase]));
    marks.draw(all, found[current?.nth ?? 0]);
  };

  const endShowing = useEffectEvent((shown: WantedInThread) => {
    if (wanted === shown) {
      open.keepAll();
      looking.end();
      wantedInThread.done(threadId, shown);
    }
  });
  /** It may take some renders until the row is there, and a tab in the back waits until it is in front. */
  const reach = () => {
    const parts = root.current === null ? [] : partsOf(root.current, goalId);
    const [row] = parts;
    if (goal === undefined || reached.current === goal.key || row === undefined) {
      return;
    }
    if (parts.some((one) => one.closest("[data-partial]") !== null || one.querySelector("[data-partial]") !== null)) {
      // The words may be in what is not here yet.
      return;
    }
    if (scroll.current?.show(parts.flatMap(goal.ranges)[goal.nth] ?? row) !== true) {
      return;
    }
    reached.current = goal.key;
    if (wanted !== undefined) {
      row.animate(
        [
          { backgroundColor: "color-mix(in oklab, var(--foreground) 12%, transparent)" },
          { backgroundColor: "transparent" },
        ],
        { duration: MARKED_MILLISECONDS, easing: "ease-in" },
      );
      window.setTimeout(() => {
        endShowing(wanted);
      }, MARKED_MILLISECONDS);
    }
  };
  // The rows come only then, also where a search or a link has opened the thread.
  const isRead = useThreadView(thread, ({ branchId }) => branchId !== undefined);
  useRedrawing({
    root,
    isOn: isRead && (isSearching || wanted !== undefined),
    draw: () => {
      reach();
      draw();
    },
    onSize: reach,
    onEnd: marks.clear,
  });

  return {
    open,
    /** The ID of what is to be brought into sight. */
    goal: goalId,
    bar: useFindBar(looking, {
      phrase,
      total: isSearching && data !== undefined ? totalOf(matches) : undefined,
      number,
      at: current?.place.position,
      error: isSearching ? error?.message : undefined,
      waitsFor: isAsking ? "answer" : isSearching && goalPosition > 0 && goalGap !== undefined ? "more" : undefined,
      beside: (by) => occurrenceAt(matches, number === undefined ? 0 : number + by),
      start: () => {
        if (wanted !== undefined) {
          open.keepAll();
          wantedInThread.done(threadId, wanted);
        }
        if (!looking.isOpen || wanted !== undefined) {
          reached.current = undefined;
        }
        looking.start(wanted !== undefined);
      },
      onClose: open.keepAll,
    }),
  };
}
