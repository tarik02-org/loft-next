import type { ChangesOf, Commented } from "@loft/domain/LineComment";
import type { Loaded } from "@loft/domain/changes";
import { areInOneHunk, linesIn, mayBeLeftOut, nearestIn, rangeOf } from "@loft/domain/commentedLines";
import { afterDrawn } from "@loft/ui/ChangesView";
import type { ChangesViewHandle, Commenting, FileComment, LineNote, LineSelection } from "@loft/ui/ChangesView";
import { LineCommentField } from "@loft/ui/LineCommentField";
import { Button } from "@loft/ui/button";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { LINES, areSameChanges, useLineNotes } from "../client/lineComments.ts";
import type { DraftLineComment } from "../client/lineComments.ts";
import { MARKED_MILLISECONDS, useWanted } from "../client/wanted.ts";
import { useLines } from "../web/Lines.ts";

export function useWantedLines(of: ChangesOf | undefined): Commented | undefined {
  const { wanted: wantedLines } = useLines();
  const wanted = useWanted(wantedLines, LINES);
  return wanted !== undefined && of !== undefined && areSameChanges(wanted.of, of) ? wanted : undefined;
}

const NOTHING_SAID: ReadonlyArray<LineNote> = [];

interface CommentingOptions {
  readonly of: ChangesOf;
  /** Nothing while it is not known which files there are. */
  readonly paths: ReadonlyArray<string> | undefined;
  readonly loaded: ReadonlyMap<string, Loaded>;
  /** Whether the view is there, which may wait for the changes of a file. */
  readonly isShown: boolean;
  /** Changes of spaces are left out, so that lines may be missing which have not changed. */
  readonly isWithoutSpaces?: boolean;
  readonly viewer: RefObject<ChangesViewHandle | null>;
  /** Has a file be whole, as something may be at a line that its changes leave out. Answers whether that may still come. */
  readonly askWhole: (path: string) => boolean;
  readonly mayCome: (path: string) => boolean;
  /** What others have said, which may be at such a line too. */
  readonly said?: ReadonlyArray<LineNote> | undefined;
  /** Why nothing can be said to others at such a line. */
  readonly onlyNearChanges?: string | undefined;
  /** Unfolds a file and loads its changes. */
  readonly onReveal: (path: string) => void;
  /** The wanted lines are not in these changes; answers whether they are looked for elsewhere. */
  readonly onMissing?: () => boolean;
  /** What says a comment to others, where that can be done. */
  readonly saying?: Saying | undefined;
}

/** Draws the button that says a comment to others, and calls `onDone` once it is said. */
export type Saying = (comment: DraftLineComment, onDone: () => void) => ReactNode;

/** Comments on lines of changes and on whole files, which go with the message that somebody writes. */
export function useCommenting({
  of,
  paths,
  loaded,
  isShown,
  isWithoutSpaces = false,
  viewer,
  askWhole,
  mayCome,
  said = NOTHING_SAID,
  onlyNearChanges,
  onReveal,
  onMissing,
  saying,
}: CommentingOptions): {
  readonly commenting: Commenting;
  readonly notice: { readonly text: string; readonly dismiss: () => void } | undefined;
} {
  const { comments: lineComments, wanted: wantedLines } = useLines();
  /** There the message is on another page, and nobody would see what is in it. */
  const staysHere = useIsPhone() && saying !== undefined;
  const notes = useLineNotes({ of, loaded, lineComments, isWithoutSpaces, staysHere });
  const { all, written, fresh } = notes;
  const [selection, setSelection] = useState<LineSelection | null>(null);
  const [notice, setNotice] = useState<string>();

  const wanted = useWantedLines(of);
  const mark = (marked: LineSelection) => {
    setSelection(marked);
    window.setTimeout(() => {
      setSelection((current) => (current === marked ? null : current));
    }, MARKED_MILLISECONDS);
  };
  const show = useEffectEvent((commented: Commented, files: ReadonlyArray<string>, known: typeof loaded) => {
    const { path } = commented;
    const isThere = files.includes(path);
    if (isThere) {
      onReveal(path);
    }
    const file = known.get(path);
    const diff = file?.diff;
    if (isThere && (diff === undefined || viewer.current === null)) {
      return;
    }
    const lines = commented._tag === "Lines" ? commented : undefined;
    const now = file && lines && linesIn(file, lines);
    if (diff !== undefined && lines !== undefined && mayBeLeftOut(diff, lines) && askWhole(path)) {
      return;
    }
    const isFound = isThere && (lines === undefined || now !== undefined);
    if (!isFound && onMissing?.() === true) {
      return;
    }
    wantedLines.done(LINES);
    const range = lines && rangeOf(now ?? lines);
    const near = diff && range && nearestIn(diff, { number: range.end, side: range.endSide });
    // It has the file unfolded only then, and is where it was before.
    afterDrawn(() => {
      setNotice(isFound ? undefined : isThere ? "These lines have changed since." : `${path} no longer has changes.`);
      if (now !== undefined && range !== undefined) {
        mark({ id: path, range });
      }
      if (isThere) {
        const go = () => {
          viewer.current?.scrollTo(
            near === undefined || range === undefined
              ? { type: "item", id: path, align: "start" }
              : { type: "line", id: path, lineNumber: near, side: range.endSide, align: "center" },
          );
        };
        go();
        // Of what was not drawn yet it only guessed how high it is.
        afterDrawn(go);
      }
    });
  });
  useEffect(() => {
    if (wanted !== undefined && paths !== undefined && (isShown || paths.length === 0)) {
      show(wanted, paths, loaded);
    }
  }, [wanted, paths, loaded, isShown]);
  const askFor = useEffectEvent((comments: typeof all, others: typeof said, known: typeof loaded) => {
    const isAway = ({ path, line, isOutdated = false }: LineNote) => {
      const diff = known.get(path)?.diff;
      return (
        line !== undefined &&
        !isOutdated &&
        diff?.isPartial === true &&
        !areInOneHunk(diff, { first: line, last: line })
      );
    };
    const isLeftOut = (one: DraftLineComment) => {
      const diff = known.get(one.path)?.diff;
      return diff !== undefined && one._tag === "Lines" && mayBeLeftOut(diff, one);
    };
    const wantedPaths = [...comments.filter(isLeftOut), ...others.filter(isAway)].map(({ path }) => path);
    for (const path of new Set(wantedPaths)) {
      askWhole(path);
    }
  });
  useEffect(() => {
    askFor(all, said, loaded);
  }, [all, said, loaded]);

  const leave = (one: DraftLineComment, isByKey: boolean) => {
    if (isByKey) {
      // The field hears of it as it loses the focus.
      if (one._tag === "Lines") {
        const { end, endSide } = rangeOf(one);
        setSelection({ id: one.path, range: { start: end, side: endSide, end, endSide } });
      }
      viewer.current?.focus();
      return;
    }
    notes.leave(one);
  };
  const byKey = new Map(all.map((one) => [one.key, one]));
  return {
    notice: notice === undefined ? undefined : { text: notice, dismiss: () => setNotice(undefined) },
    commenting: {
      all,
      selection,
      onSelect: setSelection,
      onChoose: (path, place) => {
        setNotice(undefined);
        notes.open(crypto.randomUUID(), path, place);
      },
      draw: ({ key }: FileComment, isChanged) => {
        const one = byKey.get(key);
        const isNoted = written.some((note) => note.key === key);
        // One that is in the message can be said to others all the same, and is not in it then.
        const diff = one && loaded.get(one.path)?.diff;
        const lines = one?._tag === "Lines" ? one : undefined;
        const notTaken =
          onlyNearChanges !== undefined && diff !== undefined && lines !== undefined && !areInOneHunk(diff, lines)
            ? onlyNearChanges
            : undefined;
        const isComing = diff !== undefined && lines !== undefined && mayCome(lines.path) && mayBeLeftOut(diff, lines);
        const canSay = saying !== undefined && notTaken === undefined && one !== undefined && one.comment.trim() !== "";
        return one === undefined ? null : (
          <LineCommentField
            commented={one}
            comment={one.comment}
            isChanged={isChanged && !isWithoutSpaces && !isComing}
            isFresh={key === fresh}
            onChange={(comment) => {
              notes.change(one, comment);
            }}
            onLeave={(isByKey) => {
              leave(one, isByKey);
            }}
            onRemove={() => {
              notes.remove(key);
            }}
          >
            {notTaken !== undefined && <p className="mt-1 text-xs text-muted-foreground">{notTaken}</p>}
            {(isNoted || canSay) && (
              <div className="mt-2 flex flex-wrap justify-end gap-2 max-md:-me-7 pointer-coarse:-me-14 max-md:pointer-coarse:-me-21 max-md:[&>button]:h-11 max-md:[&>button]:flex-1 max-md:[&>button]:text-base">
                {canSay &&
                  saying(one, () => {
                    notes.remove(key);
                  })}
                {isNoted && (
                  <Button
                    size="xs"
                    // The field would lose the focus first, and the keyboard would take the button away.
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={notes.giveToAgent}
                  >
                    {written.length === 1 ? "To the agent" : `All ${written.length} to the agent`}
                  </Button>
                )}
              </div>
            )}
          </LineCommentField>
        );
      },
    },
  };
}
