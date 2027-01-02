import { Button } from "@loft/ui/button";
import { Spotlight } from "@loft/ui/Spotlight";
import { useLeave } from "@loft/ui/unsaved";
import { useLocation } from "@tanstack/react-router";
import { useStore } from "zustand";

import { shownNow } from "#/components/onboarding/tour.ts";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";

/** Under the strip with the tabs, or the header of a phone. */
const UNDER_HEAD = { side: "top", room: 48 } as const;
/** Over the bar of a phone. */
const OVER_BAR = { side: "bottom", room: 80 } as const;

/** A thread is written in, and asks for things, at its end. */
const cornerAt = (path: string) =>
  path === THREADS_PAGE ? OVER_BAR : path.startsWith(`${THREADS_PAGE}/`) ? UNDER_HEAD : undefined;

interface TourProps {
  readonly isInSettings?: boolean;
  /** What Escape does there. */
  readonly onEscape?: () => void;
}

const UsuallyBusy = () => "Take your time here. The tour goes on once you choose Next.";

/**
 * Draws the stop that a tour is at. For a target in the settings they have one of their own, as nothing outside of them can
 * be pressed: on the way there and back it is the one of the page.
 */
export function Tour({ isInSettings = false, onEscape }: TourProps) {
  const shown = useStore(shownNow, (now) => now.shown);
  const leavePage = useLeave();
  const corner = useLocation({ select: ({ pathname }) => (isInSettings ? undefined : cornerAt(pathname)) });
  if (
    shown === undefined ||
    (shown.stop.isInSettings === true && (shown.target !== undefined || shown.isAside)) !== isInSettings
  ) {
    return null;
  }

  const { stop, place, count, back, target, isAside, isGoingOn, drawnAt, answer } = shown;
  const { Picture, Busy = UsuallyBusy } = stop;
  const go = (way: "back" | "next") => () => {
    leavePage(() => {
      answer(way);
    });
  };
  const leave = () => {
    answer("leave");
  };
  return (
    <Spotlight
      target={target}
      isAside={isAside}
      {...(corner && { corner })}
      place={drawnAt}
      title={stop.title}
      side={stop.side}
      leavesFocus={stop.leavesFocus === true}
      head={
        <>
          <span className="tabular-nums">
            Step {place + 1} of {count}
            {stop.isOptional === true && " · Optional"}
          </span>
          <Button size="xs" variant="ghost" onClick={leave}>
            Skip tour
          </Button>
        </>
      }
      actions={
        <>
          {back !== undefined && (
            <Button size="xs" variant="ghost" onClick={go("back")}>
              {back}
            </Button>
          )}
          <Button size="xs" className="ms-auto" disabled={isGoingOn} onClick={go("next")}>
            {place === count - 1 ? "Done" : "Next"}
          </Button>
        </>
      }
      onLeave={() => {
        if (isAside) {
          onEscape?.();
        } else {
          leave();
        }
      }}
    >
      {isAside ? (
        target === undefined && corner === UNDER_HEAD ? undefined : (
          <Busy />
        )
      ) : (
        <>
          {stop.body}
          {Picture !== undefined && <Picture />}
        </>
      )}
    </Spotlight>
  );
}
