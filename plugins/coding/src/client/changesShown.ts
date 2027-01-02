import { fileId } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type { ChangedFile } from "@loft/domain/Repository";
import type { Carried } from "@loft/plugin/client/Carried";
import * as PosixPath from "@loft/utils/PosixPath";

import type { Checkout } from "../Changes.ts";

// Which changes are read, and when there is enough of them to be drawn.

/** Loaded at once, before anybody looks for them. */
const FIRST = 4;

interface Looking {
  /** Files that somebody is near to, or was led to. */
  readonly near: ReadonlySet<string>;
  readonly folded: Pick<ReadonlySet<string>, "has">;
  /** The file that the view begins at, if not at the top. */
  readonly start: string | undefined;
  /** Whether somebody looks for words in all of them. */
  readonly isSearched: boolean;
}

/** The files whose lines are read. Nobody sees those of a folded one, but they are searched. */
export const filesRead = (
  files: ReadonlyArray<ChangedFile>,
  { near, folded, start, isSearched }: Looking,
): ReadonlyArray<ChangedFile> =>
  files.filter(
    ({ path }, index) => isSearched || ((index < FIRST || near.has(path) || path === start) && !folded.has(path)),
  );

interface Read {
  readonly loaded: Pick<ReadonlyMap<string, unknown>, "has">;
  readonly errors: Pick<ReadonlyMap<string, unknown>, "has">;
}

/** Whether the view can begin where it was: the lines of that file are needed to scroll to one of them. */
export const canBegin = (
  files: ReadonlyArray<ChangedFile>,
  { folded, start }: Pick<Looking, "folded" | "start">,
  { loaded, errors }: Read,
): boolean => files.length > 0 && (start === undefined || folded.has(start) || loaded.has(start) || errors.has(start));

/** What a message gets of a checkout as a whole: its top folder, as from the tab Files. */
export const carriedCheckout = (projectId: ProjectId, { id, path }: Pick<Checkout, "id" | "path">): Carried => ({
  mention: {
    kind: "file",
    id: fileId(projectId, { place: { _tag: "Repository", repositoryId: id }, path: "" }),
    label: PosixPath.name(path),
  },
  path,
});

/** What a message gets of files and folders among the changes, by their paths in the repository. */
export const carriedChanges = (
  projectId: ProjectId,
  { id, path: folder }: Pick<Checkout, "id" | "path">,
  paths: ReadonlyArray<string>,
): ReadonlyArray<Carried> =>
  paths.map((path) => ({
    mention: {
      kind: "file",
      id: fileId(projectId, { place: { _tag: "Repository", repositoryId: id }, path }),
      label: `${PosixPath.name(path)}${path.endsWith("/") ? "/" : ""}`,
    },
    path: `${folder}/${path}`,
  }));
