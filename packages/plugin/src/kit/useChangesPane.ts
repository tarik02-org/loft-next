import type { ChangesOf } from "@loft/domain/LineComment";
import type { ChangedFile } from "@loft/domain/Repository";
import type { Loaded } from "@loft/domain/changes";
import { inTreeOrder } from "@loft/domain/treeOrder";
import type { ChangesViewHandle, LineNote, SeenFiles } from "@loft/ui/ChangesView";
import type { CarryRows } from "@loft/ui/treeView";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useWholeFiles } from "@loft/ui/wholeFiles";
import type { ReadWhole } from "@loft/ui/wholeFiles";
import { useEffect, useEffectEvent, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import { useChangesLooks, useFolding, useTestFiles } from "../client/changesView.ts";
import { leftOutOf } from "../client/leftOut.ts";
import type { ChangedPictures } from "./ChangedPicture.tsx";
import { useChangesView } from "./changesView.ts";
import { useCommenting } from "./lineComments.tsx";
import type { Saying } from "./lineComments.tsx";
import { useFindInChanges } from "./useFindInChanges.ts";

export interface ChangesPaneProps {
  /** Whose changes they are, for comments on their lines. */
  readonly of: ChangesOf;
  readonly wanted?: { readonly path: string; readonly done: () => void } | undefined;
  /** In any order. Nothing until they were read once. */
  readonly files: ReadonlyArray<ChangedFile> | undefined;
  readonly loaded: ReadonlyMap<string, Loaded>;
  /** Why the changes of single files could not be read. */
  readonly errors?: ReadonlyMap<string, string>;
  /** Why the files could not be read, now or at first. */
  readonly problem?: ReactNode;
  /** Said where no file is changed. */
  readonly nothing: string;
  /** Whether there are more files than these. */
  readonly isCut?: boolean;
  /** Whether the view can be drawn at the place where it was, see `fileToShow`. */
  readonly isReady?: boolean;
  /** What stands at lines besides the comments of the person's message. */
  readonly notes?: ReadonlyArray<LineNote>;
  /**
   * For who has the bar elsewhere, with `ChangesLooks` and a button for the tree of files. That lies over the changes where
   * there is little room, and goes once a file was chosen.
   */
  readonly tree?: { readonly isOn: boolean; readonly onHide: () => void };
  /** What stands at the left of the bar, which is then there without files too. */
  readonly left?: ReactNode;
  /** Buttons and numbers before those that all changes have. */
  readonly before?: ReactNode;
  /** Whether changes of spaces alone can be left out. */
  readonly canHideSpaces?: boolean;
  /** A file comes near what is in sight, or somebody is led to it. */
  readonly onNear?: (path: string) => void;
  /** Somebody looks through the lines of all files, also of those that are folded or far away, or does not any more. */
  readonly onLook?: (isLooking: boolean) => void;
  /** Reads all of a file, for who wants to see the lines that have not changed. */
  readonly readWhole?: ReadWhole;
  /** Shows a file as it is now, at a line if somebody is at one. */
  readonly onOpen?: (path: string, line: number | undefined) => void;
  /** Where pictures are that changed, by their paths. */
  readonly pictures?: (path: string) => ChangedPictures | undefined;
  /** Whether it shows one that is deleted as it was. */
  readonly opensDeleted?: boolean;
  /** For files that a message can speak of. */
  readonly onCarry?: CarryRows;
  /** Lines that somebody is led to are not in these changes; answers whether they are looked for elsewhere. */
  readonly onMissing?: () => boolean;
  /** For changes that others speak of too: says a comment on lines to them. */
  readonly saying?: Saying;
  /** Why nothing can be said to them at a line that these changes left out, if that is so. */
  readonly onlyNearChanges?: string | undefined;
  /** For changes where the person marks what they have seen. */
  readonly seen?: SeenFiles;
}

const NO_FILES: ReadonlyArray<ChangedFile> = [];
const NO_ERRORS: ReadonlyMap<string, string> = new Map();

/** What a person does with changes of files, for who draws them. */
export function useChangesPane({
  of,
  wanted,
  files: given,
  loaded: read,
  errors = NO_ERRORS,
  isCut = false,
  isReady = true,
  notes,
  tree: treeElsewhere,
  canHideSpaces = false,
  onNear,
  onLook,
  readWhole,
  onMissing,
  saying,
  onlyNearChanges,
  seen,
}: ChangesPaneProps) {
  const { loaded, whole, ask, mayCome } = useWholeFiles(read, readWhole);
  const all = useMemo(() => (given === undefined ? undefined : inTreeOrder(given)), [given]);
  const { split, wrap, tree, spaces } = useChangesLooks();
  const { folded: foldedByHand, scroll, treeView } = useChangesView();
  const folded = useFolding(foldedByHand, given ?? NO_FILES, (path) => seen?.of(path) === "seen");
  const viewer = useRef<ChangesViewHandle>(null);
  const isPhone = useIsPhone();
  const hasBar = treeElsewhere === undefined;
  const isTreeShown = treeElsewhere?.isOn ?? (tree.isOn && !isPhone);
  const { shown: files, show, setAreShown } = useTestFiles(all);
  const hasFiles = all !== undefined && all.length > 0;
  const near = (path: string) => {
    onNear?.(path);
  };
  const reveal = (path: string) => {
    near(path);
    show(path);
    if (folded.has(path)) {
      folded.toggle(path);
    }
  };
  const toTop = (path: string) => viewer.current?.scrollTo({ type: "item", id: path, align: "start" });
  const unfolding = useRef<string>(undefined);
  const goTo = (path: string) => {
    unfolding.current = folded.has(path) ? path : undefined;
    reveal(path);
    toTop(path);
  };
  useEffect(() => {
    const path = unfolding.current;
    // One at the end can't stand at the top before its lines are there.
    if (path !== undefined && !folded.has(path) && loaded.has(path)) {
      unfolding.current = undefined;
      toTop(path);
    }
  });

  const { warning, ...leftOut } = leftOutOf({
    all: all ?? NO_FILES,
    shown: files ?? NO_FILES,
    folded: (files ?? NO_FILES).filter(({ path }) => folded.isUnread(path)),
    loaded,
  });

  const lead = useEffectEvent(goTo);
  const unfold = useEffectEvent(reveal);
  const isFolded = wanted !== undefined && folded.has(wanted.path);
  useEffect(() => {
    if (wanted === undefined || all === undefined || !isReady) {
      return;
    }
    const { path, done } = wanted;
    if (all.some((file) => file.path === path)) {
      if (isFolded || !files?.some((file) => file.path === path)) {
        unfold(path);
        return;
      }
      lead(path);
    }
    done();
  }, [wanted, files, all, isFolded, isReady]);

  const { commenting, notice } = useCommenting({
    of,
    paths: all?.map(({ path }) => path),
    loaded,
    isShown: hasFiles && isReady,
    isWithoutSpaces: canHideSpaces && !spaces.isOn,
    viewer,
    askWhole: ask,
    mayCome,
    said: notes,
    onlyNearChanges,
    onReveal: reveal,
    ...(onMissing === undefined ? {} : { onMissing }),
    saying,
  });
  const find = useFindInChanges({
    files: files !== undefined && files.length > 0 && isReady ? files : undefined,
    loaded,
    errors,
    isCut,
    viewer,
    scroll,
    onReveal: reveal,
    onLook,
  });
  return {
    isPhone,
    errors,
    find,
    loaded,
    whole,
    all,
    files,
    warning,
    leftOut: {
      ...leftOut,
      showHidden: () => {
        setAreShown(true);
      },
      unfold: folded.openUnread,
    },
    hasFiles,
    hasBar,
    isTreeShown,
    looks: { split, wrap, tree },
    folded,
    scroll,
    treeView,
    viewer,
    near,
    goTo,
    commenting,
    notice,
  };
}
