/** In pixels of the window. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Between a target and the outer edge of its ring. */
const ROOM = 6;
/** What the ring leaves free at the edges of the window. */
const EDGE = 4;

const meet = (one: Box, other: Box): Box => ({
  left: Math.max(one.left, other.left),
  top: Math.max(one.top, other.top),
  right: Math.min(one.right, other.right),
  bottom: Math.min(one.bottom, other.bottom),
});

/**
 * The ring around the part of a target that is in sight, which stands in the middle of it. With too little room before the
 * edge of the window there is as little on the other side, and the ring may lie within what fills the window. Nothing where
 * nothing is in sight.
 */
export function ringAround(
  target: Box,
  scrollers: ReadonlyArray<Box>,
  page: { readonly width: number; readonly height: number },
): Box | undefined {
  const seen = [...scrollers, { left: 0, top: 0, right: page.width, bottom: page.height }].reduce(meet, target);
  if (seen.right <= seen.left || seen.bottom <= seen.top) {
    return undefined;
  }
  const across = Math.min(ROOM, seen.left - EDGE, page.width - seen.right - EDGE);
  const along = Math.min(ROOM, seen.top - EDGE, page.height - seen.bottom - EDGE);
  return {
    left: seen.left - across,
    top: seen.top - along,
    right: seen.right + across,
    bottom: seen.bottom + along,
  };
}

/** Its corners go along with those of the target, and those of a square one are square. */
export function radiusAround(radius: number, target: Box, { left, top, right, bottom }: Box): number {
  const most = Math.min(right - left, bottom - top) / 2;
  const own = Math.min(radius, (target.right - target.left) / 2, (target.bottom - target.top) / 2);
  return own <= 0 ? 0 : Math.max(0, Math.min(most, own + target.left - left));
}
