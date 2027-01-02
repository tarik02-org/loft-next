import type { CodeLine } from "@loft/domain/LineComment";
import type { CodeView } from "@pierre/diffs";

import { topFor } from "#/scroll/intoSight.ts";
import { makeMarks, rangesInText } from "#/text/findRanges.ts";

// What was found in changes, marked over what the view has drawn of them, which is only what is near.

/** Where in changes something was found. */
export interface FoundPlace {
  readonly path: string;
  /** In which line, or else in which name: the one that the file has, or the one that it had. */
  readonly place: CodeLine | "name" | "nameBefore";
  /** Which one it is there. */
  readonly nth: number;
}

export interface FoundWords {
  readonly phrase: string;
  readonly current: FoundPlace | undefined;
}

const NAMES = { name: "[data-title]", nameBefore: "[data-prev-name]" } as const;
const ROWS = "[data-line][data-line-type]";
/** For `diff.css`. */
const HAS_MARKS = "data-has-marks";

/** Beside each other, a line that has not changed is there twice: the one that counts is at the side of what is new. */
const rowOf = ({ side, number }: CodeLine) =>
  side === "old"
    ? `[data-line="${number}"][data-line-type="change-deletion"]`
    : `:not([data-deletions]) > * > [data-line="${number}"]:not([data-line-type="change-deletion"])`;

/** Takes a box that scrolls sideways to a part of it. */
function bringAcross(range: Range, box: Element): void {
  const [inner, outer] = [range.getBoundingClientRect(), box.getBoundingClientRect()];
  const numbers = box.querySelector("[data-gutter]")?.getBoundingClientRect().width ?? 0;
  if (inner.left < outer.left + numbers || inner.right > outer.right) {
    box.scrollLeft += inner.left - outer.left - numbers - (outer.width - numbers - inner.width) / 2;
  }
}

export function makeFoundMarks<Annotation>() {
  const marks = makeMarks();
  let isOn = false;
  let current: Range | undefined;
  return {
    draw: (view: CodeView<Annotation> | undefined, found: FoundWords | undefined) => {
      if (found === undefined && !isOn) {
        return;
      }
      isOn = found !== undefined;
      current = undefined;
      const all: Range[] = [];
      for (const { id, element } of view?.getRenderedItems() ?? []) {
        const root = element.shadowRoot;
        element.toggleAttribute(HAS_MARKS, isOn);
        if (root === null || found === undefined) {
          continue;
        }
        const find = (one: Element) => rangesInText(one, [found.phrase]);
        all.push(...[...root.querySelectorAll(`${Object.values(NAMES).join()}, ${ROWS}`)].flatMap(find));
        if (found.current?.path === id) {
          const { place, nth } = found.current;
          const row = root.querySelector(typeof place === "string" ? NAMES[place] : rowOf(place));
          current = row === null ? undefined : find(row)[nth];
        }
      }
      marks.draw(all, current);
    },
    clear: marks.clear,
    /** Shows the current one where its line is so long that it is not in sight with that. */
    bring: (view: CodeView<Annotation> | undefined) => {
      const container = view?.getContainerElement();
      if (current === undefined || container === undefined) {
        return;
      }
      const code = current.startContainer.parentElement?.closest("[data-code]");
      if (code !== null && code !== undefined) {
        bringAcross(current, code);
      }
      container.scrollTop = topFor(container, current) ?? container.scrollTop;
    },
  };
}
