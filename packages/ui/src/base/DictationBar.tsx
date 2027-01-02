import * as Elapsed from "@loft/utils/Elapsed";
import { ArrowUpIcon, CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { ComposerControl } from "#/base/ComposerControl.tsx";
import { ROUND } from "#/base/SendButton.tsx";
import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";
import { ElapsedTime, Shimmer } from "#/base/parts.tsx";

/** How a dictation stands while the field waits for it. */
export type DictationState =
  /** The microphone comes on, and the person may be asked for leave. */
  | { readonly _tag: "Opening" }
  | {
      readonly _tag: "Listening";
      /** In milliseconds since the epoch. */
      readonly since: number;
      /** From 0 to 1, at this moment. */
      readonly loudness: () => number;
    }
  | { readonly _tag: "Writing" | "Sending" };

export type HeldBy = "pointer" | "key";

interface DictationBarProps {
  readonly state: DictationState;
  /** In seconds. It ends by itself after them. */
  readonly longest: number;
  readonly onEnd: () => void;
  /** Sends what was said as it is; nothing where that can't be. */
  readonly onSend: (() => void) | undefined;
  readonly onDrop: () => void;
  /** Said of ending it, with the keys for it. */
  readonly endSays: string;
  /** What is held down, if it ends once that is let go. The button that is held takes the place of those here. */
  readonly heldBy: HeldBy | undefined;
}

const PRIMARY =
  "bg-primary text-primary-foreground enabled:shadow-primary/24 hover:bg-primary/90 disabled:bg-foreground/12 disabled:text-muted-foreground";
const SECOND = "bg-foreground/8 text-foreground hover:bg-foreground/12 disabled:text-muted-foreground";

const WORDS = { Writing: "Writing it down…", Sending: "Sending…" } as const;
/** From when on somebody should know that it ends soon, in seconds. */
const SOON = 30;
const timeOf = (seconds: number, longest: number) =>
  longest - seconds > SOON ? Elapsed.clock(seconds) : `${Elapsed.clock(seconds)} of ${Elapsed.clock(longest)}`;

/** Takes the place of the buttons of a message field while somebody speaks into it. */
export function DictationBar({ state, longest, onEnd, onSend, onDrop, endSays, heldBy }: DictationBarProps) {
  const words = state._tag === "Writing" || state._tag === "Sending" ? WORDS[state._tag] : undefined;
  const isOver = words !== undefined;
  const hasButtons = heldBy !== "pointer";
  return (
    <>
      {hasButtons && (
        <ComposerControl
          aria-label={isOver ? "Cancel" : "Delete the recording"}
          title={isOver ? "Cancel" : "Delete the recording (Esc)"}
          className="w-7 px-0"
          onClick={onDrop}
        >
          <XIcon />
        </ComposerControl>
      )}
      <div
        role="status"
        data-held=""
        className="flex h-8 min-w-0 flex-1 items-center gap-2 px-1 text-sm text-muted-foreground"
      >
        {state._tag === "Listening" ? (
          <>
            <Meter loudness={state.loudness} />
            <span className="sr-only">Recording</span>
            <span aria-hidden className="text-foreground tabular-nums">
              <ElapsedTime since={state.since} format={(milliseconds) => timeOf(milliseconds / 1000, longest)} />
            </span>
            {heldBy !== undefined && (
              // A tap is over before it is there.
              <span className="truncate transition-opacity delay-300 starting:opacity-0">Release to write it down</span>
            )}
          </>
        ) : isOver ? (
          <span className="relative">
            {words}
            <Shimmer>{words}</Shimmer>
          </span>
        ) : (
          "Turning on the microphone…"
        )}
      </div>
      {hasButtons && !isOver && (
        <>
          <Tip says={endSays}>
            <button
              type="button"
              aria-label="Write it down"
              disabled={state._tag !== "Listening"}
              className={cn(ROUND, onSend === undefined ? PRIMARY : SECOND)}
              onClick={onEnd}
            >
              <CheckIcon className="size-4" />
            </button>
          </Tip>
          {onSend !== undefined && (
            <Tip says="Send as audio">
              <button
                type="button"
                aria-label="Send as audio"
                disabled={state._tag !== "Listening"}
                className={cn(ROUND, PRIMARY)}
                onClick={onSend}
              >
                <ArrowUpIcon className="size-4" />
              </button>
            </Tip>
          )}
        </>
      )}
    </>
  );
}

/** Each goes along with how loud it is, those in the middle the most. */
const BARS = [0.35, 0.6, 0.85, 1, 0.85, 0.6, 0.35];
const LEAST = 0.14;

/** Shows that somebody is heard. */
function Meter({ loudness }: { readonly loudness: () => number }) {
  const element = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let shown = 0;
    let frame = 0;
    const draw = () => {
      const now = loudness();
      // Up at once, and down softly.
      shown = Math.max(now, shown * 0.88);
      for (const [index, bar] of [...(element.current?.children ?? [])].entries()) {
        if (bar instanceof HTMLElement) {
          bar.style.transform = `scaleY(${Math.max(LEAST, shown * (BARS[index] ?? 0))})`;
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [loudness]);
  return (
    <span ref={element} aria-hidden className="flex h-5 items-center gap-0.75 text-destructive">
      {BARS.map((_, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- They are drawings, and there are always as many.
        <span key={index} className="h-full w-0.75 rounded-full bg-current" style={{ transform: `scaleY(${LEAST})` }} />
      ))}
    </span>
  );
}
