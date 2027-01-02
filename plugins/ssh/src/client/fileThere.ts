import { mimeTypeOf } from "@loft/domain/mimeType";
import * as UrlPath from "@loft/utils/UrlPath";

import type { HostFile } from "../HostFile.ts";

type Other = Extract<HostFile, { readonly _tag: "Other" }>;
const WORDS: Readonly<Record<Other["why"], string>> = {
  folder: "This is a folder.",
  large: "This file is too long to show here.",
  noText: "This isn't a text file.",
};

/** Whether it is a file that is there, and has a size and can be downloaded. */
export const isFileThere = (there: HostFile | undefined): there is Exclude<HostFile, { readonly _tag: "Gone" }> =>
  there !== undefined && there._tag !== "Gone" && !(there._tag === "Other" && there.why === "folder");

/** The address of a picture, which is another one once that has changed. */
export const pictureOf = (path: string, there: HostFile, url: string): string | undefined =>
  there._tag === "Other" && there.why !== "folder" && mimeTypeOf(path).startsWith("image/")
    ? UrlPath.make`${UrlPath.raw(url)}&at=${there.modifiedAt}`
    : undefined;

/** What is said of one that is not shown. */
export const wordsOf = (there: HostFile): string =>
  there._tag === "Other" ? WORDS[there.why] : "This file no longer exists.";
