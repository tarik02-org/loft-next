import { PauseIcon, PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/base/button.tsx";
import { cn } from "#/base/utils.ts";
import { joinPlayers } from "#/media/playing.ts";
import { VideoBar } from "#/media/VideoBar.tsx";
import { LEAP, sayTime, toggle } from "#/media/videoState.ts";

interface SoundPlayerProps {
  readonly src: string;
  readonly name: string;
  /** How long it is: what a browser records does not say that itself. */
  readonly seconds: number;
  readonly className?: string;
}

const EVENTS = ["play", "pause", "ended", "timeupdate", "seeked"] as const;

/** Plays something that was said, in a line. */
export function SoundPlayer({ src, name, seconds, className }: SoundPlayerProps) {
  const sound = useRef<HTMLAudioElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const [{ isPlaying, time }, setState] = useState({ isPlaying: false, time: 0 });
  const [isBroken, setIsBroken] = useState(false);
  useEffect(() => {
    const element = sound.current;
    if (element === null) {
      return undefined;
    }
    let frame = 0;
    const draw = () => {
      bar.current?.style.setProperty("--played", String(Math.min(1, element.currentTime / seconds)));
      frame = element.paused ? 0 : window.requestAnimationFrame(draw);
    };
    const look = () => {
      if (element.ended) {
        element.currentTime = 0;
      }
      setState({ isPlaying: !element.paused && !element.ended, time: Math.min(seconds, element.currentTime) });
      if (frame === 0) {
        draw();
      }
    };
    for (const event of EVENTS) {
      element.addEventListener(event, look);
    }
    const leave = joinPlayers(element);
    return () => {
      leave();
      window.cancelAnimationFrame(frame);
      for (const event of EVENTS) {
        element.removeEventListener(event, look);
      }
    };
  }, [seconds]);
  const goTo = (to: number) => {
    if (sound.current !== null) {
      sound.current.currentTime = Math.min(seconds, Math.max(0, to));
    }
  };
  return (
    <div role="group" aria-label={name} className={cn("flex h-8 items-center gap-1.5 text-sm", className)}>
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- what is said in it is written beside it */}
      <audio ref={sound} src={src} preload="none" onError={() => setIsBroken(true)} />
      <Button
        size="icon-sm"
        variant="secondary"
        disabled={isBroken}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="shrink-0 rounded-full"
        onClick={() => {
          if (sound.current !== null) {
            toggle(sound.current);
          }
        }}
      >
        {isPlaying ? <PauseIcon className="fill-current" /> : <PlayIcon className="fill-current" />}
      </Button>
      {isBroken ? (
        <span className="px-1 text-muted-foreground">This recording can't be played</span>
      ) : (
        <>
          <VideoBar
            bar={bar}
            time={time}
            duration={seconds}
            onSeek={goTo}
            onKeyDown={({ key }) => {
              if (key === "ArrowLeft" || key === "ArrowRight") {
                goTo((sound.current?.currentTime ?? 0) + (key === "ArrowLeft" ? -LEAP : LEAP));
              }
            }}
          />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {sayTime(isPlaying || time > 0 ? time : Math.max(1, Math.round(seconds)))}
          </span>
        </>
      )}
    </div>
  );
}
