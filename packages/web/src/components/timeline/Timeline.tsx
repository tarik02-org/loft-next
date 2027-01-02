import { useViewRef } from "@loft/plugin/client/view";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { Fold } from "@loft/ui/Fold";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { FOLDING, FOLD_END, FOLD_START, easeHeight, foldAtOnce, growSoftly } from "@loft/ui/foldMotion";
import { useIsSeen } from "@loft/ui/here";
import type { Kept } from "@loft/ui/kept";
import { onResize } from "@loft/ui/onResize";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { ChevronDownIcon } from "lucide-react";
import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref, RefObject } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";

import { Answered, RequestInTimeline } from "#/components/requests/RequestInTimeline.tsx";
import { PanelContext } from "#/dock/panel.ts";
import { CONVERSATION } from "#/dock/selectingIn.ts";
import { ChangedFiles } from "#/components/timeline/ChangedFiles.tsx";
import { CredentialsCard } from "#/components/timeline/CredentialsCard.tsx";
import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { GapRoom } from "#/components/timeline/gaps.tsx";
import { useRows } from "@loft/client/conversation/useRows";
import type { RowsOptions } from "@loft/client/conversation/useRows";
import { makeRooms, pitchOf, sharedAmong, wantedOf } from "@loft/client/timeline/gapRooms";
import type { Rooms } from "@loft/client/timeline/gapRooms";
import { idsIn, openIn } from "@loft/client/timeline/openNames";
import { HandoverRow } from "#/components/timeline/HandoverRow.tsx";
import { LiveWork, Thinking } from "#/components/timeline/LiveRows.tsx";
import { isWaitedFor } from "#/components/timeline/WaitingLine.tsx";
import { AssistantMessage, UserMessage } from "#/components/timeline/Messages.tsx";
import { Interrupted, Note, RunError } from "#/components/timeline/NoteRows.tsx";
import { NewsRow, Took } from "#/components/timeline/NewsRow.tsx";
import { PluginRow, Told } from "#/components/timeline/PluginRow.tsx";
import { Report, Subagents } from "#/components/timeline/SubagentRows.tsx";
import { TurnFold, Working } from "#/components/timeline/TurnFold.tsx";
import { WokenRow } from "#/components/timeline/WokenRow.tsx";
import { WorkGroup, WorkToggle } from "#/components/timeline/WorkGroup.tsx";
import { WorkRow } from "#/components/timeline/WorkRow.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { makeFolds } from "@loft/client/timeline/folds";
import type { Part } from "@loft/client/timeline/folds";
import type { Gone } from "@loft/client/timeline/names";
import {
  NEAR,
  ROW,
  SOON,
  farRows,
  makeNearRows,
  probableHeight,
  rowsAmong,
  rowsBetween,
} from "#/components/timeline/nearRows.ts";
import type { NearRows } from "#/components/timeline/nearRows.ts";
import { land, takeOver } from "@loft/ui/flight";
import { positionOf, startOf } from "@loft/client/thread/find";
import { readText, useThreadId } from "@loft/client/thread/longParts";
import { gapAt } from "@loft/client/thread/threadView";
import type { OpenThread } from "@loft/client/thread/openThread";
import { goesOnNow, isWork } from "@loft/client/timeline/row";
import { isAmong } from "@loft/client/timeline/rowsAbout";
import { MARKED, useMark } from "#/components/view/viewHere.ts";
import type { Row, RowOf, WorkKind } from "@loft/client/timeline/row";

/** How long somebody stays in a gap before what is there is read, in milliseconds. */
const STAYS = 150;

/** The name in the view of the position from which on a thread is opened. */
export const START = "scroll/start";

interface RowsProps extends RowsOptions {
  /** What somebody wants to go to, by its ID. */
  readonly goal: string | undefined;
}

interface TimelineProps extends RowsProps {
  /** Whether that is as this device had it. Then all is where it would be, and nothing says that it goes on now. */
  readonly isStill: boolean;
  /** Lies over it. */
  readonly bar: ReactNode;
  /** Lies beside it, at its left edge. */
  readonly outline: ReactNode;
  readonly root: Ref<HTMLDivElement>;
  readonly handle: Ref<AnchoredScrollHandle>;
  /** Whether something at its end waits for the person that they do not see: what says so leads there. */
  readonly hasMissed: boolean;
}

/** Where a person was, together with how far back the thread has to be read to show that. */
function useKeptPlace(thread: OpenThread): Kept<Anchor | undefined> {
  const place = useViewRef("scroll", Anchor);
  const start = useViewRef(START, Schema.Finite);
  // By hand: with another one the scroller begins anew, from where it was left.
  return useMemo(
    () => ({
      read: place.read,
      write: (anchor) => {
        const { turns } = thread.view.getState();
        const at = startOf(turns, anchor);
        place.write(anchor);
        start.write(at);
        // What is still being written has no position, and is behind all that do.
        thread.stayAt(at ?? (anchor?._tag === "Row" ? turns.at(-1)?.items.at(-1)?.position : undefined));
      },
    }),
    [thread, place, start],
  );
}

/** A thread's messages and work. */
export function Timeline({ isStill, bar, outline, root, handle, hasMissed, ...rows }: TimelineProps) {
  const { thread } = rows;
  const [atEnd, setAtEnd] = useState(true);
  const [near] = useState(makeNearRows);
  const threadId = useThreadId();
  const shownRef = useRef<ReadonlyMap<string, Row>>(new Map());
  const [pitch, setPitch] = useState<number>();
  /**
   * Where somebody has scrolled to in a gap, until that is read: a position, and how far below what is there. Nothing in
   * sight could be held then. And what waits for them to stay there.
   */
  const goal = useRef<{ readonly place: number; readonly below: number; readonly scrolled?: number }>(undefined);
  const [rooms] = useState(makeRooms);
  /** Where the last row was that was first in sight, and how high all was: the rooms give what comes beside them. */
  const steady = useRef<{ readonly id: string; readonly top: number; readonly height: number }>(undefined);
  const staying = useRef<number>(undefined);
  const scroll = useRef<AnchoredScrollHandle>(null);
  const content = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    handle,
    () => ({
      toEnd: (isAtOnce) => scroll.current?.toEnd(isAtOnce),
      settle: () => scroll.current?.settle(),
      stay: () => scroll.current?.stay(),
      toStart: () => scroll.current?.toStart(),
      show: (target) => scroll.current?.show(target) === true,
      goBy: (by, held, part) => scroll.current?.goBy(by, held, part),
      showTop: (target, below) => scroll.current?.showTop(target, below) === true,
      firstInSight: () => scroll.current?.firstInSight(),
    }),
    [],
  );

  useEffect(() => thread.onPlaceGone(() => scroll.current?.toEnd(true)), [thread]);

  /** Fills the rows that are near by now. They get their heights, which may bring others near. */
  const look = useCallback(() => {
    const inner = content.current;
    const outer = inner?.closest("[data-anchored-scroll]");
    if (inner === null || outer === undefined || outer === null || outer.clientHeight === 0) {
      return;
    }
    const { top, bottom, height } = outer.getBoundingClientRect();
    const all = [...inner.getElementsByClassName(ROW)];
    const view = thread.view.getState();
    const topIn = (element: Element) => element.getBoundingClientRect().top - inner.getBoundingClientRect().top;
    const steadyRow = () =>
      all.find((one) => one instanceof HTMLElement && one.dataset["anchor"] === steady.current?.id);
    const keepSteady = () => {
      const before = steady.current;
      const row = steadyRow();
      if (before === undefined || row === undefined || pitch === undefined) {
        return;
      }
      const at = topIn(row);
      const above = at - before.top;
      const below = inner.getBoundingClientRect().height - before.height - above;
      const found = [...inner.querySelectorAll<HTMLElement>("[data-gap]")].flatMap((element) => {
        const gap = shownRef.current.get(element.dataset["gap"] ?? "");
        const room = { high: element.getBoundingClientRect().height, isAbove: topIn(element) < at };
        return gap?.kind === "gap" ? [{ ...room, gap }] : [];
      });
      /** The rooms on one side of it are lower by what the rest there has become higher. */
      const without = (higher: number, isAbove: boolean) => {
        const side = found.filter((room) => room.isAbove === isAbove);
        const left = side.reduce((sum, { high }) => sum + high, 0) - higher;
        return sharedAmong(
          side.map(({ gap }) => gap),
          left,
          pitch,
        );
      };
      const heights = new Map([...without(above, true), ...without(below, false)]);
      if (found.some(({ gap, high }) => Math.abs((heights.get(gap.id) ?? high) - high) >= 1)) {
        flushSync(() => {
          rooms.setState(heights, true);
        });
        scroll.current?.settle();
      }
    };
    if (goal.current !== undefined && gapAt(view, goal.current.place) === undefined) {
      const { place, below, scrolled } = goal.current;
      goal.current = undefined;
      const row = [...shownRef.current.values()].find(
        ({ id, kind }) => kind !== "gap" && positionOf(view.turns, id) >= place,
      );
      const element = all.find((one) => one instanceof HTMLElement && one.dataset["anchor"] === row?.id);
      if (row !== undefined && element !== undefined) {
        scroll.current?.showTop(element, below);
        if (steady.current !== undefined) {
          // The scrollbar stays where they have brought it.
          const moved = scrolled === undefined ? 0 : outer.scrollTop - scrolled;
          steady.current = { ...steady.current, id: row.id, top: topIn(element) - moved };
        }
      }
    }
    // While something unfolds, its rows lie over those that are to follow them, so they are in no order.
    const fold = inner.querySelector(`[${FOLDING}]`);
    const between = fold === null ? rowsBetween : rowsAmong;
    // The first frame is not to wait for more than what the motion shows; the rest is filled at its end.
    const above = fold === null ? NEAR : 0;
    const below = fold === null ? NEAR : fold.matches("[data-fold='folding']") ? 1 : 0;
    if (fold === null) {
      keepSteady();
    }
    const find = () => between(all, top - above * height, bottom + below * height);
    let found = find();
    const fill = () =>
      near.add(found.flatMap((row) => (row instanceof HTMLElement ? [row.dataset["anchor"] ?? ""] : [])));
    // Each time there are fewer; a row that is not as high as it seemed is only one that was filled too early.
    for (let times = 0; times < 5; times += 1) {
      if (!flushSync(fill)) {
        break;
      }
      scroll.current?.settle();
      found = find();
    }
    for (const row of fold === null ? rowsBetween(all, top - SOON * height, bottom + SOON * height) : []) {
      const answer = shownRef.current.get(row instanceof HTMLElement ? (row.dataset["anchor"] ?? "") : "");
      if (answer?.kind === "assistant" && answer.item !== undefined) {
        readText(threadId, answer.item);
      }
    }
    const [inSight] = found;
    if (inSight instanceof HTMLElement) {
      const id = inSight.dataset["anchor"] ?? "";
      thread.moveTo(() => positionOf(thread.view.getState().turns, id));
    }
    if (fold !== null) {
      return;
    }
    const gaps = [...inner.querySelectorAll<HTMLElement>("[data-gap]")];
    if (all.length > 0 && pitch === undefined) {
      const missing = gaps.reduce((sum, room) => sum + room.offsetHeight, 0);
      setPitch(pitchOf(view, inner.offsetHeight - missing));
    }
    keepSteady();
    const far = farRows(inner, top, bottom);
    if (far.size > 0) {
      flushSync(() => {
        near.letGo(far);
      });
      scroll.current?.settle();
    }
    const [seen] = rowsBetween(all, top, bottom);
    const held = seen ?? steadyRow();
    if (pitch !== undefined && held instanceof HTMLElement) {
      const id = held.dataset["anchor"] ?? "";
      steady.current = { id, top: topIn(held), height: inner.getBoundingClientRect().height };
    }
    window.clearTimeout(staying.current);
    const isSeen = seen !== undefined;
    if (isSeen) {
      goal.current = undefined;
    }
    for (const room of gaps) {
      const row = shownRef.current.get(room.dataset["gap"] ?? "");
      const place = room.getBoundingClientRect();
      const at = row?.kind === "gap" ? wantedOf(row.gap, place, { top, bottom, near: NEAR * height }) : undefined;
      if (row?.kind !== "gap" || at === undefined) {
        continue;
      }
      const { gap } = row;
      if (typeof at !== "number") {
        if (at === "beginning" && !isSeen) {
          goal.current = { place: gap.after + 1, below: Math.max(0, top - place.top) };
        }
        thread.fill(gap, at);
        return;
      }
      // Not each place that somebody only passes.
      staying.current = window.setTimeout(() => {
        goal.current = { place: at, below: 0, scrolled: outer.scrollTop };
        thread.fill(gap, at);
      }, STAYS);
    }
  }, [near, thread, threadId, pitch, rooms]);
  // After the scroller has put things where they belong, and before anything is drawn.
  useLayoutEffect(() => {
    window.queueMicrotask(look);
  });
  useEffect(() => {
    const inner = content.current;
    const outer = inner?.closest("[data-anchored-scroll]");
    if (inner === null || outer === undefined || outer === null) {
      return undefined;
    }
    // Not as a property: it would be told before the scroller knows of it, and that would put things back.
    outer.addEventListener("scroll", look, { passive: true });
    // What unfolds has all that will be in sight from its first frame on.
    let folding = 0;
    const onFoldStart = () => {
      folding += 1;
    };
    const onFoldEnd = () => {
      folding = Math.max(0, folding - 1);
      look();
    };
    outer.addEventListener(FOLD_START, onFoldStart);
    outer.addEventListener(FOLD_END, onFoldEnd);
    const stop = onResize([inner, outer], () => {
      if (folding === 0) {
        look();
      }
    });
    return () => {
      window.clearTimeout(staying.current);
      outer.removeEventListener("scroll", look);
      outer.removeEventListener(FOLD_START, onFoldStart);
      outer.removeEventListener(FOLD_END, onFoldEnd);
      stop();
    };
  }, [look]);

  return (
    <div
      ref={root}
      className={cn("group/timeline relative min-h-0 flex-1", isStill && "**:data-now:invisible")}
      data-find-marks=""
      {...CONVERSATION}
    >
      {/* Below what lies over the top. */}
      {bar !== null && <div className="absolute inset-x-0 top-[var(--over-top,0px)] z-30">{bar}</div>}
      {/* On a phone its scrollbar goes under what lies over its ends, as it does itself. */}
      <div className="isolate h-full">
        <AnchoredScroll
          data-beside-glance=""
          kept={useKeptPlace(thread)}
          follow="end"
          isOpening={() => !thread.isUpToDate()}
          onEnd={setAtEnd}
          handle={scroll}
          className="[container-type:size] h-full scroll-pt-(--over-top) scroll-pb-(--over-bottom) overflow-x-hidden overflow-y-auto overscroll-y-contain ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))]"
          // Room for the bar over the first row, which cannot be scrolled down from under it.
          contentClassName={cn(
            "mx-auto max-w-(--chat-content-max-width) pb-[calc(--spacing(8)+var(--over-bottom,0px))]",
            bar === null
              ? "pt-[calc(--spacing(4)+var(--over-top,0px))]"
              : "pt-[calc(--spacing(16)+var(--over-top,0px))]",
          )}
        >
          <div ref={content}>
            <Rows {...rows} isAtEnd={atEnd} near={near} pitch={pitch} rooms={rooms} shownRef={shownRef} />
          </div>
        </AnchoredScroll>
      </div>
      {outline}
      {!atEnd && !hasMissed && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--over-bottom,0px)+var(--waits-line,0px))] z-30 flex justify-center py-1.5 pe-(--glance-inset,0px)">
          <Button className="pointer-events-auto" size="xs" variant="glass" onClick={() => scroll.current?.toEnd()}>
            <ChevronDownIcon className="size-3.5" />
            Scroll to end
          </Button>
        </div>
      )}
    </div>
  );
}

/** How many rows on each side of what somebody goes to are filled first, so that nothing moves once it is there. */
const BESIDE = 12;

/** By itself, so that a long thread is not drawn again for each letter that is typed in its find bar. */
const Rows = memo(function Rows({
  isAtEnd,
  near,
  pitch,
  rooms,
  shownRef,
  goal,
  ...options
}: RowsProps & {
  readonly isAtEnd: boolean;
  readonly near: NearRows;
  /** How high the room for an item is that is not here. */
  readonly pitch: number | undefined;
  readonly rooms: Rooms;
  readonly shownRef: RefObject<ReadonlyMap<string, Row>>;
}) {
  const { toggle } = useContext(TimelineContext).open;
  const panel = useContext(PanelContext);
  const isShown = useIsSeen();
  const drawn = useRows(options, toggle, () => isShown && panel?.api.isVisible !== false && !document.hidden);
  const { rows } = drawn;
  useLayoutEffect(() => {
    shownRef.current = new Map(rows.map((row) => [row.id, row]));
    const index = goal === undefined ? -1 : rows.findIndex((row) => idsIn(row).includes(goal));
    if (index !== -1) {
      near.add(rows.slice(Math.max(0, index - BESIDE), index + BESIDE).map(({ id }) => id));
    }
  });
  // Before anything folds: where somebody goes to is there at once, with all that opens for it.
  useInsertionEffect(foldAtOnce, [goal]);
  return (
    <DrawnRows
      {...drawn}
      near={near}
      isAtEnd={isAtEnd}
      drawGap={(row) => <GapRoom key={row.id} row={row} pitch={pitch} rooms={rooms} />}
    />
  );
});

interface DrawnRowsProps extends ReturnType<typeof useRows> {
  readonly near: NearRows;
  /** Whether somebody is at the end, and sees what goes there. */
  readonly isAtEnd: boolean;
  readonly drawGap?: (row: RowOf<"gap">) => ReactNode;
}

const TimelineFold = memo(Fold);

/** Rows with all that they do as they come, change and go. */
export function DrawnRows({ rows, open, nameOf, arriving, gone, near, isAtEnd, drawGap }: DrawnRowsProps) {
  const [foldsOf] = useState(makeFolds);
  const openOf = openIn(open);
  const drawGone = ({ name, row }: Gone): ReactNode => (
    <Fold key={`${name}:gone`} open={false} leaving={isAtEnd ? drawRow(row, name, undefined) : undefined}>
      {null}
    </Fold>
  );
  const drawRow = (row: Row, name: string, next: Row | undefined): ReactNode => (
    <RowPlace
      key={name}
      row={row}
      was={name === row.id ? undefined : name.replace(/#\d+$/, "")}
      near={near}
      open={openOf(row)}
      continues={isWork(row) && isWork(next)}
      isAbove={next !== undefined}
      arrives={arriving.has(name)}
    />
  );
  const draw = (part: Part): ReactNode =>
    part.kind === "fold" ? (
      <TimelineFold
        key={part.id}
        open={part.parts.length > 0}
        leaving={part.leaving?.map(draw)}
        className={part.isWithin === true ? "ps-6 *:last:pb-3" : undefined}
      >
        {part.parts.length === 0 ? null : part.parts.map(draw)}
      </TimelineFold>
    ) : part.row.kind === "gap" ? (
      drawGap?.(part.row)
    ) : (
      drawRow(part.row, nameOf(part.row.id), part.next)
    );
  return foldsOf(rows).flatMap((part) => {
    const name = part.kind === "row" ? nameOf(part.row.id) : part.id;
    const left = gone.get(name);
    return left === undefined
      ? [draw(part)]
      : [draw(part), <Fragment key={`${name}:after`}>{left.map(drawGone)}</Fragment>];
  });
}

/** How long, in milliseconds, an answer may still get higher that nothing more is written in. */
const ENDS = 1000;

/** A row, or the room for it while it is far away. It is drawn again only if it, or what is open in it, is another. */
const RowPlace = memo(function RowPlace({
  row,
  was,
  near,
  open,
  continues,
  isAbove,
  arrives,
}: {
  readonly row: Row;
  /** The ID that it went by while it was live. */
  readonly was: string | undefined;
  readonly near: NearRows;
  /** The names that are open in it, a line each. */
  readonly open: string;
  readonly continues: boolean;
  /** Whether something stands below it. */
  readonly isAbove: boolean;
  /** Whether it is new, and to be seen to come. */
  readonly arrives: boolean;
}) {
  const known = useStore(near.store, (rows) => rows.get(row.id));
  const isNearNow = known === "filled";
  // Also when it gets another ID, as it is stored. What is not stored yet is seen from its first frame on.
  const [isNear, setIsNear] = useState(
    isNearNow ||
      arrives ||
      row.kind === "request" ||
      ((row.kind === "user" || row.kind === "note") && row.item === undefined),
  );
  if (known !== undefined && isNearNow !== isNear) {
    setIsNear(isNearNow);
  }
  const element = useRef<HTMLDivElement>(null);
  const [firstId] = useState(was ?? row.id);
  const [goesOn] = useState(() => row.kind === "thinking" && isWaitedFor(row.asked));
  useLayoutEffect(() => {
    const place = element.current;
    return place === null || !isNear || row.kind !== "user"
      ? undefined
      : (land(firstId, place) ?? takeOver(firstId, place));
  }, [firstId, isNear, row.kind]);
  const drawn = useRef<{ readonly row: Row; readonly height: number }>(undefined);
  const isLive = goesOnNow(row);
  useLayoutEffect(() => {
    const place = element.current;
    if (place === null || !isNear) {
      return;
    }
    const before = drawn.current;
    const from = before?.row === row ? undefined : before;
    if (from === undefined && before !== undefined) {
      return;
    }
    const inner = place.firstElementChild;
    const height = inner instanceof HTMLElement ? inner.offsetHeight : place.offsetHeight;
    drawn.current = { row, height };
    const isOther = from !== undefined && goesOnNow(from.row) && (from.row.kind !== row.kind || from.height !== height);
    if (from === undefined ? arrives && !goesOn : isOther) {
      // What goes on now only says something else then, and is there all the time.
      easeHeight(place, from?.height ?? 0, {
        fades:
          row.kind !== "user" &&
          (!goesOnNow(row) ||
            from === undefined ||
            (from.row.kind === "thinking" && from.row.icon === "brain" && row.kind === "work-live")),
        isByItself: true,
      });
    }
  }, [row, isNear, arrives, goesOn]);
  // What goes on now gets other heights by itself. It goes on from the one that was seen last.
  useLayoutEffect(() => {
    const place = element.current;
    return place === null || !isLive || !isNear
      ? undefined
      : onResize([place], () => {
          if (drawn.current !== undefined) {
            drawn.current = { ...drawn.current, height: place.offsetHeight };
          }
        });
  }, [isLive, isNear]);
  const isWritten = isAbove && row.kind === "assistant" && row.streaming !== false;
  useLayoutEffect(() => {
    const place = element.current;
    const inner = place?.firstElementChild;
    if (!isWritten || !isNear || place === null || !(inner instanceof HTMLElement)) {
      return undefined;
    }
    const stop = growSoftly(place, inner);
    // What stands under it comes only as it is over.
    return () => {
      window.setTimeout(stop, ENDS);
    };
  }, [isWritten, isNear]);
  const actions = useContext(TimelineContext);
  const mark = useMark((ids) => isAmong(row, ids));
  const names = new Set(open.split("\n"));
  const own = { ...actions, open: { has: (name: string) => names.has(name), toggle: actions.open.toggle } };
  return isNear ? (
    <div ref={element} data-anchor={row.id} data-anchor-was={was} data-mark={mark} className={cn(ROW, MARKED)}>
      <TimelineContext value={own}>
        <TimelineRow row={row} continues={continues} />
      </TimelineContext>
    </div>
  ) : (
    <div
      data-anchor={row.id}
      data-anchor-was={was}
      className={ROW}
      data-partial=""
      style={{ height: typeof known === "number" ? known : probableHeight(row) }}
    />
  );
});

/** The room below a row goes as what unfolds under it does. */
const LOGGED = "transition-[padding] duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none";

/** A card that waits for an answer, and the line that is left of it. */
function Asked({ row, continues }: { readonly row: RowOf<"request" | "answered">; readonly continues: boolean }) {
  return (
    <>
      {/* Over the card: under it there may be no room in sight, and only what is in sight unfolds softly. */}
      <Fold open={row.kind === "answered"}>
        {row.kind === "answered" && (
          <div className={cn(LOGGED, continues ? "pb-0" : "pb-2")}>
            <Answered row={row} />
          </div>
        )}
      </Fold>
      <Fold open={row.kind === "request"}>
        {row.kind === "request" && (
          <div className="pb-4">
            <RequestInTimeline request={row.request} by={row.by} />
          </div>
        )}
      </Fold>
    </>
  );
}

/** What a row shows. */
export function TimelineRow({ row, continues }: { readonly row: Row; readonly continues: boolean }) {
  if (row.kind === "request" || row.kind === "answered") {
    return <Asked row={row} continues={continues} />;
  }
  if (isWork(row)) {
    return (
      <div className={cn(LOGGED, continues ? "pb-0" : roomBelow(row))}>
        <WorkContent row={row} />
      </div>
    );
  }
  switch (row.kind) {
    case "user":
      return (
        <div className={row.steer ? "pb-2" : "pb-4"}>
          <UserMessage row={row} />
        </div>
      );
    case "assistant":
      return (
        // One within the turn has room for its actions already, and one that the agent went straight on after needs none.
        <div
          className={cn(
            "group/assistant",
            row.isBetween === true ? "pb-2" : row.isWithin ? "pb-0.5" : row.final ? "pb-4" : "pb-2",
          )}
        >
          <AssistantMessage row={row} />
        </div>
      );
    case "turn-fold":
      return (
        <div className={row.place === "below" ? "pb-6" : "pb-1.5"}>
          <TurnFold row={row} />
        </div>
      );
    case "working":
      return (
        <div className={row.place === "below" ? "pb-6" : "pb-1.5"}>
          <Working row={row} />
        </div>
      );
    case "files":
      return (
        <div className="pb-4">
          <HandedOn along={row.along} />
        </div>
      );
    case "changed":
      return (
        <div className="pb-4">
          <ChangedFiles row={row} />
        </div>
      );
    case "cards":
      return (
        <div className="grid gap-2 pb-4">
          {row.cards.map((card) => (
            <CredentialsCard key={card.id} card={card} />
          ))}
        </div>
      );
    case "gap":
      // It is drawn as what it is by who draws the rows.
      return null;
    case "error":
      return (
        <div className="pb-2">
          <RunError row={row} />
        </div>
      );
  }
}

/** What stands in the log but for an answer, which comes in the place of its card. */
type LoggedRow = RowOf<Exclude<WorkKind, "answered">>;

/** What unfolds a group is close to it. */
function roomBelow(row: LoggedRow): string {
  switch (row.kind) {
    case "work-group":
      return "pb-1";
    case "work-live":
    case "work-toggle":
    case "thinking":
      return row.expanded ? "pb-0" : "pb-2";
    case "work":
    case "subagents":
    case "report":
    case "woken":
    case "plugin":
    case "news":
    case "told":
    case "took":
    case "note":
    case "interrupted":
    case "handover":
      return "pb-2";
  }
}

function WorkContent({ row }: { readonly row: LoggedRow }) {
  switch (row.kind) {
    case "work":
      return <WorkRow work={row.work} isOpen={row.isOpen} />;
    case "work-live":
      return <LiveWork row={row} />;
    case "work-toggle":
      return <WorkToggle row={row} />;
    case "work-group":
      return <WorkGroup id={row.id} works={row.works} />;
    case "thinking":
      return <Thinking row={row} />;
    case "subagents":
      return <Subagents row={row} />;
    case "report":
      return <Report row={row} />;
    case "woken":
      return <WokenRow row={row} />;
    case "plugin":
      return <PluginRow all={[row]} isOpen={row.expanded} />;
    case "news":
      return <NewsRow row={row} />;
    case "told":
      return <Told row={row} />;
    case "took":
      return <Took row={row} />;
    case "note":
      return <Note row={row} />;
    case "interrupted":
      return <Interrupted />;
    case "handover":
      return <HandoverRow row={row} />;
  }
}
