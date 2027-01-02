import { useState } from "react";
import type { KeyboardEvent, PointerEvent, Ref } from "react";

import { sayTime } from "#/media/videoState.ts";

interface VideoBarProps {
  readonly bar: Ref<HTMLSpanElement>;
  readonly time: number;
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
  /** Where nothing around it knows the keys. */
  readonly onKeyDown?: (event: KeyboardEvent) => void;
}

/** Which part of the bar is before the pointer. */
const partAt = ({ clientX, currentTarget }: PointerEvent<HTMLSpanElement>): number => {
  const { left, width } = currentTarget.getBoundingClientRect();
  return Math.min(1, Math.max(0, (clientX - left) / width));
};

/** How far it is, with what is loaded, and the time at the pointer. */
export function VideoBar({ bar, time, duration, onSeek, onKeyDown }: VideoBarProps) {
  const [pointed, setPointed] = useState<number>();
  return (
    <span
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label="Position"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${sayTime(time)} of ${sayTime(duration)}`}
      className="group/bar relative mx-1.5 flex h-full min-w-8 flex-1 cursor-pointer touch-none items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          onSeek(partAt(event) * duration);
        }
      }}
      onPointerMove={(event) => {
        setPointed(partAt(event));
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          onSeek(partAt(event) * duration);
        }
      }}
      onPointerLeave={() => {
        setPointed(undefined);
      }}
    >
      <span className="relative block h-1 w-full overflow-hidden rounded-full bg-foreground/15">
        <span className="absolute inset-0 origin-left scale-x-(--loaded,0) bg-foreground/20" />
        <span className="absolute inset-0 origin-left scale-x-(--played,0) bg-primary" />
      </span>
      <span className="pointer-events-none absolute inset-x-0 translate-x-[calc(var(--played,0)*100%)]">
        <span className="absolute top-1/2 left-0 size-2.5 -translate-1/2 rounded-full bg-foreground transition-[scale] group-hover/bar:scale-125 motion-reduce:transition-none pointer-coarse:size-3.5" />
      </span>
      {pointed !== undefined && duration > 0 && (
        <span
          aria-hidden
          className="glass-popup pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 rounded-md px-1.5 py-0.5 text-2xs tabular-nums"
          style={{ left: `${pointed * 100}%` }}
        >
          {sayTime(pointed * duration)}
        </span>
      )}
    </span>
  );
}
