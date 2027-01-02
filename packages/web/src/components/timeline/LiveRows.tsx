import { SquareIcon } from "lucide-react";
import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useCountdown } from "@loft/ui/useNow";
import { Button } from "@loft/ui/button";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ElapsedTime, Shimmer } from "@loft/ui/parts";
import { isCalm } from "@loft/ui/appearance";
import { motionOf } from "@loft/ui/foldMotion";
import { useEasedHeight } from "@loft/ui/useEasedHeight";
import { usePaced } from "@loft/ui/usePaced";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { Tip } from "@loft/ui/Tip";
import { ARRIVES, WaitingLine } from "#/components/timeline/WaitingLine.tsx";
import { useCallAction } from "#/components/timeline/WorkRow.tsx";
import { useViewHere } from "#/components/view/viewHere.ts";
import { TimelineContext } from "#/components/timeline/context.ts";
import { RowIcon } from "@loft/ui/RowIcon";
import { LogRow } from "@loft/ui/LogRow";
import { useRetryNow, useStop } from "@loft/client/queries/threads";
import { useThreadId, useWholeWork } from "@loft/client/thread/longParts";

import type { RowOf, Work } from "@loft/client/timeline/row";
import { useTitleOf } from "@loft/client/queries/broughtThreads";
import { threadOf } from "@loft/client/timeline/toolCalls";
import { kindOf, liveLabel } from "@loft/client/timeline/toolLabels";
import type { WorkIcon } from "@loft/client/timeline/toolLooks";
import { makeLastLines, partsOfLine } from "@loft/client/timeline/thoughts";
import type { NamedLine } from "@loft/client/timeline/thoughts";

/** What goes on now, with light running over it. */
function Activity({
  label,
  icon,
  shimmer,
}: {
  readonly label: string;
  readonly icon: WorkIcon | RowOf<"thinking">["icon"];
  readonly shimmer: "row" | "label";
}) {
  const content = (highlighted: boolean): ReactNode => (
    <LogRow
      icon={<RowIcon name={icon} highlighted={highlighted} />}
      label={
        <span className={cn("block truncate", highlighted && "text-foreground", shimmer === "label" && "relative")}>
          {label}
          {shimmer === "label" && <Shimmer className="truncate">{label}</Shimmer>}
        </span>
      }
    />
  );
  return (
    <div className="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed">
      {content(false)}
      {shimmer === "row" && <Shimmer>{content(true)}</Shimmer>}
    </div>
  );
}

const LIVE_BUTTON =
  "group/live-work flex w-full max-w-full cursor-pointer rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset";

/** So long, in milliseconds, a thought is there before its lines are: an answer may follow at once. */
const SOON = 300;

/**
 * The last lines of what the agent thought. They stay over what it does by that, as many thoughts come at once and are
 * over in a moment, and the next thought goes on under them. It moves from one height to the other.
 */
function LastThought({ thought }: { readonly thought: Work }) {
  const isComing = thought.status === "running";
  const { work, isPartial } = useWholeWork(thought, true);
  const text = usePaced(work.content._tag === "Thought" ? work.content.text : "", isComing);
  // With a line for each call those before it have their own.
  const isTogether = useViewHere(({ view }) => view.isTogether);
  const [linesOf] = useState(() => makeLastLines(isTogether));
  const lines = linesOf(text);
  // What was cut has only its beginning here at first.
  const isReady = lines.length > 0 && (isComing || !isPartial);
  const [isSeen, setIsSeen] = useState(isReady && !isComing);
  useEffect(() => {
    if (!isReady || isSeen) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => {
        setIsSeen(true);
      },
      isComing ? SOON : 0,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [isReady, isSeen, isComing]);
  const height = useEasedHeight();
  return (
    // As a part of a column it would not get lower than what is in it.
    <div ref={height} className="col-span-full min-h-0 w-full min-w-0">
      <div>{isSeen && lines.length > 0 && <Thought lines={lines} />}</div>
    </div>
  );
}

const Line = memo(function Line({ text }: { readonly text: string }) {
  return (
    <span className="block">
      {partsOfLine(text).map(({ text: words, isBold }, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- More only comes behind them.
        <span key={index} className={isBold ? "font-medium text-foreground" : undefined}>
          {words}
        </span>
      ))}
    </span>
  );
});

/** The last lines of a thought, which move up as more comes. */
function Thought({ lines }: { readonly lines: ReadonlyArray<NamedLine> }) {
  const element = useRef<HTMLSpanElement>(null);
  const last = useRef<{ readonly line: HTMLElement; readonly toEnd: number }>(undefined);
  useLayoutEffect(() => {
    const all = element.current;
    const line = all?.lastElementChild;
    if (all === null || !(line instanceof HTMLElement)) {
      return;
    }
    const room = all.parentElement?.clientHeight ?? 0;
    all.parentElement?.toggleAttribute("data-more", all.offsetHeight > room);
    const end = line.offsetTop + line.offsetHeight;
    const before = last.current;
    // By the line that was the last one: those above it may be gone.
    const by = before?.line.parentElement === all ? end - before.line.offsetTop - before.toEnd : 0;
    last.current = { line, toEnd: line.offsetHeight };
    if (by > 0 && all.offsetHeight > room && !isCalm()) {
      all.animate({ translate: [`0 ${Math.min(by, room)}px`, "0 0"] }, motionOf(all));
    }
  });
  return (
    <LogRow
      icon={null}
      label={
        <span aria-hidden className="flex max-h-[4lh] flex-col justify-end overflow-hidden data-more:mask-t-from-60%">
          <span ref={element} className="relative block shrink-0">
            {lines.map(({ name, text }) => (
              <Line key={name} text={text} />
            ))}
          </span>
        </span>
      }
      wrapLabel
    />
  );
}

/** What goes on now, in a line. */
function Now({ work }: { readonly work: Work }) {
  const thread = useTitleOf(threadOf(work));
  return (
    <Activity
      label={work.content._tag === "Thought" ? "Thinking" : liveLabel(work, thread)}
      icon={kindOf(work).icon}
      shimmer="label"
    />
  );
}

/** One line for all that goes on at the end: what is done now, and how much is behind it. Unfolded it only counts. */
export function LiveWork({ row }: { readonly row: RowOf<"work-live"> }) {
  const { work, thought, groupId, steps, expanded } = row;
  const { toggle } = useContext(TimelineContext).open;
  const count = Plural.count(steps, "step");
  const { button, preview } = useCallAction(
    !expanded && work.content._tag === "Call" ? work.content.callLink : undefined,
  );
  const line = (
    <button
      type="button"
      className={cn(LIVE_BUTTON, "min-w-0 flex-col", row.retry && "col-span-full row-start-1 grid grid-cols-subgrid")}
      aria-expanded={expanded}
      onClick={() => {
        toggle(groupId);
      }}
    >
      {thought !== undefined && !expanded && <LastThought thought={thought} />}
      <span className="flex min-h-7 max-w-full items-center gap-2">
        {expanded ? <LogRow icon={<RowIcon name="hammer" />} label={count} /> : <Now work={work} />}
        <span className="flex h-7 shrink-0 items-center gap-1 text-xs text-faint-foreground tabular-nums">
          {!expanded && steps > 1 && <span className={row.retry ? "max-[360px]:sr-only" : undefined}>{count}</span>}
          <FoldChevron isOpen={expanded} className="size-3" />
        </span>
      </span>
    </button>
  );
  return (
    <Tip fitRow says={preview}>
      <div className={cn("items-end gap-2", row.retry ? "grid grid-cols-[minmax(0,1fr)_auto]" : "flex")}>
        {line}
        {row.retry === undefined ? (
          button
        ) : (
          <div className="col-start-2 row-start-1 flex items-center gap-2">
            {button}
            <Retrying key={row.retry.id} {...row.retry} />
          </div>
        )}
      </div>
    </Tip>
  );
}

function StopSummingUp() {
  const stop = useStop(useThreadId());
  return (
    <Button
      size="icon-micro"
      variant="ghost-muted"
      aria-label="Stop compacting"
      title="Stop"
      disabled={stop.isPending}
      onClick={() => {
        stop.mutate(undefined, { failed: "Couldn't stop compacting" });
      }}
    >
      <SquareIcon />
    </Button>
  );
}

type Retry = NonNullable<RowOf<"thinking">["retry"]>;

function Retrying({ id, until, children }: Retry & { readonly children?: ReactNode }) {
  const retry = useRetryNow(useThreadId());
  const seconds = useCountdown(until);

  if (seconds <= 0) {
    return children;
  }

  return (
    <span className={cn("flex min-h-7 items-center gap-1 whitespace-nowrap text-sm text-muted-foreground", ARRIVES)}>
      <span className="tabular-nums">
        <span role="status">Retrying</span>
        <span role="timer">{` in ${seconds}s`}</span>
      </span>
      <span aria-hidden>·</span>
      <Button
        size="xs"
        variant="ghost"
        className="px-1 sm:text-sm"
        disabled={retry.isPending}
        onClick={() => {
          if (until > Date.now()) {
            retry.mutate(id, { failed: "Couldn't retry now" });
          }
        }}
      >
        Retry now
      </Button>
    </span>
  );
}

export function Thinking({ row }: { readonly row: RowOf<"thinking"> }) {
  const { toggle } = useContext(TimelineContext).open;
  const { groupId, since, thought, retry, isToStop = false } = row;

  if (retry !== undefined || row.icon === "brain") {
    const status = (
      <WaitingLine since={since} asked={row.asked} isNew={row.isJustAsked === true}>
        {retry &&
          ((words) => (
            <Retrying key={retry.id} {...retry}>
              {words}
            </Retrying>
          ))}
      </WaitingLine>
    );

    if (groupId === undefined) {
      return status;
    }

    return (
      <>
        {thought !== undefined && !row.expanded && <LastThought thought={thought} />}
        <div className="flex min-h-7 items-center gap-2">
          {status}
          <button
            type="button"
            className={cn(LIVE_BUTTON, "w-fit items-center gap-1 text-xs text-muted-foreground")}
            aria-expanded={row.expanded}
            onClick={() => toggle(groupId)}
          >
            {Plural.count(row.holds.length, "step")}
            <FoldChevron isOpen={row.expanded} className="size-3" />
          </button>
        </div>
      </>
    );
  }

  const activity = <Activity label={row.label} icon={row.icon} shimmer="row" />;
  const time = since !== undefined && (
    <span className="shrink-0 text-xs text-muted-foreground">
      <ElapsedTime since={since} format={Elapsed.bySecond} />
    </span>
  );
  return groupId === undefined ? (
    <div className="flex items-center gap-1.5">
      {activity}
      {time}
      {isToStop && <StopSummingUp />}
    </div>
  ) : (
    <button
      type="button"
      className={cn(LIVE_BUTTON, "min-h-6 flex-col")}
      aria-expanded={row.expanded}
      onClick={() => {
        toggle(groupId);
      }}
    >
      {thought !== undefined && !row.expanded && <LastThought thought={thought} />}
      <span className="flex max-w-full items-center gap-1.5">
        {activity}
        {time}
      </span>
    </button>
  );
}
