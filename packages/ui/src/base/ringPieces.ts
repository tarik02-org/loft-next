import type { Box } from "#/base/ringAround.ts";

// The shade has a hole that gets another size and place, and so does the ring. Both are made of pieces that only move and
// stretch, which the browser does without laying out or painting anything on the way.

interface Piece {
  readonly className: string;
  /** How it is moved and stretched from the upper left corner for a ring whose corners have this radius. */
  readonly at: (ring: Box, radius: number) => string;
}

/** As thick as in the classes below and in `ring-corner`, whatever the spacing of the theme. */
const LINE = 2;
const move = (x: number, y: number, wide = 1, high = 1) => `translate(${x}px, ${y}px) scale(${wide}, ${high})`;

/** As large as the window, on each side of the hole. Where they lie over each other is no darker. */
export const SHADES: ReadonlyArray<Piece> = [
  { className: "top-0 right-full", at: ({ left }) => move(left, 0) },
  { className: "top-0 left-0", at: ({ right }) => move(right, 0) },
  { className: "bottom-full left-0", at: ({ top }) => move(0, top) },
  { className: "top-0 left-0", at: ({ bottom }) => move(0, bottom) },
];

/** The four lines, a pixel long until they are stretched, and then the corners, with the shade outside of the line. */
export const LINES: ReadonlyArray<Piece> = [
  ...(["top", "bottom"] as const).map((side) => ({
    className: "h-[2px] w-px bg-primary",
    at: (ring: Box, radius: number) =>
      move(ring.left + radius, side === "top" ? ring.top : ring.bottom - LINE, ring.right - ring.left - 2 * radius),
  })),
  ...(["left", "right"] as const).map((side) => ({
    className: "h-px w-[2px] bg-primary",
    at: (ring: Box, radius: number) =>
      move(side === "left" ? ring.left : ring.right - LINE, ring.top + radius, 1, ring.bottom - ring.top - 2 * radius),
  })),
  { className: "ring-corner [--middle:100%_100%]", at: ({ left, top }) => move(left, top) },
  { className: "ring-corner [--middle:0_100%]", at: ({ right, top }, radius) => move(right - radius, top) },
  { className: "ring-corner [--middle:100%_0]", at: ({ left, bottom }, radius) => move(left, bottom - radius) },
  { className: "ring-corner [--middle:0_0]", at: ({ right, bottom }, radius) => move(right - radius, bottom - radius) },
];
