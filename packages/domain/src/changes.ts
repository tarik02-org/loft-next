import type { ChangedFile, Patch } from "./Repository.ts";
import type { FileDiffMetadata } from "@pierre/diffs";
import type { GitStatus } from "@pierre/trees";

import type { LfsPointers } from "./LfsPointer.ts";

/** A file's changes as they are drawn. */
export interface Loaded {
  readonly diff: FileDiffMetadata;
  /** Why there is nothing to see. */
  readonly remark: string | undefined;
  /** What is in it is no text, so that only its bytes say what has changed. */
  readonly isBinary?: boolean;
  /** It has lines, and is too long for them to be here. */
  readonly isTooLong?: boolean;
  /** Where Git LFS has those. */
  readonly stored?: LfsPointers;
  /** By which it is known whether anything in the file is new. */
  readonly source: string;
  /** Whether the lines that the changes leave out can be read. Nobody knows what stands there before that. */
  readonly canBeWhole?: boolean;
}

/** Reads the patch of a file. With what, is a matter of who draws it: `patch.ts`. */
export type LoadedFrom = (file: ChangedFile, patch: Patch) => Loaded;

export interface Lines {
  readonly added: number;
  readonly removed: number;
}

/** As git counted them, or else what can be counted here; nothing while that is not known, and for a file without any. */
export function linesOf({ added, removed }: ChangedFile, loaded: Loaded | undefined): Lines | undefined {
  // So it is said of pictures, and of files that only have another name.
  if (loaded?.isBinary === true || (added === 0 && removed === 0)) {
    return undefined;
  }
  if (added !== null && removed !== null) {
    return { added, removed };
  }
  return loaded === undefined || loaded.diff.hunks.length === 0
    ? undefined
    : {
        added: loaded.diff.hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0),
        removed: loaded.diff.hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0),
      };
}

const TREE_STATUS: Readonly<Record<ChangedFile["kind"], GitStatus>> = {
  Added: "added",
  Untracked: "untracked",
  Modified: "modified",
  Conflicted: "modified",
  Renamed: "renamed",
  Deleted: "deleted",
};
export const treeStatusOf = ({ kind }: ChangedFile): GitStatus => TREE_STATUS[kind];

/** All folders that files are in, with a slash at the end, as the tree names them. */
export function foldersOf(paths: ReadonlyArray<string>): ReadonlyArray<string> {
  const folders = new Set<string>();
  for (const path of paths) {
    for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
      folders.add(path.slice(0, slash + 1));
    }
  }
  return [...folders];
}
