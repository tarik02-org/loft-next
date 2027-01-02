import { type Attachment, IMAGE_TYPES, isImage } from "./Attachment.ts";

const VIDEOS = new Map([
  ["mp4", "video/mp4"],
  ["webm", "video/webm"],
  ["mov", "video/quicktime"],
]);
const SOUNDS = new Map([
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["m4a", "audio/mp4"],
  ["flac", "audio/flac"],
  ["weba", "audio/webm"],
]);
const SOUND_TYPES = new Set(SOUNDS.values());
const VIDEO_TYPES = new Set(VIDEOS.values());

/** The types a browser or the app itself shows; anything else is only downloaded. */
const TYPES: ReadonlyMap<string, string> = new Map([
  ...IMAGE_TYPES,
  ...VIDEOS,
  ...SOUNDS,
  ["svg", "image/svg+xml"],
  ["pdf", "application/pdf"],
  ["json", "application/json"],
  ["html", "text/html"],
  ["csv", "text/csv"],
  ["md", "text/markdown"],
  ["txt", "text/plain"],
  ["log", "text/plain"],
]);

export const mimeTypeOf = (name: string): string =>
  TYPES.get(name.split(".").at(-1)?.toLowerCase() ?? "") ?? "application/octet-stream";

/** Older videos were stored as downloads without a type. */
export const videoTypeOf = ({ name, mimeType }: Pick<Attachment, "name" | "mimeType">): string | undefined => {
  const type = mimeType === "application/octet-stream" && name.includes(".") ? mimeTypeOf(name) : mimeType;
  return VIDEO_TYPES.has(type) ? type : undefined;
};

export const isSound = ({ mimeType }: Pick<Attachment, "mimeType">): boolean => SOUND_TYPES.has(mimeType);

/** How a file is looked at, if it is one to look at. */
export const mediaKindOf = (file: Pick<Attachment, "name" | "mimeType">): "picture" | "video" | undefined =>
  isImage(file) ? "picture" : videoTypeOf(file) === undefined ? undefined : "video";

/** The same by its name alone, for one that may be a drawing or a sound as well. */
export const shownAs = (name: string): "picture" | "video" | "sound" | undefined => {
  const mimeType = mimeTypeOf(name);
  return mimeType.startsWith("image/")
    ? "picture"
    : VIDEO_TYPES.has(mimeType)
      ? "video"
      : SOUND_TYPES.has(mimeType)
        ? "sound"
        : undefined;
};

/** With its dot; nothing for a type that is not known here. */
export const extensionOf = (mimeType: string): string => {
  const found = [...TYPES].find(([, type]) => type === mimeType)?.[0];
  return found === undefined ? "" : `.${found}`;
};
