import { Popover } from "@base-ui/react/popover";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ComponentProps, ReactNode } from "react";

import { ringOf, SpotlightRing } from "#/base/SpotlightRing.tsx";
import type { SpotlightPlace } from "#/base/spotlightPlace.ts";
import { cn } from "#/base/utils.ts";
import { saidOnPage } from "#/page/saidOnPage.ts";

/** Between the ring and the words. */
const GAP = 10;
/** What the words leave free at the edges of the window. */
const EDGE = 12;

/** Where the words stand while there is nothing to point at. */
export interface SpotlightCorner {
  readonly side: "top" | "bottom";
  /** What else is at that edge of the window, in pixels. */
  readonly room: number;
}

const inCorner = ({ side, room }: SpotlightCorner): DOMRect => {
  const safe = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-${side}`)) || 0;
  const inset = EDGE + room + safe;
  return new DOMRect(window.innerWidth - EDGE, side === "top" ? inset : window.innerHeight - inset);
};

interface GliderProps extends ComponentProps<"div"> {
  readonly place: SpotlightPlace;
  /** Another one for each target that the words go to; nothing on the way, where they stay as they are. */
  readonly goal: object | undefined;
}

/** Has the words go to where Base UI puts them, from where they were. What only scrolls is followed at once. */
function Glider({ place: { words: place, timing: timingNow }, goal, style, children, ...props }: GliderProps) {
  const element = useRef<HTMLDivElement>(null);
  const drawn = useRef<object>(undefined);
  const isPlaced = style?.opacity !== 0;
  const at = style?.transform;

  useLayoutEffect(() => {
    const own = element.current;
    if (!isPlaced || at === undefined || own === null) {
      return;
    }
    const from = place.now();
    // It is in a layer that begins at the corner of the window. To measure it would have all of it laid out once more.
    const { e: x, f: y } = new DOMMatrixReadOnly(at);
    const back = from && `translate(${from.x - x}px, ${from.y - y}px)`;
    if (goal === undefined && from !== undefined && back !== undefined) {
      for (const moving of own.getAnimations()) {
        moving.cancel();
      }
      own.style.transform = back;
      place.go(from);
      return;
    }
    own.style.transform = "";
    if (from?.x === x && from.y === y) {
      return;
    }
    const timing = timingNow();
    const glides = drawn.current !== goal || place.isGoing();
    drawn.current = goal;
    place.go(
      { x, y },
      back !== undefined && glides && timing ? own.animate({ transform: [back, "none"] }, timing) : undefined,
    );
    if (from === undefined && timing) {
      own.animate({ opacity: ["0", "1"] }, timing);
    }
  }, [at, goal, isPlaced, place, timingNow]);

  return (
    <div {...props} style={style}>
      <div ref={element} className="max-w-full will-change-transform">
        {children}
      </div>
    </div>
  );
}

interface SpotlightProps {
  /** What is meant. Nothing while it is not there yet, or does not stand still: the shade is closed until then. */
  readonly target: Element | undefined;
  /**
   * The person is busy, and nothing is to lie over that: there is no shade and no ring. Without a target the words stand in
   * a corner.
   */
  readonly isAside?: boolean;
  readonly corner?: SpotlightCorner;
  /** The same one for all that follow each other. */
  readonly place: SpotlightPlace;
  /** Over the title, in small: which one of several it is, and a way out. */
  readonly head?: ReactNode;
  readonly title: string;
  /** Without any, all is in one line, and covers as little as that does. */
  readonly children?: ReactNode;
  readonly actions: ReactNode;
  /** Where the words stand if there is room. */
  readonly side?: Popover.Positioner.Props["side"];
  /** Whether the focus stays where it is, as where the person is to write something. */
  readonly leavesFocus?: boolean;
  /** Escape was pressed, with nothing open over it. */
  readonly onLeave: () => void;
}

/** The end of what is scrolled gets room then, to be had from under the words. */
const coversEnd = saidOnPage("data-in-corner");

const IN_BOTTOM: SpotlightCorner = { side: "bottom", room: 0 };

/**
 * Points at a part of the page with a few words beside it, and the page can be used meanwhile. What opens later, such as a
 * menu or a dialog, lies over it. Only on the way to the next target nothing does, as that may be in a dialog which opens
 * now.
 */
export function Spotlight({
  target,
  isAside = false,
  corner = IN_BOTTOM,
  place,
  head,
  title,
  children,
  actions,
  side = "bottom",
  leavesFocus = false,
  onLeave,
}: SpotlightProps) {
  const words = useRef<HTMLDivElement>(null);
  const { side: cornerSide, room } = corner;
  const isInCorner = isAside && target === undefined;
  const isLine = children === undefined;
  const anchor = useMemo(
    () => ({
      ...(target && { contextElement: target }),
      getBoundingClientRect: () => {
        if (isInCorner) {
          return inCorner({ side: cornerSide, room });
        }
        const ring = (target?.isConnected === true ? ringOf(target)?.at : undefined) ?? place.ring.now();
        return ring === undefined
          ? new DOMRect()
          : new DOMRect(ring.left, ring.top, ring.right - ring.left, ring.bottom - ring.top);
      },
    }),
    [target, isInCorner, cornerSide, room, place],
  );
  const heard = useRef(title);
  useEffect(() => {
    // Whoever has done something in the page to come here has the focus there.
    if (heard.current !== title && !leavesFocus && words.current?.contains(document.activeElement) === false) {
      words.current.focus({ preventScroll: true });
    }
    heard.current = title;
  }, [title, leavesFocus]);

  return (
    <Popover.Root
      open
      onOpenChange={(_open, { reason }) => {
        if (reason === "escape-key") {
          onLeave();
        }
      }}
    >
      <Popover.Portal>
        {isInCorner && cornerSide === "bottom" && <span hidden ref={coversEnd} />}
        <div
          className={cn(
            "spotlight pointer-events-none fixed inset-0",
            target === undefined && !isInCorner ? "z-60" : "z-50",
          )}
        >
          <div
            className={cn(
              "absolute inset-0 transition-opacity duration-200 ease-out motion-reduce:transition-none",
              isAside && "opacity-0",
            )}
          >
            <SpotlightRing target={target} place={place} />
          </div>
          <Popover.Positioner
            anchor={anchor}
            side={isInCorner ? (cornerSide === "top" ? "bottom" : "top") : side}
            align={!isInCorner && (side === "left" || side === "right") ? "start" : "end"}
            // With no room above the target or below it, they are in the middle of it.
            sideOffset={({ side: shown, anchor: { height }, positioner }) =>
              isInCorner
                ? 0
                : (shown === "top" || shown === "bottom") &&
                    height + positioner.height + GAP + EDGE > window.innerHeight
                  ? -(height + positioner.height) / 2
                  : GAP
            }
            collisionPadding={EDGE}
            sticky
            className="pointer-events-auto max-w-(--available-width)"
            render={(props) => (
              <Glider {...props} place={place} goal={isInCorner || target !== undefined ? anchor : undefined} />
            )}
          >
            <Popover.Popup
              ref={words}
              data-slot="spotlight"
              data-coming={target === undefined && !isAside ? "" : undefined}
              data-aside={isAside ? "" : undefined}
              // Not its first button, which may lead out of it.
              initialFocus={leavesFocus ? false : words}
              finalFocus={false}
              className={cn(
                "flex max-h-(--available-height) max-w-full overflow-y-auto rounded-xl border bg-card text-foreground shadow-xl outline-none [-webkit-app-region:no-drag]",
                isLine ? "items-center gap-2 py-1.5 ps-3 pe-1.5" : "w-88 flex-col gap-2.5 p-4",
              )}
            >
              {head !== undefined && (
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">{head}</div>
              )}
              <div aria-live="polite" className={isLine ? "sr-only" : "space-y-1"}>
                <Popover.Title className="text-sm font-semibold tracking-tight">{title}</Popover.Title>
                <Popover.Description
                  render={<div />}
                  className="text-xs leading-relaxed text-pretty text-muted-foreground"
                >
                  {children}
                </Popover.Description>
              </div>
              <div
                className={cn("flex items-center justify-between gap-2", !isLine && "border-t border-border/60 pt-2.5")}
              >
                {actions}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </div>
      </Popover.Portal>
    </Popover.Root>
  );
}
