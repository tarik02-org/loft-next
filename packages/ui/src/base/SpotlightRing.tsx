import { autoUpdate, getOverflowAncestors } from "@floating-ui/react-dom";
import * as Equal from "effect/Equal";
import { useLayoutEffect, useRef } from "react";

import { radiusAround, ringAround } from "#/base/ringAround.ts";
import { LINES, SHADES } from "#/base/ringPieces.ts";
import type { RingAt, SpotlightPlace } from "#/base/spotlightPlace.ts";
import { cn } from "#/base/utils.ts";

/** The next target is mostly there by then, and the ring goes to it without going away before. */
const SHUTS_AFTER = 100;

const PIECES = [...SHADES, ...LINES];

const onPixels = (at: number, round = Math.round) => round(at * window.devicePixelRatio) / window.devicePixelRatio;

/** Where the ring of an element is to be, on whole pixels of the screen; nothing where nobody sees the element. */
export function ringOf(target: Element): { readonly at: RingAt; readonly radius: number } | undefined {
  const own = target.getBoundingClientRect();
  const scrollers = getOverflowAncestors(target).flatMap((one) =>
    // What the body hides is hidden by the window, and it may have no height itself.
    one instanceof Element && one !== document.body ? [one.getBoundingClientRect()] : [],
  );
  const ring = ringAround(own, scrollers, { width: window.innerWidth, height: window.innerHeight });
  return (
    ring && {
      at: {
        left: onPixels(ring.left),
        top: onPixels(ring.top),
        right: onPixels(ring.right),
        bottom: onPixels(ring.bottom),
        shut: 0,
      },
      // Or the corners would not meet the lines. Never more than half of the ring.
      radius: onPixels(
        radiusAround(Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0, own, ring),
        Math.floor,
      ),
    }
  );
}

interface SpotlightRingProps {
  /** Without one the shade is closed. */
  readonly target: Element | undefined;
  readonly place: SpotlightPlace;
}

/** A ring around the target, and a shade over all else that lets every press through. */
export function SpotlightRing({ target, place: { ring: place, timing: timingNow } }: SpotlightRingProps) {
  const root = useRef<HTMLDivElement>(null);
  const pieces = useRef<Array<HTMLDivElement | null>>([]);
  const lid = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const radius = useRef(0);
  const moves = useRef<Array<Animation>>([]);

  useLayoutEffect(() => {
    let drawn: RingAt | undefined;
    const draw = (element: HTMLElement, to: RingAt) => {
      const from = place.now();
      const usual = timingNow();
      const timing: KeyframeAnimationOptions | undefined =
        usual && to.shut === 1 ? { ...usual, delay: SHUTS_AFTER, fill: "backwards" } : usual;
      // What only scrolls is followed at once, unless it is on its way.
      const glides = from !== undefined && timing !== undefined && (drawn === undefined || place.isGoing());
      if (from !== undefined) {
        // One that shuts later would take over again once the new ones are over.
        place.go(from);
      }
      for (const move of moves.current) {
        move.cancel();
      }
      moves.current = [];
      const set = (one: HTMLElement | null, name: "opacity" | "transform", how: (at: RingAt) => string) => {
        if (one === null) {
          return undefined;
        }
        one.style[name] = how(to);
        if (!glides) {
          return undefined;
        }
        const move = one.animate({ [name]: [how(from), how(to)] }, timing);
        moves.current.push(move);
        return move;
      };

      const corner = `${radius.current}px`;
      if (element.style.getPropertyValue("--corner") !== corner) {
        element.style.setProperty("--corner", corner);
      }
      let index = 0;
      for (const { at } of PIECES) {
        set(pieces.current[index] ?? null, "transform", (ring) => at(ring, radius.current));
        index += 1;
      }
      set(line.current, "opacity", ({ shut }) => `${1 - shut}`);
      const clock = set(lid.current, "opacity", ({ shut }) => `${shut}`);
      if (from === undefined && usual !== undefined) {
        element.animate({ opacity: ["0", "1"] }, usual);
      }
      place.go(to, clock);
      drawn = to;
    };

    const follow = () => {
      const last = place.now();
      const ring = target && ringOf(target);
      const to = ring?.at ?? (last && { ...last, shut: 1 });
      if (root.current === null || to === undefined || Equal.equals(drawn, to)) {
        return;
      }
      radius.current = ring?.radius ?? radius.current;
      draw(root.current, to);
    };

    if (target === undefined || root.current === null) {
      follow();
      return undefined;
    }
    return autoUpdate(target, root.current, follow);
  }, [target, place, timingNow]);

  const piece = ({ className: own }: (typeof PIECES)[number], index: number) => (
    <div
      key={index}
      ref={(element) => {
        pieces.current[index] = element;
      }}
      className={cn("absolute origin-top-left will-change-transform", own)}
    />
  );
  return (
    <div
      ref={root}
      aria-hidden
      data-slot="spotlight-ring"
      className="absolute inset-0 [--shade:48%] dark:[--shade:62%]"
    >
      {/* All of it is see-through together, so that no seam shows between its parts. */}
      <div data-slot="spotlight-shade" className="absolute inset-0 opacity-(--shade) *:size-full *:bg-black">
        {SHADES.map(piece)}
        <div ref={lid} className="absolute inset-0 opacity-0 will-change-[opacity]" />
      </div>
      <div ref={line} className="absolute inset-0 will-change-[opacity]">
        {LINES.map((one, index) => piece(one, SHADES.length + index))}
      </div>
    </div>
  );
}
