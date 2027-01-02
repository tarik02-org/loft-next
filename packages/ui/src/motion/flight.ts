import { isCalm } from "#/page/appearance.ts";
import { motionOf } from "#/motion/foldMotion.ts";

// A message on its way from the message field to its place in the conversation. Copies fly over the page, as what they
// are copies of is cut off where the conversation ends, and that place itself still moves.

/** What a part of a message is known by in both places: `text`, or the ID of a file or a capture. */
export const PART = "data-part";
export const TEXT = "text";
/** On each citation of the text, which flies with it. */
export const CITED = "data-cited";

interface Lifted {
  readonly box: DOMRect;
  readonly copy: HTMLElement;
}
/** What was in the message field, by its parts. */
export type Lift = ReadonlyMap<string, Lifted>;

/** A little longer than what folds, as it goes further. */
export const LONGER = 1.5;
/** The parts of the way in which one copy goes and the other comes: lines that lie over each other cannot be read. */
const GOES = 0.35;
const COMES = [0.25, 0.7] as const;

/** How something gets to its place. */
export interface Way {
  readonly duration: number;
  readonly easing: string;
  /** From side to side, where that is not as up and down. */
  readonly across?: string;
}

const partsIn = (element: Element) =>
  [element, ...element.querySelectorAll(`[${PART}]`)].flatMap((part) => {
    const name = part.getAttribute(PART);
    return part instanceof HTMLElement && name !== null ? [[name, part] as const] : [];
  });

/** Where the first line begins, and how high all of them are. */
function wordsIn(part: Element): DOMRect {
  const own = part.getBoundingClientRect();
  // Lines of the text, and what is cited below it. A field that has only citations has an empty line above them.
  const lines = [...part.querySelectorAll(`.prose > *, .ProseMirror > *, [${CITED}]`)].filter(
    (line) => line.hasAttribute(CITED) || line.textContent !== "",
  );
  const [first, last] = [lines[0], lines.at(-1)];
  if (first?.parentElement === undefined || first.parentElement === null || last === undefined) {
    return own;
  }
  const { left, width } = first.parentElement.getBoundingClientRect();
  const top = Math.max(own.top, first.getBoundingClientRect().top);
  const bottom = Math.min(own.bottom, last.getBoundingClientRect().bottom);
  return new DOMRect(left, top, width, bottom - top);
}

export function copyOf(part: HTMLElement): HTMLElement {
  // SAFETY: a copy is of the same kind.
  const copy = part.cloneNode(true) as HTMLElement;
  for (const one of [copy, ...copy.querySelectorAll("[id], [contenteditable]")]) {
    one.removeAttribute("id");
    one.removeAttribute("contenteditable");
  }
  return copy;
}

/** To be called before the field is emptied. */
export function lift(field: Element | null): Lift | undefined {
  if (field === null || isCalm() || document.hidden) {
    return undefined;
  }
  return new Map(
    partsIn(field).flatMap(([name, part]) => {
      const box = name === TEXT ? wordsIn(part) : part.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) {
        return [];
      }
      const copy = copyOf(part);
      if (name === TEXT && copy.firstElementChild instanceof HTMLElement) {
        // The copy begins where its words do.
        copy.firstElementChild.style.marginTop = `${part.getBoundingClientRect().top - box.top}px`;
      }
      return [[name, { box, copy }] as const];
    }),
  );
}

const lifts = new Map<string, Lift>();
/** Keeps it for the row that the message will have; one that nobody sees soon is of no use any more. */
export function sendOff(id: string, lifted: Lift | undefined): void {
  if (lifted !== undefined && lifted.size > 0) {
    lifts.set(id, lifted);
    window.setTimeout(() => lifts.delete(id), 1000);
  }
}

const place = (
  copy: HTMLElement,
  { left, top, width, height }: Pick<DOMRect, "left" | "top" | "width" | "height">,
  scale = 1,
) =>
  Object.assign(copy.style, {
    position: "absolute",
    left: "0",
    top: "0",
    margin: "0",
    maxWidth: "none",
    width: `${width}px`,
    height: `${height}px`,
    listStyle: "none",
    transformOrigin: "0 0",
    transform: `translate(${left}px, ${top}px) scale(${scale})`,
  });
const between = (from: number, to: number, progress: number) => from + (to - from) * progress;

const flying = new Map<string, Promise<void>>();
/** Resolves when nothing flies under an ID any more. */
export const landed = (id: string): Promise<void> => flying.get(id) ?? Promise.resolve();

function makeLayer(): HTMLElement {
  const layer = document.createElement("div");
  layer.inert = true;
  layer.ariaHidden = "true";
  layer.className = "pointer-events-none fixed inset-0 z-40 overflow-clip";
  return layer;
}

/** One part on its way; what it answers draws it there, from 0 to 1. */
function start(layer: HTMLElement, { box: from, copy: before }: Lifted, name: string, part: HTMLElement) {
  const after = copyOf(part);
  const isText = name === TEXT;
  const own = part.getBoundingClientRect();
  const words = isText ? wordsIn(part) : own;
  const inner = { left: words.left - own.left, top: words.top - own.top };
  // The same words in lines that break elsewhere, or a small picture that becomes a large one.
  const isOther = !isText || Math.abs(words.height - from.height) > 6;
  if (isOther) {
    layer.append(before);
  }
  const frame = after.cloneNode(false);
  if (isText && frame instanceof HTMLElement) {
    after.style.background = "none";
    layer.append(frame);
  }
  layer.append(after);
  return (progress: number, across: number) => {
    const to = part.getBoundingClientRect();
    const scale = isText ? 1 : between(from.width / to.width, 1, progress);
    const left = between(from.left - inner.left * scale, to.left, across);
    const top = between(from.top - inner.top * scale, to.top, progress);
    const change = Math.min(1, Math.max(0, (progress - COMES[0]) / (COMES[1] - COMES[0])));
    place(after, { left, top, width: to.width, height: to.height }, scale);
    after.style.opacity = String(isOther ? change : 1);
    if (isText && frame instanceof HTMLElement) {
      place(frame, { left, top, width: to.width, height: to.height });
      frame.style.opacity = String(change);
    }
    if (isOther) {
      place(before, {
        left: left + inner.left * scale,
        top: top + inner.top * scale,
        width: from.width,
        height: from.height,
      });
      before.style.overflow = "hidden";
      before.style.opacity = String(Math.max(0, 1 - progress / GOES));
    }
  };
}

/**
 * Lets what was sent off under an ID land in its row, which is hidden meanwhile. To be called when the row is made; what
 * it answers ends the flight.
 */
export function land(id: string, row: HTMLElement, way?: Way): (() => void) | undefined {
  const lifted = lifts.get(id);
  if (lifted === undefined || isCalm() || document.hidden) {
    return undefined;
  }
  lifts.delete(id);
  const parts = partsIn(row).filter(([name]) => lifted.has(name));
  for (const [, part] of parts) {
    part.style.visibility = "hidden";
  }
  const layer = makeLayer();
  let frame = 0;
  const { promise, resolve } = Promise.withResolvers<void>();
  flying.set(id, promise);
  const end = () => {
    flying.delete(id);
    resolve();
    window.cancelAnimationFrame(frame);
    layer.remove();
    for (const [, part] of parts) {
      part.style.visibility = "";
    }
  };
  // By then all of the row has its size, and nobody has seen it yet.
  frame = window.requestAnimationFrame(() => {
    if (!row.isConnected) {
      return;
    }
    document.body.append(layer);
    for (const [, part] of parts) {
      part.style.visibility = "";
    }
    const draws = parts.map(([name, part]) => {
      const one = lifted.get(name);
      return one === undefined ? () => undefined : start(layer, one, name, part);
    });
    for (const [, part] of parts) {
      part.style.visibility = "hidden";
    }
    const usual = motionOf(row);
    const { duration, easing, across = easing } = way ?? { ...usual, duration: usual.duration * LONGER };
    // They only keep the time, as the browser knows how to ease.
    const clock = layer.animate({}, { duration, easing });
    const sideways = layer.animate({}, { duration, easing: across });
    const draw = () => {
      const progress = clock.effect?.getComputedTiming().progress ?? 1;
      if (progress >= 1 || clock.playState === "finished" || !row.isConnected) {
        end();
        return;
      }
      for (const one of draws) {
        one(progress, sideways.effect?.getComputedTiming().progress ?? 1);
      }
      frame = window.requestAnimationFrame(draw);
    };
    // The conversation goes up under what is above it, and so does this.
    const top = row.closest("[data-anchored-scroll]")?.getBoundingClientRect().top ?? 0;
    layer.style.clipPath = `inset(${top}px 0 0 0)`;
    draw();
  });
  return end;
}

const carried = new Map<string, { readonly box: DOMRect; readonly drop: () => void }>();
/** The longest that a page may take to open. */
const LONGEST_CARRY = 3000;

/** Keeps something in sight as it is now, while the page that it is on gives way to another one. */
export function carry(name: string, element: HTMLElement | null): void {
  if (element === null || !element.isConnected || isCalm() || document.hidden) {
    return;
  }
  const box = element.getBoundingClientRect();
  const layer = makeLayer();
  const copy = copyOf(element);
  copy.style.translate = "none";
  place(copy, box);
  layer.append(copy);
  document.body.append(layer);
  const drop = () => {
    layer.remove();
    carried.delete(name);
  };
  carried.set(name, { box, drop });
  window.setTimeout(drop, LONGEST_CARRY);
}

/** Whether the page that something is carried to has not taken it over yet. */
export const isCarrying = (): boolean => carried.size > 0;

/**
 * Lets what was carried go on as this element, from where it was seen last. To be called when that is made, or as it is
 * shown, if it has its place already.
 */
export function takeOver(name: string, element: HTMLElement, isInPlace = false): (() => void) | undefined {
  const before = carried.get(name);
  if (before === undefined) {
    return undefined;
  }
  const goOn = () => {
    const { left, top } = element.getBoundingClientRect();
    before.drop();
    const [x, y] = [before.box.left - left, before.box.top - top];
    if (Math.abs(x) >= 1 || Math.abs(y) >= 1) {
      element.animate({ translate: [`${x}px ${y}px`, "0 0"] }, motionOf(element));
    }
  };
  if (isInPlace) {
    goOn();
    return undefined;
  }
  element.style.visibility = "hidden";
  let frame = window.requestAnimationFrame(() => {
    // A dock lays out its tabs in the frame after it is made.
    frame = window.requestAnimationFrame(() => {
      element.style.visibility = "";
      goOn();
    });
  });
  return () => {
    window.cancelAnimationFrame(frame);
    element.style.visibility = "";
  };
}
