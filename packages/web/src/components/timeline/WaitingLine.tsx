import { wordsAt } from "@loft/client/timeline/waitingWords";
import { LogRow } from "@loft/ui/LogRow";
import { onSight } from "@loft/ui/near";
import { useNowSecond } from "@loft/ui/useNow";
import { usePageInSight } from "@loft/ui/usePageInSight";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useInFront } from "#/dock/panel.ts";

/** So long, in milliseconds, nothing is seen of a wait: most are over by then. */
const SOON = 300;
/** From then on it says for how long. */
const COUNTS = 5000;
/** How long the block takes for its way: `waiting.css`. */
const WALK = 1900;

export const ARRIVES = "transition-opacity duration-200 starting:opacity-0 motion-reduce:duration-0";

/** The message that a line was last drawn for. */
let latest: string | undefined;
/** Whether such a line was seen for it already, on the page that it was sent from. */
export const isWaitedFor = (asked: string | undefined): boolean => asked !== undefined && asked === latest;

/** By itself, as it is drawn again each second. */
function Words({ since, asked = String(since) }: { readonly since: number; readonly asked?: string | undefined }) {
  const waited = Math.max(0, useNowSecond() - since);
  const words = wordsAt(asked, waited);
  const [first] = useState(words);
  return (
    <>
      <span key={words} className={cn("truncate", words !== first && ARRIVES)}>
        {words}
      </span>
      {waited >= COUNTS && (
        <span className={cn("shrink-0 text-xs text-faint-foreground tabular-nums", ARRIVES)}>
          {Elapsed.bySecond(waited)}
        </span>
      )}
    </>
  );
}

interface WaitingLineProps {
  /** Since when; without it, since it is seen. */
  readonly since: number | undefined;
  /** The name of the message that it is for, by which it has its words. */
  readonly asked?: string | undefined;
  /** Whether it may be over in a moment, as something was only just asked. */
  readonly isNew?: boolean;
  /** What to say, given the words. */
  readonly children?: ((words: ReactNode) => ReactNode) | undefined;
}

/** While a model is silent: a block that walks along the letter of Loft, where the mark of what comes will stand. */
export function WaitingLine({ since, asked, isNew = false, children }: WaitingLineProps) {
  const [began] = useState(() => Date.now());
  const [goesOn] = useState(() => isWaitedFor(asked));
  const line = useRef<HTMLDivElement>(null);
  const [isIn, setIsIn] = useState(true);
  useEffect(() => (line.current === null ? undefined : onSight(line.current, setIsIn)), []);
  const isSeen = [usePageInSight(), useInFront(), isIn].every(Boolean);
  useLayoutEffect(() => {
    latest = asked ?? latest;
  }, [asked]);
  useLayoutEffect(() => {
    // All walk in step, also one that takes the place of another.
    if (isSeen) {
      line.current?.style.setProperty("--walk-from", `-${Date.now() % WALK}ms`);
    }
  }, [isSeen]);
  const from = since ?? began;
  const waited = Math.max(0, began - from);
  const words = (
    <>
      <span role="status">
        <span className="sr-only">Thinking</span>
      </span>
      <span aria-hidden className="flex min-w-0 items-baseline gap-2">
        {isSeen && <Words since={from} asked={asked} />}
      </span>
    </>
  );
  return (
    <div
      ref={line}
      className={cn("flex min-h-7 min-w-0 items-center", !goesOn && ARRIVES)}
      style={isNew ? { transitionDelay: `${Math.max(0, SOON - waited)}ms` } : undefined}
    >
      <LogRow
        icon={<span aria-hidden className={cn("walker text-[0.6875rem]", !isSeen && "stands")} />}
        label={children?.(words) ?? words}
      />
    </div>
  );
}
