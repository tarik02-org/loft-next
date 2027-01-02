import type { ChangedFile, Folds } from "@loft/domain/Repository";
import type { CodeLine, PicturePlace } from "@loft/domain/LineComment";
import { CodeView } from "@pierre/diffs/react";
import type { CodeViewHandle } from "@pierre/diffs/react";
import type { CodeViewDiffItem, CodeViewLineSelection, DiffLineAnnotation, FileDiffMetadata } from "@pierre/diffs";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleIcon,
  FileIcon,
  ImageIcon,
  MessageSquarePlusIcon,
} from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";

import { useMode } from "#/page/appearance.ts";
import { linesOf } from "@loft/domain/changes";
import { mimeTypeOf } from "@loft/domain/mimeType";
import type { Loaded } from "@loft/domain/changes";
import { codeAnchorFrom, nearestLine, viewAnchorOf } from "@loft/domain/codeAnchor";
import type { CodeAnchor } from "@loft/domain/codeAnchor";
import {
  linesIn,
  nearestIn,
  numberNow,
  rangeOf,
  selectedLines,
  stepped,
  SIDES,
  VIEW_SIDES,
} from "@loft/domain/commentedLines";
import type { PlaceInFile } from "@loft/domain/commentedLines";
import { DiffStat } from "#/changes/DiffStat.tsx";
import { MORE_LINES, keepFocus, placeToHold, pressSeparator, tendSeparators } from "#/changes/separators.ts";
import type { HeldPlace, PressedSeparator } from "#/changes/separators.ts";
import type { WholeFiles } from "#/changes/wholeFiles.ts";
import { PinNumber } from "#/changes/Pins.tsx";
import type { Pin, Pinning } from "#/changes/Pins.tsx";
import { HoldFile } from "#/changes/HoldFile.ts";
import { makeFoundMarks } from "#/changes/foundMarks.ts";
import type { FoundPlace, FoundWords } from "#/changes/foundMarks.ts";
import { CODE_THEMES } from "#/text/codeTheme.ts";
import { emptyDiff } from "@loft/domain/patch";
import type { Kept } from "#/page/kept.ts";
import { onResize } from "#/page/onResize.ts";
import { onNear as tellNear } from "#/page/near.ts";
import { OPENS } from "#/text/opens.ts";
import { CopyButton } from "#/base/parts.tsx";
import { Button } from "#/base/button.tsx";
import diffCss from "#/changes/diff.css?inline";
import { slide } from "#/motion/slide.ts";
import { useIsPhone } from "#/page/useIsPhone.ts";
import { Tip } from "#/base/Tip.tsx";

/** Heights as `diff.css` has them, for the view to know where files are that it has not drawn. */
const METRICS = { diffHeaderHeight: 32, hunkSeparatorHeight: 24, spacing: 0, paddingTop: 0, paddingBottom: 8 };
const PHONE_METRICS = { ...METRICS, diffHeaderHeight: 44, hunkSeparatorHeight: 40 };
/** Where a line is chosen: its number, and the button there. */
const NUMBER = "[data-column-number], [data-utility-button]";
const LAYOUT = { paddingTop: 0, paddingBottom: 0, gap: 0 };

/** The comments under one line, or under the heading of a file, by their keys. */
interface Under {
  readonly keys: ReadonlyArray<string>;
}

/** What can be asked of the changes that are drawn. */
export interface ChangesViewHandle extends Pick<CodeViewHandle<Under, undefined>, "scrollTo"> {
  /** So that keys go on there. */
  readonly focus: () => void;
  /** Shows something that was found, as `found` has it. */
  readonly showFound: (one: FoundPlace) => void;
}

/** Another number for each thing that is drawn: the view draws a file again when its number is another one. */
const numbers = new WeakMap<FileDiffMetadata, Map<string, number>>();
let latest = 0;
/** `state` is all that is to be seen of a file beside its changes. */
const numberOf = (diff: FileDiffMetadata, state: string): number => {
  const ofDiff = numbers.get(diff) ?? new Map<string, number>();
  numbers.set(diff, ofDiff);
  const known = ofDiff.get(state);
  if (known !== undefined) {
    return known;
  }
  latest += 1;
  ofDiff.set(state, latest);
  return latest;
};

/** A comment on one of the files, or on lines of it. */
export type FileComment = PlaceInFile & { readonly key: string; readonly path: string };

/** Something else that stands under a line, such as what a review says of it. */
export interface LineNote {
  readonly key: string;
  readonly path: string;
  /** Without it, it is of the file as a whole, and stands under its heading. */
  readonly line?: CodeLine | undefined;
  /** Of one that is of the file, where in its picture that is. */
  readonly place?: PicturePlace | undefined;
  /** The code is another one since, so it stands near a change: nobody knows where its line is. */
  readonly isOutdated?: boolean;
  /** Somebody came to it by its pin. */
  readonly onOpen?: (() => void) | undefined;
  readonly draw: () => ReactNode;
}

/** What is shown of a file in place of lines. Its key is another one for other contents. */
export interface ShownPictures {
  readonly key: string;
  readonly draw: (pinning: Pinning) => ReactNode;
}

/** Which files the person has seen already, and which of those are others since. */
export interface SeenFiles {
  readonly of: (path: string) => "seen" | "changed" | undefined;
  /** Not there while they can't be marked. */
  readonly onMark?: (path: string, isSeen: boolean) => void;
}

export type LineSelection = CodeViewLineSelection;

/** Lets a person say something of lines, and of files. */
export interface Commenting {
  readonly all: ReadonlyArray<FileComment>;
  /** What stands under the lines; `isChanged` when they are not in the changes any more. */
  readonly draw: (comment: FileComment, isChanged: boolean) => ReactNode;
  readonly onChoose: (path: string, place: PlaceInFile) => void;
  /** The lines that a person is at. */
  readonly selection: CodeViewLineSelection | null;
  readonly onSelect: (selection: CodeViewLineSelection | null) => void;
}

/** Unfolds what is around a line, if that is folded. */
const reveal = (view: CodeViewHandle<Under, undefined> | null, path: string, { side, number }: CodeLine) => {
  const item = view?.getInstance()?.idToItem.get(path);
  if (item?.type === "diff" && item.instance.isLineInCollapsedContext(number, VIEW_SIDES[side])) {
    item.instance.revealLine(number, VIEW_SIDES[side]);
  }
};

/** By itself the view keeps the first line in place, or the first file whose heading is in sight. */
function holdFile(view: CodeViewHandle<Under, undefined> | null, change: () => void, path: string | undefined) {
  const drawn = view?.getInstance();
  const top = drawn?.getContainerElement()?.getBoundingClientRect().top ?? 0;
  const file = drawn
    ?.getRenderedItems()
    .find(({ id, element }) => (path === undefined ? element.getBoundingClientRect().bottom > top : id === path));
  if (file !== undefined) {
    const viewportOffset = file.element.getBoundingClientRect().top - top;
    // The view hears of the other height first, and both are before anything is painted.
    const stop = onResize([file.element], () => {
      stop();
      view?.scrollToAnchor({ type: "item", id: file.id, viewportOffset });
      drawn?.render(true);
    });
  }
  flushSync(change);
}

/** Once the view has drawn, which it does in the next frame. */
export const afterDrawn = (then: () => void) => {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(then);
  });
};

/** As the view has it for what stands over all lines. */
const HEADING = 0;

const isPicture = (path: string) => mimeTypeOf(path).startsWith("image/");
/** One that is written as a text. */
const isDrawing = (path: string) => mimeTypeOf(path) === "image/svg+xml";

const WHY_FOLDED: Readonly<Record<Folds, string>> = {
  generated: "Generated",
  vendored: "Vendored",
  noDiff: "Diff turned off",
};

/** Where these stand in a file: under its heading, under their lines, or near where those were. */
function under(
  diff: FileDiffMetadata,
  all: ReadonlyArray<Pick<LineNote, "key" | "line" | "isOutdated">>,
): Array<DiffLineAnnotation<Under>> {
  const places = new Map<string, { readonly line: CodeLine; readonly keys: string[] }>();
  const ofFile = all.flatMap(({ key, line }) => (line === undefined ? [key] : []));
  for (const { key, line: wanted, isOutdated = false } of all) {
    if (wanted === undefined) {
      continue;
    }
    const at = { number: wanted.number, side: VIEW_SIDES[wanted.side] };
    const number = isOutdated ? nearestLine(diff.hunks, at) : nearestIn(diff, at);
    if (number !== undefined) {
      const line = { side: wanted.side, number };
      const known = places.get(`${line.side} ${number}`);
      if (known === undefined) {
        places.set(`${line.side} ${number}`, { line, keys: [key] });
      } else {
        known.keys.push(key);
      }
    }
  }
  return [
    ...(ofFile.length === 0
      ? []
      : [
          {
            side: diff.type === "deleted" ? ("deletions" as const) : ("additions" as const),
            lineNumber: HEADING,
            metadata: { keys: ofFile },
          },
        ]),
    ...[...places.values()].map(({ line, keys }) => ({
      side: VIEW_SIDES[line.side],
      lineNumber: line.number,
      metadata: { keys },
    })),
  ];
}

export type { FoundPlace, FoundWords };

interface ChangesViewProps {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly loaded: ReadonlyMap<string, Loaded>;
  readonly errors: ReadonlyMap<string, string>;
  readonly folded: ReadonlySet<string>;
  readonly split: boolean;
  readonly wrap: boolean;
  readonly viewer: RefObject<ChangesViewHandle | null>;
  /** Where it is scrolled to. The changes of that file must be loaded before this is drawn, see `fileToShow`. */
  readonly kept: Kept<CodeAnchor | undefined>;
  /** A file comes near what is in sight. */
  readonly onNear: (path: string) => void;
  readonly onToggle: (path: string) => void;
  /** Without it, nobody can see the lines that these changes leave out. */
  readonly whole?: WholeFiles | undefined;
  /** Shows a file by itself, at a line if one is chosen or in sight. */
  readonly onOpen?: (path: string, line: number | undefined) => void;
  /** Shows a picture, or another file without lines, before and after. */
  readonly pictures?: (path: string) => ShownPictures | undefined;
  /** Whether it can show one that is deleted as well. */
  readonly opensDeleted?: boolean;
  readonly commenting: Commenting;
  readonly notes?: ReadonlyArray<LineNote>;
  readonly seen?: SeenFiles;
  /** What somebody looks for. */
  readonly found?: FoundWords | undefined;
  /** Stands after the last file. */
  readonly end?: ReactNode;
}

const NO_NOTES: ReadonlyArray<LineNote> = [];

/** All files with their changes, one below the other. */
export function ChangesView({
  files,
  loaded,
  errors,
  folded,
  split,
  wrap,
  viewer,
  kept,
  onNear,
  onToggle,
  whole,
  onOpen,
  pictures,
  opensDeleted = false,
  commenting: { all: comments, draw, onChoose, selection, onSelect },
  notes = NO_NOTES,
  seen: seenFiles,
  found,
  end: afterFiles,
}: ChangesViewProps) {
  // It is read once: from then on the view itself stays where it is while files come and go.
  const [initialScroll] = useState(() => {
    const anchor = kept.read();
    return anchor === undefined ? undefined : viewAnchorOf(anchor, files, (path) => loaded.get(path)?.diff.hunks);
  });
  const view = useRef<CodeViewHandle<Under, undefined>>(null);
  const [marks] = useState(() => makeFoundMarks<Under>());
  const marked = useRef(found);
  useLayoutEffect(() => {
    marked.current = found;
    marks.draw(view.current?.getInstance(), found);
  }, [marks, found]);
  useEffect(() => marks.clear, [marks]);
  const marking = useRef(false);
  /** Once for all files that are drawn together, before anybody sees them. */
  const markSoon = () => {
    if (!marking.current) {
      marking.current = true;
      window.queueMicrotask(() => {
        marking.current = false;
        marks.draw(view.current?.getInstance(), marked.current);
      });
    }
  };
  const showing = useRef<FoundPlace>(undefined);
  useImperativeHandle(viewer, () => ({
    scrollTo: (to) => view.current?.scrollTo(to),
    focus: () => {
      view.current?.getInstance()?.getContainerElement()?.focus({ preventScroll: true });
    },
    showFound: (one) => {
      const { path, place } = one;
      showing.current = one;
      if (typeof place === "string") {
        view.current?.scrollTo({ type: "item", id: path, align: "start" });
        return;
      }
      reveal(view.current, path, place);
      const go = (then: () => void) => {
        if (showing.current === one) {
          const side = VIEW_SIDES[place.side];
          view.current?.scrollTo({ type: "line", id: path, lineNumber: place.number, side, align: "center" });
          afterDrawn(then);
        }
      };
      go(() => {
        // Of what was not drawn yet it only guessed how high it is.
        go(() => {
          if (showing.current === one) {
            marks.bring(view.current?.getInstance());
          }
        });
      });
    },
  }));
  const frame = useRef<number>(undefined);
  useEffect(
    () => () => {
      window.cancelAnimationFrame(frame.current ?? 0);
    },
    [],
  );
  const appearance = useMode();
  const isPhone = useIsPhone();
  const pending = useMemo(() => new Map(files.map((file) => [file.path, emptyDiff(file)])), [files]);
  const byPath = new Map(files.map((file) => [file.path, file]));
  const byKey = new Map(comments.map((comment) => [comment.key, comment]));
  const notesByKey = new Map(notes.map((note) => [note.key, note]));
  const pins = new Map(files.map(({ path }) => [path, pinsOf(path, notes, comments)]));
  /** What was said of a place stands below the picture, which may be as high as the window. */
  const toPinned = (is: (one: HTMLElement) => boolean, then?: (one: HTMLElement) => void) => {
    // It is drawn in the next frame, and has its height after that.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const all = view.current?.getInstance()?.getContainerElement()?.querySelectorAll<HTMLElement>("[data-pinned]");
        const one = [...(all ?? [])].find(is);
        if (one !== undefined) {
          one.scrollIntoView({ block: "nearest" });
          then?.(one);
        }
      });
    });
  };
  const openPinned = (key: string) => {
    notesByKey.get(key)?.onOpen?.();
    toPinned(
      ({ dataset }) => dataset["pinned"] === key,
      (one) => {
        one.focus({ preventScroll: true });
      },
    );
  };
  /** Drawings that are shown as such, over the lines that they are written in. */
  const [drawings, setDrawings] = useState<ReadonlySet<string>>(new Set());
  const picturesOf = (path: string) => {
    const its = loaded.get(path);
    return its === undefined || !(isPicture(path) || its.isBinary === true) ? undefined : pictures?.(path);
  };
  const hasLines = (path: string) => (loaded.get(path)?.diff.hunks.length ?? 0) > 0;
  /** One that is not here itself, but a text in its place, is shown as that. */
  const shownPictures = (path: string) =>
    !hasLines(path) || (isDrawing(path) && drawings.has(path)) ? picturesOf(path) : undefined;
  const showDrawing = (path: string) => {
    // What is pressed in the heading of a folded file is to be seen.
    const isShown = drawings.has(path) && !folded.has(path);
    if (folded.has(path)) {
      onToggle(path);
    }
    setDrawings((all) => new Set(isShown ? [...all].filter((one) => one !== path) : [...all, path]));
  };
  const items = files.map((file): CodeViewDiffItem<Under> => {
    const fileDiff = loaded.get(file.path)?.diff ?? pending.get(file.path) ?? emptyDiff(file);
    const collapsed = folded.has(file.path);
    const shown = shownPictures(file.path);
    const annotations = under(fileDiff, [
      ...(shown === undefined ? [] : [{ key: shown.key }]),
      ...notes.filter(({ path }) => path === file.path),
      ...comments
        .filter(({ path }) => path === file.path)
        .map((comment) => ({
          key: comment.key,
          line:
            comment._tag === "Lines"
              ? (linesIn(loaded.get(file.path) ?? { diff: fileDiff }, comment) ?? comment).last
              : undefined,
        })),
    ]);
    const version = numberOf(fileDiff, JSON.stringify([collapsed, annotations, seenFiles?.of(file.path) ?? ""]));
    return { id: file.path, type: "diff", fileDiff, collapsed, annotations, version };
  });
  const choose = ({ id, range }: CodeViewLineSelection) => {
    const diff = loaded.get(id)?.diff;
    const lines = diff === undefined ? undefined : selectedLines(diff, range);
    // The next one can be chosen while this one is written. The view tells of the selection only after its end.
    window.requestAnimationFrame(() => {
      onSelect(null);
    });
    if (lines !== undefined) {
      onChoose(id, lines);
    }
  };
  const chooseFile = (path: string) => {
    if (folded.has(path)) {
      onToggle(path);
    }
    onChoose(path, { _tag: "File" });
    // The heading stays in sight while its lines go by, and the field is at the top of them.
    const drawn = view.current?.getInstance();
    if ((drawn?.getTopForItem(path) ?? Infinity) < (drawn?.getScrollTop() ?? 0)) {
      view.current?.scrollTo({ type: "item", id: path, align: "start" });
    }
  };
  useEffect(() => {
    const at = atOf(selection);
    if (at !== undefined) {
      reveal(view.current, at.path, at.line);
    }
  }, [selection]);
  const holding = (change: () => void, path?: string) => {
    holdFile(view.current, change, path);
  };
  const pressed = useRef<PressedSeparator>(undefined);
  const held = useRef<HeldPlace>(undefined);
  const hold = (path: string) => {
    const place = held.current;
    if (place?.path !== path) {
      return;
    }
    held.current = undefined;
    // The view is drawing now, by heights that it guesses, and nobody has seen that before this.
    window.queueMicrotask(() => {
      view.current?.scrollToAnchor(place.anchor);
      view.current?.getInstance()?.render(true);
    });
  };
  const isShown = (path: string, { side, number }: CodeLine) => {
    const item = view.current?.getInstance()?.idToItem.get(path);
    return item?.type !== "diff" || !item.instance.isLineInCollapsedContext(number, VIEW_SIDES[side]);
  };
  /** The arrows go through the lines, with Shift over several, and Enter says something of them. */
  const onKeyDown = (event: KeyboardEvent) => {
    const separator = pressSeparator(event.nativeEvent);
    if (separator !== undefined) {
      pressed.current = separator;
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLButtonElement) {
      return;
    }
    if (event.key === "Enter" && selection !== null) {
      event.preventDefault();
      choose(selection);
    } else if (event.key === "Escape" && selection !== null) {
      event.preventDefault();
      event.stopPropagation();
      onSelect(null);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const shown = files.flatMap(({ path }) => {
        const diff = folded.has(path) ? undefined : loaded.get(path)?.diff;
        return diff === undefined ? [] : [{ path, diff }];
      });
      const next = stepped(shown, atOf(selection) ?? seen(), event.key === "ArrowDown" ? 1 : -1, isShown);
      if (next === undefined) {
        return;
      }
      const { end, endSide } = rangeOf({ first: next.line, last: next.line });
      const range =
        event.shiftKey && selection?.id === next.path
          ? { ...selection.range, end, endSide }
          : { start: end, side: endSide, end, endSide };
      onSelect({ id: next.path, range });
      view.current?.scrollTo({ type: "line", id: next.path, lineNumber: end, side: endSide, align: "nearest" });
    }
  };
  /** The line that is at the top of what is in sight. */
  const seen = () => {
    const anchor = view.current?.captureScrollAnchor();
    return anchor?.type !== "line"
      ? undefined
      : atOf({
          id: anchor.id,
          range: { start: anchor.lineNumber, end: anchor.lineNumber, side: anchor.side ?? "additions" },
        });
  };
  return (
    <div
      role="presentation"
      className="min-h-0 min-w-0 flex-1"
      onKeyDown={onKeyDown}
      onMouseDownCapture={(event) => {
        // After a tap on a number, this would take the focus from the field that it has opened.
        if (event.nativeEvent.composedPath().some((node) => node instanceof Element && node.matches(NUMBER))) {
          event.preventDefault();
        }
      }}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (selection !== null && !(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
          onSelect(null);
        }
      }}
      onClickCapture={({ currentTarget, nativeEvent }) => {
        held.current = placeToHold(nativeEvent, view.current?.getInstance());
        const path = headerUnder(nativeEvent);
        const { target } = nativeEvent;
        if (path !== undefined || (target instanceof Element && target.closest("[data-changed-path]") !== null)) {
          slide(currentTarget, () => filesIn(currentTarget));
        }
        if (path !== undefined) {
          onToggle(path);
        }
      }}
    >
      <CodeView<Under>
        ref={view}
        items={items}
        containerRef={focusable}
        selectedLines={selection}
        onSelectedLinesChange={onSelect}
        className="h-full min-h-0 overflow-auto overscroll-y-contain outline-none [--code-background:var(--background)] focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        options={{
          diffStyle: split ? "split" : "unified",
          lineDiffType: "none",
          overflow: wrap ? "wrap" : "scroll",
          theme: CODE_THEMES,
          themeType: appearance,
          stickyHeaders: true,
          unsafeCSS: diffCss,
          itemMetrics: isPhone ? PHONE_METRICS : METRICS,
          layout: LAYOUT,
          expansionLineCount: MORE_LINES,
          ...(whole === undefined ? {} : { loadDiffFiles: whole.load }),
          onPostRender: (host, _instance, phase, context) => {
            if (phase === "unmount" || context.type !== "diff") {
              return;
            }
            markSoon();
            const { id, fileDiff, annotations = [] } = context.item;
            tendSeparators(host, fileDiff);
            if (fileDiff.isPartial) {
              return;
            }
            whole?.onWhole(id, fileDiff);
            for (const { side, lineNumber } of annotations.filter((one) => one.lineNumber !== HEADING)) {
              reveal(view.current, id, { side: SIDES[side], number: lineNumber });
            }
            hold(id);
            if (pressed.current?.host === host) {
              keepFocus(pressed.current, view.current?.getInstance()?.getContainerElement());
              pressed.current = undefined;
            }
          },
          enableGutterUtility: true,
          enableLineSelection: true,
          // It selects lines as their numbers do, and all of them end below.
          onGutterUtilityClick: () => undefined,
          onLineSelectionEnd: (range, { item }) => {
            if (range !== null) {
              choose({ id: item.id, range });
            }
          },
          ...(initialScroll === undefined ? {} : { initialScroll }),
        }}
        onScroll={(_top, drawn) => {
          if (drawn.getContainerElement()?.scrollTop !== held.current?.scrollTop) {
            held.current = undefined;
          }
          window.cancelAnimationFrame(frame.current ?? 0);
          // It draws in the next frame, and only then knows what is in sight.
          frame.current = window.requestAnimationFrame(() => {
            frame.current = window.requestAnimationFrame(() => {
              // One in a tab at the back has no height, and says that it is at its top.
              if ((drawn.getContainerElement()?.clientHeight ?? 0) > 0) {
                kept.write(codeAnchorFrom(drawn.captureScrollAnchor(), files));
              }
            });
          });
        }}
        {...(afterFiles === undefined ? {} : { renderCodeViewFooter: () => afterFiles })}
        renderAnnotation={({ metadata: { keys } }, _diff, item) =>
          keys.map((key) => {
            const shown = shownPictures(item.id);
            const all = pins.get(item.id) ?? [];
            if (shown?.key === key) {
              return (
                <Beside key={key}>
                  <HoldFile value={holding}>
                    {shown.draw({
                      pins: all,
                      onOpen: openPinned,
                      onChoose: (place) => {
                        onChoose(item.id, { _tag: "Place", place });
                        const before = new Set([...pins.values()].flatMap((its) => its.map(({ key: known }) => known)));
                        toPinned(({ dataset }) => !before.has(dataset["pinned"] ?? ""));
                      },
                    })}
                  </HoldFile>
                </Beside>
              );
            }
            const pin = all.find((one) => one.key === key);
            const note = notesByKey.get(key);
            if (note !== undefined) {
              return (
                <Beside key={key}>
                  <Pinned pin={pin}>{note.draw()}</Pinned>
                </Beside>
              );
            }
            const comment = byKey.get(key);
            const diff = item.type === "diff" ? item.fileDiff : undefined;
            return comment === undefined || diff === undefined ? null : (
              <Pinned key={key} pin={pin}>
                {draw(
                  comment,
                  comment._tag === "Lines" && linesIn(loaded.get(item.id) ?? { diff }, comment) === undefined,
                )}
              </Pinned>
            );
          })
        }
        renderHeaderPrefix={({ id, collapsed = false }) => (
          <FoldButton
            path={id}
            folded={collapsed}
            waits={!collapsed && !loaded.has(id) && !errors.has(id)}
            onNear={onNear}
            onToggle={onToggle}
          />
        )}
        renderHeaderFilenameSuffix={({ id }) => (
          <>
            {!isPhone && <CopyButton text={id} label="Copy path" size="icon-micro" />}
            <Button
              size={isPhone ? "icon" : "icon-micro"}
              variant="ghost-muted"
              aria-label={`Comment on ${id}`}
              title="Comment on the file"
              onClick={() => {
                chooseFile(id);
              }}
            >
              <MessageSquarePlusIcon className={isPhone ? "size-4" : "size-3"} />
            </Button>
            {isDrawing(id) && hasLines(id) && picturesOf(id) !== undefined && (
              <Button
                size={isPhone ? "icon" : "icon-micro"}
                variant="ghost-muted"
                aria-label={`Show ${id} as a picture`}
                aria-pressed={drawings.has(id)}
                title="Show as a picture"
                className={drawings.has(id) ? "text-foreground" : undefined}
                onClick={() => {
                  showDrawing(id);
                }}
              >
                <ImageIcon className={isPhone ? "size-4" : "size-3"} />
              </Button>
            )}
            {onOpen !== undefined && (opensDeleted || byPath.get(id)?.kind !== "Deleted") && (
              <Button
                {...OPENS}
                size={isPhone ? "icon" : "icon-micro"}
                variant="ghost-muted"
                aria-label={`Open ${id}`}
                title="Open the file"
                onClick={() => {
                  const line = [atOf(selection), seen()].find((one) => one?.path === id)?.line;
                  const diff = loaded.get(id)?.diff;
                  onOpen(id, line && diff && numberNow(diff, line));
                }}
              >
                <FileIcon className={isPhone ? "size-4" : "size-3"} />
              </Button>
            )}
          </>
        )}
        renderHeaderMetadata={({ id }) => {
          const file = byPath.get(id);
          const its = loaded.get(id);
          const lines = file === undefined ? undefined : linesOf(file, its);
          // It is no remark on a file that is shown, or whose lines are left out on purpose.
          const isExplained =
            its?.stored === undefined && (shownPictures(id) !== undefined || file?.folds === "noDiff");
          const remark = errors.get(id) ?? (isExplained ? undefined : its?.remark);
          return (
            <span className="flex items-center gap-2 text-2xs text-muted-foreground">
              {file?.kind === "Conflicted" && <span className="text-destructive">Conflict</span>}
              {file?.folds !== undefined && <span>{WHY_FOLDED[file.folds]}</span>}
              {remark !== undefined && (
                <Tip whenCut says={remark}>
                  <span className="max-w-64 truncate">{remark}</span>
                </Tip>
              )}
              {lines !== undefined && <DiffStat {...lines} />}
              {seenFiles !== undefined && <SeenButton path={id} {...seenFiles} />}
            </span>
          );
        }}
      />
    </div>
  );
}

/** The places in the pictures of a file that somebody has said something of, in the order in which that stands there. */
const pinsOf = (
  path: string,
  notes: ReadonlyArray<LineNote>,
  comments: ReadonlyArray<FileComment>,
): ReadonlyArray<Pin> =>
  [
    ...notes.flatMap(({ key, path: of, place, isOutdated = false }) =>
      of === path && place !== undefined ? [{ key, place, isOutdated }] : [],
    ),
    ...comments.flatMap((one) =>
      one.path === path && one._tag === "Place" ? [{ key: one.key, place: one.place, isOutdated: false }] : [],
    ),
  ].map(({ key, place, isOutdated }, index) => ({ key, place, isOutdated, number: index + 1 }));

/** What was said of a place in a picture, with the number that is there. */
const Pinned = ({ pin, children }: { readonly pin: Pin | undefined; readonly children: ReactNode }) =>
  pin === undefined ? (
    children
  ) : (
    <div
      data-pinned={pin.key}
      tabIndex={-1}
      className="relative scroll-mb-12 bg-background ps-7 outline-none focus:bg-muted/40"
    >
      <span className="absolute start-3 top-2.5 z-1">
        <PinNumber {...pin} />
      </span>
      {children}
    </div>
  );

/** The code is as wide as it is without it, and what is done in it is not done to lines. */
const Beside = ({ children }: { readonly children: ReactNode }) => (
  <div
    role="presentation"
    className="contain-inline-size border-y border-border/60 bg-background font-sans text-sm text-foreground"
    onPointerDown={(event) => {
      event.stopPropagation();
    }}
    onKeyDown={(event) => {
      event.stopPropagation();
    }}
  >
    {children}
  </div>
);

const focusable = (container: HTMLElement | null) => {
  if (container !== null) {
    container.tabIndex = 0;
  }
};

/** The line where a selection ends, which is the one that keys go on from. */
const atOf = (selection: CodeViewLineSelection | null) =>
  selection === null
    ? undefined
    : {
        path: selection.id,
        line: {
          side: SIDES[selection.range.endSide ?? selection.range.side ?? "additions"],
          number: selection.range.end,
        },
      };

/** The files that are drawn, by their paths. */
const filesIn = (view: Element) =>
  new Map(
    [...view.querySelectorAll<HTMLElement>("[data-changed-path]")].flatMap((button) => {
      const file = button.closest<HTMLElement>("diffs-container");
      return file === null ? [] : [[button.dataset["changedPath"] ?? "", file] as const];
    }),
  );

/** The file whose header a click is on, but not on a control in it. */
function headerUnder(event: MouseEvent): string | undefined {
  const path = event.composedPath();
  if (path.some((node) => node instanceof HTMLButtonElement || node instanceof HTMLAnchorElement)) {
    return undefined;
  }
  const header = path.find((node) => node instanceof HTMLElement && node.hasAttribute("data-diffs-header"));
  const root = header instanceof HTMLElement ? header.getRootNode() : undefined;
  // What we put into a header is in the host of its shadow.
  return root instanceof ShadowRoot
    ? root.host.querySelector<HTMLElement>("[data-changed-path]")?.dataset["changedPath"]
    : undefined;
}

function SeenButton({ path, of, onMark }: SeenFiles & { readonly path: string }) {
  const isPhone = useIsPhone();
  const now = of(path);
  const isSeen = now === "seen";
  return (
    <Button
      size={isPhone ? "sm" : "xs"}
      variant="ghost-muted"
      aria-label={`Seen ${path}`}
      aria-pressed={isSeen}
      title={now === "changed" ? "It has changed since you saw it" : isSeen ? "You have seen it" : "Mark as seen"}
      disabled={onMark === undefined}
      className={isSeen ? "text-foreground" : undefined}
      onClick={() => {
        onMark?.(path, !isSeen);
      }}
    >
      {isSeen ? <CircleCheckIcon className="text-success-foreground" /> : <CircleIcon />}
      {now === "changed" ? (isPhone ? "Changed" : "Changed since") : !isPhone && "Seen"}
    </Button>
  );
}

interface FoldButtonProps {
  readonly path: string;
  readonly folded: boolean;
  /** Whether its changes are to be loaded once it is near. */
  readonly waits: boolean;
  readonly onNear: (path: string) => void;
  readonly onToggle: (path: string) => void;
}

function FoldButton({ path, folded, waits, onNear, onToggle }: FoldButtonProps) {
  const label = `${folded ? "Expand" : "Collapse"} ${path}`;
  return (
    <Button
      ref={(button) => {
        if (button === null || !waits) {
          return undefined;
        }
        return tellNear(button, 600, () => {
          onNear(path);
        });
      }}
      size="icon-micro"
      variant="ghost"
      className="-ms-0.5"
      aria-label={label}
      aria-expanded={!folded}
      data-changed-path={path}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(path);
      }}
    >
      {folded ? (
        <ChevronRightIcon className="size-4 text-faint-foreground" />
      ) : (
        <ChevronDownIcon className="size-4 text-faint-foreground" />
      )}
    </Button>
  );
}
