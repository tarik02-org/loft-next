import { comparable, quotedIn } from "@loft/domain/quotes";
import type { TextRange } from "@loft/utils/SearchWords";
import * as SearchWords from "@loft/utils/SearchWords";

// Where words are on the page. What may be looked through is in elements with `data-find`, whose text is the same
// whether it is in one node or in many, as code in colors is. Nothing is changed on the page: marks are drawn by the
// browser, over ranges.

const BLOCKS = new Set(
  "ADDRESS ARTICLE BLOCKQUOTE DD DETAILS DIV DL DT FIGURE H1 H2 H3 H4 H5 H6 HR LI OL P PRE SECTION TABLE TD TH TR UL".split(
    " ",
  ),
);
/** What is drawn but no part of the text: numbers of lines, the head of a block of code. */
const SKIPPED = "[aria-hidden='true'], [data-find='off'], .sr-only";
/** Where the ends of lines are drawn as such. */
const LINES = "pre, .whitespace-pre-wrap";

interface Piece {
  readonly node: Text;
  /** Where it begins in the whole text. */
  readonly start: number;
}

function read(element: Element): { readonly text: string; readonly pieces: ReadonlyArray<Piece> } {
  const pieces: Piece[] = [];
  let text = "";
  const visit = (node: Node, hasLines: boolean) => {
    if (node instanceof Text) {
      pieces.push({ node, start: text.length });
      text += hasLines ? node.data : node.data.replaceAll("\n", " ");
    } else if (node instanceof Element && !node.matches(SKIPPED)) {
      const isBlock = BLOCKS.has(node.tagName);
      text += isBlock || node.tagName === "BR" ? "\n" : "";
      for (const child of node.childNodes) {
        visit(child, hasLines || node.matches(LINES));
      }
      text += isBlock ? "\n" : "";
    }
  };
  visit(element, element.closest(LINES) !== null);
  return { text, pieces };
}

/** The piece that has a place, or with `isEnd` the one that ends there. */
const pieceAt = (pieces: ReadonlyArray<Piece>, at: number, isEnd: boolean) =>
  pieces.findLast(({ start }) => (isEnd ? start < at : start <= at));

/** The elements that may be looked through, of a row with `data-anchor` but not of rows within it. */
const ownTexts = (row: Element) =>
  [...row.querySelectorAll("[data-find='']")].filter((element) => element.closest("[data-anchor]") === row);

const rangesOf = (
  texts: ReadonlyArray<Element>,
  find: (text: string) => ReadonlyArray<TextRange>,
): ReadonlyArray<Range> =>
  texts.flatMap((element) => {
    const { text, pieces } = read(element);
    return find(text).flatMap(({ start, end }) => {
      const [first, last] = [pieceAt(pieces, start, false), pieceAt(pieces, end, true)];
      if (first === undefined || last === undefined) {
        return [];
      }
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      return [range];
    });
  });

/** Where folded words or phrases are in a row, in their order. */
export const rangesIn = (row: Element, phrases: ReadonlyArray<string>): ReadonlyArray<Range> =>
  rangesOf(ownTexts(row), (text) => SearchWords.occurrencesIn(text, phrases));

/** The same in the text of an element, which is all that may be looked through. */
export const rangesInText = (element: Element, phrases: ReadonlyArray<string>): ReadonlyArray<Range> =>
  rangesOf([element], (text) => SearchWords.occurrencesIn(text, phrases));

/** The same in all of an element, whatever rows are in it. */
export const rangesWithin = (element: Element, phrases: ReadonlyArray<string>): ReadonlyArray<Range> =>
  rangesOf([...element.querySelectorAll("[data-find='']")], (text) => SearchWords.occurrencesIn(text, phrases));

/** Where words are in names and short texts, also in other letters than they were typed in. */
export const namesIn = (row: Element, words: ReadonlyArray<string>): ReadonlyArray<Range> =>
  rangesOf(ownTexts(row), (text) => SearchWords.placesInName(text, words));

/** What a call answered, beside what it was given in the same row. */
export const isAnswer = (element: Element): boolean => element.matches("[data-answer]");

/** Where a quote is in some texts of a row, also over the ends of its lines. */
export const quotesInRow = (
  row: Element,
  words: string,
  isWanted: (element: Element) => boolean = () => true,
): ReadonlyArray<Range> =>
  rangesOf(ownTexts(row).filter(isWanted), (text) => quotedIn(comparable(text), words, { wholeWords: false }));

/** Words that are selected in one text on the page. */
export interface SelectedText {
  /** The `data-anchor` of its row. */
  readonly row: string;
  readonly element: Element;
  readonly words: string;
  /** Which one of all in that text that are the same, from 0 on. */
  readonly nth: number;
}

/** What a range has of a text. */
function selectedOf(element: Element, range: Range): Pick<SelectedText, "words" | "nth"> | undefined {
  const { text, pieces } = read(element);
  let [start, end] = [text.length, 0];
  for (const { node, start: at } of pieces) {
    if (range.intersectsNode(node)) {
      start = Math.min(start, at + (node === range.startContainer ? range.startOffset : 0));
      end = Math.max(end, at + (node === range.endContainer ? range.endOffset : node.length));
    }
  }
  const words = text.slice(start, end).trim();
  const first = start + text.slice(start, end).search(/\S/);
  // A letter of several signs begins with the first of them, wherever somebody has begun.
  const nth = quotedIn(comparable(text), words, { wholeWords: false }).findIndex((one) => one.end > first);
  return words === "" || nth === -1 ? undefined : { words, nth };
}

/** In the name of a row, which one reads in passing: it is of use only where nothing else is selected. */
const isName = (element: Element) => element.closest("button, [role='button']") !== null;

/** How often the same words are before a text that goes on with those above it in its row, which are one text to the server. */
const countBefore = (element: Element, row: Element, words: string): number => {
  const texts = ownTexts(row);
  let count = 0;
  for (let at = texts.indexOf(element); at > 0 && texts[at]?.matches("[data-continues]") === true; at -= 1) {
    count += quotedIn(comparable(read(texts[at - 1] ?? element).text), words, { wholeWords: false }).length;
  }
  return count;
};

/**
 * What is selected, from its first word to its last. A triple click goes on to the beginning of what comes next, and a
 * range has also what cannot be selected.
 */
export function selectedWords(): Range | undefined {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  const startIn = (node: Text) => (node === range.startContainer ? range.startOffset : 0);
  const endIn = (node: Text) => (node === range.endContainer ? range.endOffset : node.length);
  const isSelected = (node: Text) =>
    range.intersectsNode(node) &&
    node.data.slice(startIn(node), endIn(node)).trim() !== "" &&
    node.parentElement !== null &&
    getComputedStyle(node.parentElement).userSelect !== "none";
  const { commonAncestorContainer: common } = range;
  const texts = common instanceof Text ? [common] : textsIn(common);
  const [first, last] = [texts.find(isSelected), texts.findLast(isSelected)];
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const words = document.createRange();
  words.setStart(first, startIn(first));
  words.setEnd(last, endIn(last));
  return words;
}

function textsIn(root: Node): ReadonlyArray<Text> {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() !== null) {
    if (walker.currentNode instanceof Text) {
      texts.push(walker.currentNode);
    }
  }
  return texts;
}

function selectedRange(): Range | undefined {
  const selection = window.getSelection();
  return selection === null || selection.rangeCount === 0 || selection.isCollapsed
    ? undefined
    : selection.getRangeAt(0);
}

/** All that is selected in the rows within an element, in their order, or what another range has of them. */
export function selectedTexts(root: Element, range = selectedRange()): ReadonlyArray<SelectedText> {
  if (range === undefined || !range.intersectsNode(root)) {
    return [];
  }
  const all = [...root.querySelectorAll("[data-find='']")].flatMap((element) => {
    const row = element.closest<HTMLElement>("[data-anchor]");
    const found = row === null || !range.intersectsNode(element) ? undefined : selectedOf(element, range);
    return row === null || found === undefined
      ? []
      : [
          {
            row: row.dataset["anchor"] ?? "",
            element,
            words: found.words,
            nth: found.nth + countBefore(element, row, found.words),
          },
        ];
  });
  const texts = all.filter(({ element }) => !isName(element));
  return texts.length === 0 ? all : texts;
}

/** The names of `::highlight()` in the styles. */
const NAMES = { all: "loft-find", current: "loft-find-current" } as const;

/** The words that somebody has selected and does something with, while a field elsewhere has the selection of the page. */
const HELD = "loft-held";
export const showHeld = (words: Range | undefined): void => {
  if (words === undefined) {
    CSS.highlights.delete(HELD);
  } else {
    CSS.highlights.set(HELD, new Highlight(words));
  }
  document.documentElement.toggleAttribute("data-has-held", words !== undefined);
};

const highlightOf = (name: string): Highlight => {
  const known = CSS.highlights.get(name) ?? new Highlight();
  CSS.highlights.set(name, known);
  return known;
};

/** On the page, while anything is marked: `prose.css` has why. */
const HAS_MARKS = "data-has-marks";

function tellStyles(): void {
  const isMarked = Object.values(NAMES).some((name) => (CSS.highlights.get(name)?.size ?? 0) > 0);
  document.documentElement.toggleAttribute(HAS_MARKS, isMarked);
}

/** Marks of one owner, as several threads may be on the page and a name has one highlight for all of it. */
export function makeMarks() {
  let mine: ReadonlyArray<readonly [Highlight, Range]> = [];
  /** What lies over the current one, as a diagram does over its source, and is marked in its place. */
  let over: Element | null | undefined;
  const takeAway = () => {
    over?.removeAttribute("data-has-mark");
    for (const [highlight, range] of mine) {
      highlight.delete(range);
    }
    mine = [];
  };
  return {
    draw: (all: ReadonlyArray<Range>, current?: Range) => {
      takeAway();
      const [others, one] = [highlightOf(NAMES.all), highlightOf(NAMES.current)];
      one.priority = 1;
      mine = [
        ...all.map((range) => [others, range] as const),
        ...(current === undefined ? [] : [[one, current] as const]),
      ];
      for (const [highlight, range] of mine) {
        highlight.add(range);
      }
      over = current?.startContainer.parentElement?.closest("[data-covered]");
      over?.setAttribute("data-has-mark", "");
      tellStyles();
    },
    clear: () => {
      takeAway();
      tellStyles();
    },
  };
}
