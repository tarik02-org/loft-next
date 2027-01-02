import type { AttachmentId } from "@loft/domain/Attachment";
import type { CredentialRef } from "@loft/domain/Credential";
import { MAX_CAPTURE_TEXT } from "@loft/domain/Capture";
import { citedBelow } from "@loft/domain/Mention";
import { writerOf } from "@loft/domain/Speaker";
import { isMessage } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";

import { documentOf } from "@loft/domain/documentOf";
import type { MessageDraft } from "#/message/drafts.ts";

/** A message that was sent, as it was before that. */
export function draftOf(
  /** With the position of the message, or the ID of one that no agent has. */
  { threadId, position }: { readonly threadId: Thread.ThreadId; readonly position: number | string },
  { text, attachments = [], captures = [], lineComments = [], folders = [], credentials = [] }: Thread.UserItem,
  /** The secrets that its thread has by now: one that was deleted or taken back since is not given anew. */
  given: ReadonlySet<CredentialRef>,
): MessageDraft {
  // Citations and comments on lines are told apart by it in one list, and also from those of other threads.
  const keyOf = (part: string, index: number) => `${threadId} ${position} ${part} ${index}`;
  const filesOf = (ids: ReadonlyArray<AttachmentId>) => attachments.filter(({ id }) => ids.includes(id));
  const { body, citations } = citedBelow(text);
  const kept = credentials.filter(({ ref }) => given.has(ref));
  const captured = new Set(captures.flatMap(({ attachmentIds }) => attachmentIds));
  return {
    document: body === "" ? null : documentOf(body),
    files: attachments.filter(({ id }) => !captured.has(id)),
    ...(citations.length === 0
      ? {}
      : {
          citations: citations.map(({ id, label, comment }, index) => ({
            key: keyOf("citation", index),
            id,
            label,
            comment,
          })),
        }),
    ...(lineComments.length === 0
      ? {}
      : {
          lineComments: lineComments.map(({ environment: _environment, repository: _repository, ...one }, index) => ({
            ...one,
            key: keyOf("line", index),
          })),
        }),
    ...(folders.length === 0 ? {} : { folders }),
    ...(kept.length === 0
      ? {}
      : {
          secrets: kept.map(({ ref, kind }, index) => ({
            _tag: "Stored",
            key: keyOf("secret", index),
            ref,
            kind,
          })),
        }),
    ...(captures.length === 0
      ? {}
      : {
          captures: captures.map(({ attachmentIds, ...capture }) => ({
            ...capture,
            // Signs for hidden characters may have made it longer than what can be sent.
            text: capture.text.slice(0, MAX_CAPTURE_TEXT),
            files: filesOf(attachmentIds),
          })),
        }),
  };
}

/** One that is to be sent anew: the files of what it quotes come along by themselves then. */
export function draftAgain(...[at, content, given]: Parameters<typeof draftOf>): MessageDraft {
  const { files, ...draft } = draftOf(at, content, given);
  const quoted = new Set((content.citations ?? []).flatMap((one) => (one.files ?? []).map(({ id }) => id)));

  return { ...draft, files: files.filter(({ id }) => !quoted.has(id)) };
}

/** What is said while a version is shown that has nothing yet of what makes it one. */
export function untakenSaid({ isOfSummary, isWholeEmpty, shown }: Thread.Versions) {
  // Beside a summary, a version without anything is none to choose: the note of the summary leads there.
  if (isWholeEmpty === true && shown === 0) {
    return undefined;
  }
  return isOfSummary === true
    ? ({ tone: "plain", title: `Continues from the ${shown === 0 ? "summary" : "full thread"}` } as const)
    : ({ tone: "warning", title: "The agent hasn't seen this version" } as const);
}

/** Whether it may have versions: what an automation sent has some from when it could be sent again. */
const isSent = ({ content }: Thread.Item) =>
  content._tag === "User" && ["person", "automation"].includes(writerOf(content));

/**
 * The versions of each message, by its position. Those whose message no agent has taken are under `undefined`, and those
 * where nothing is read of the thread are left out: `isHere` says whether what comes after a position is.
 */
export const versionsByMessage = (
  items: ReadonlyArray<Thread.Item>,
  places: ReadonlyArray<Thread.Versions>,
  isHere: (after: number) => boolean,
): ReadonlyMap<number | undefined, Thread.Versions> =>
  new Map(
    places
      .filter((place) => isHere(place.after))
      .map((place) => [items.find((item) => item.position > place.after && isSent(item))?.position, place]),
  );

/** The first summary since anything was said, where the conversation can go on from the whole again. */
export function summaryAtEnd(items: ReadonlyArray<Thread.Item>): number | undefined {
  const last = items.findLastIndex(
    ({ content }) => ["Assistant", "ToolResult"].includes(content._tag) || isMessage(content),
  );
  return items.slice(last + 1).find(({ content }) => content._tag === "Compaction")?.position;
}

/** The last message that the person wrote; nothing where a later one may stand in what is not read. */
export const lastWritten = (
  items: ReadonlyArray<Thread.Item>,
  gaps: ReadonlyArray<{ readonly after: number }>,
): number | undefined => {
  const last = items.findLast(({ content }) => content._tag === "User" && writerOf(content) === "person")?.position;
  return last !== undefined && gaps.some(({ after }) => after >= last) ? undefined : last;
};
