import { showHidden } from "./hiddenText.ts";
import type { ChangedFile } from "./Repository.ts";
import type { FileDiffMetadata } from "@pierre/diffs";

import type { LoadedFrom } from "./changes.ts";
import * as LfsPointer from "./LfsPointer.ts";

const TYPES: Readonly<Record<ChangedFile["kind"], FileDiffMetadata["type"]>> = {
  Added: "new",
  Untracked: "new",
  Modified: "change",
  Conflicted: "change",
  Renamed: "rename-changed",
  Deleted: "deleted",
};

const nameIn = (path: string) => showHidden(path);

/** What stands for a file whose changes are not here, or cannot be shown. */
export const emptyDiff = ({ path, from, kind }: ChangedFile): FileDiffMetadata => ({
  name: nameIn(path),
  ...(from === null ? {} : { prevName: nameIn(from) }),
  type: TYPES[kind],
  hunks: [],
  additionLines: [],
  deletionLines: [],
  additionCharacterCount: 0,
  deletionCharacterCount: 0,
  splitLineCount: 0,
  unifiedLineCount: 0,
  isPartial: true,
});

/**
 * `read` is `processFile` of `@pierre/diffs`, given by who has it: the library needs more of its engine than a native app
 * has, as soon as it is loaded.
 */
export const loadedWith =
  (read: (text: string, options: { readonly isGitDiff: true }) => FileDiffMetadata | undefined): LoadedFrom =>
  (file, { text, isTooLong }) => {
    const stored = LfsPointer.inPatch(text);
    if (stored !== undefined) {
      return { diff: emptyDiff(file), remark: LfsPointer.say(stored), isBinary: true, stored, source: text };
    }

    // Agents write code that a person approves by what they see of it.
    const parsed = text.includes("\n@@ ") ? read(showHidden(text), { isGitDiff: true }) : undefined;
    if (parsed === undefined) {
      const isBinary = text.includes("\nBinary files ");
      const remark = isTooLong
        ? "Too long to show"
        : file.kind === "Renamed" || text.includes("\nold mode ")
          ? undefined
          : isBinary
            ? "Not text"
            : "Empty";
      return { diff: emptyDiff(file), remark, isBinary, isTooLong, source: text };
    }
    const { path, from } = file;
    // Git quotes odd names in a patch, and says /dev/null for one that is not tracked.
    return {
      diff: {
        ...parsed,
        ...(from === null ? {} : { prevName: nameIn(from) }),
        name: nameIn(path),
        type: TYPES[file.kind],
      },
      remark: undefined,
      source: text,
    };
  };
