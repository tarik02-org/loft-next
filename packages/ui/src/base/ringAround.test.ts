import { describe, expect, it } from "vite-plus/test";

import { radiusAround, ringAround } from "#/base/ringAround.ts";
import type { Box } from "#/base/ringAround.ts";

const PAGE = { width: 1000, height: 800 };
const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
/** What is free between a target and its ring. */
const rooms = (target: Box, ring: Box | undefined) =>
  ring && {
    left: target.left - ring.left,
    right: ring.right - target.right,
    above: target.top - ring.top,
    below: ring.bottom - target.bottom,
  };

describe("the ring around a target", () => {
  it.each([
    ["in the page", box(300, 300, 100, 40), 6, 6],
    ["in a bar at the upper edge", box(510, 5, 28, 28), 6, 1],
    ["at the end of the sidebar", box(8, 760, 260, 32), 4, 4],
    ["that fills the window from top to bottom", box(0, 0, 279, 800), -4, -4],
  ])("has the same room on both sides of one %s", (_where, target, across, along) => {
    expect(rooms(target, ringAround(target, [], PAGE))).toEqual({
      left: across,
      right: across,
      above: along,
      below: along,
    });
  });

  it("goes over the edge of a scroller that only its room does not fit into", () => {
    const button = box(510, 2, 28, 32);
    expect(ringAround(box(510, 102, 28, 32), [box(280, 100, 700, 36)], PAGE)).toEqual(box(504, 96, 40, 44));
    expect(rooms(button, ringAround(button, [box(280, 0, 700, 36)], PAGE))).toMatchObject({ above: -2, below: -2 });
  });

  it("is around what a scroller lets through", () => {
    expect(ringAround(box(300, 50, 200, 400), [box(280, 100, 600, 200)], PAGE)).toEqual(box(294, 94, 212, 212));
    expect(ringAround(box(300, 50, 200, 40), [box(280, 100, 600, 200)], PAGE)).toBeUndefined();
  });

  it("has corners around those of the target", () => {
    const button = box(300, 300, 56, 56);
    const ring = box(294, 294, 68, 68);
    expect(radiusAround(0, button, ring)).toBe(0);
    expect(radiusAround(8, button, ring)).toBe(14);
    // As round as it can be.
    expect(radiusAround(9999, button, ring)).toBe(34);
  });
});
