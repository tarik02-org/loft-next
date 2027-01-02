import { storable } from "@loft/database/storable";
import type * as Attachment from "@loft/domain/Attachment";
import * as Mention from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";

const LONGEST = 80;
export const shortened = (title: string): string =>
  storable(title.length > LONGEST ? `${title.slice(0, LONGEST - 1).trimEnd()}…` : title);

/** What a thread is called by its first message. */
export const titleOf = (
  {
    text,
    captures,
    lineComments,
    folders,
    recording,
  }: Pick<Thread.SendMessage, "text" | "captures" | "lineComments" | "folders" | "recording">,
  files: ReadonlyArray<Attachment.Attachment>,
) => {
  const said = [Mention.withPlainMentions(text), ...(lineComments ?? []).map(({ comment }) => comment)];
  const [first = ""] = (said.find((one) => one.trim() !== "") ?? "").trim().split("\n");
  // Titles are plain: without the signs of formatting around words, or before the line.
  const line = first
    .replace(/^(?:#{1,6}|>|[-*]|\d+\.) +/, "")
    .replace(/(?<sign>\*\*|~~|`)(?<words>\S(?:.*?\S)?)\k<sign>/g, "$<words>");
  const title =
    line === ""
      ? (captures?.[0]?.title ??
        files.find(({ id }) => id !== recording?.attachmentId)?.name ??
        lineComments?.[0]?.path ??
        folders?.[0]?.path ??
        (recording === undefined ? "New thread" : "Voice message"))
      : line;
  return shortened(title);
};

/** Without what forking adds, so that a fork of a fork is not called one twice. */
export const forkedTitle = (title: string, taken: ReadonlySet<string>): string => {
  const name = title.replace(/ fork(?: \d+)?$/, "");
  for (let count = 1; ; count += 1) {
    const forked = `${name} fork${count === 1 ? "" : ` ${count}`}`;
    if (!taken.has(forked)) {
      return forked;
    }
  }
};
