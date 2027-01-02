import type { Attachment, AttachmentId } from "@loft/domain/Attachment";
import { isAttached, renderMention, replaceMentions, withCitations } from "@loft/domain/Mention";
import type { MessageFolder, SendMessage } from "@loft/domain/Thread";
import { changeDraft, draftNow } from "@loft/plugin/client/view";
import type { ViewStore } from "@loft/plugin/client/view";

import { keyOfFile, thingNamed } from "#/message/attached.ts";
import { MessageDraft } from "#/message/drafts.ts";
import type { ComingFile, DraftFile } from "#/message/drafts.ts";
import { sentSecrets } from "#/message/messageSecrets.ts";
import type { Upload } from "#/message/uploads.ts";

// The draft is all there is of a message until it is sent. What a page knows beside it is only how far its uploads are.

export const NOTHING: MessageDraft = { document: null, files: [] };

export const isNothing = ({
  document,
  files,
  coming = [],
  captures = [],
  citations = [],
  lineComments = [],
  folders = [],
  secrets = [],
}: MessageDraft): boolean =>
  document === null &&
  [files, coming, captures, citations, lineComments, folders, secrets].every((all) => all.length === 0);

/** Where a message that is being written is kept: the views of its project, and the name that it has there. */
export interface DraftPlace {
  readonly store: ViewStore;
  readonly name: string;
}

export const messageNow = ({ store, name }: DraftPlace): MessageDraft => draftNow(store, name, MessageDraft) ?? NOTHING;

/** Goes by the latest there is, also by what is not drawn yet, and answers with what it is now. */
export function changeMessage({ store, name }: DraftPlace, to: (current: MessageDraft) => MessageDraft): MessageDraft {
  let next = NOTHING;
  changeDraft(store, name, MessageDraft, (current) => {
    next = to(current ?? NOTHING);
    return isNothing(next) ? undefined : next;
  });
  return next;
}

/**
 * With a file that the server has now, before those that were added after it: they may have been done sooner. A capture
 * that was taken away meanwhile has no use for one.
 */
export function withFile(
  draft: MessageDraft,
  file: DraftFile,
  of: string | null,
  isLater: (id: AttachmentId) => boolean,
): MessageDraft {
  const among = <File extends Attachment>(files: ReadonlyArray<File | DraftFile>) => {
    const at = files.findIndex(({ id }) => isLater(id));
    return at === -1 ? [...files, file] : files.toSpliced(at, 0, file);
  };
  return of === null
    ? { ...draft, files: among(draft.files) }
    : {
        ...draft,
        captures: (draft.captures ?? []).map((capture) =>
          capture.id === of ? Object.assign({}, capture, { files: among(capture.files) }) : capture,
        ),
      };
}

const isSameFile = (one: ComingFile, { name, size, of }: Pick<ComingFile, "name" | "size" | "of">) =>
  name === one.name && size === one.size && of === one.of;
/** The same file, of which an earlier page has not brought all to the server. `isHere` tells of the others. */
export const cutOff = (
  { coming = [] }: MessageDraft,
  file: Pick<ComingFile, "name" | "size" | "of">,
  isHere: (id: string) => boolean,
): ComingFile | undefined => coming.find((one) => !isHere(one.id) && isSameFile(one, file));

/**
 * With a file that is on its way from this page. It takes the place of the same one that an earlier page could not send:
 * `isHere` tells of the others.
 */
export function withComing(draft: MessageDraft, file: ComingFile, isHere: (id: string) => boolean): MessageDraft {
  return {
    ...draft,
    coming: [
      ...(draft.coming ?? []).filter((one) => one.id !== file.id && (isHere(one.id) || !isSameFile(one, file))),
      file,
    ],
  };
}
/** Without those that `goes` is true of: they are there, or nobody wants them any more. */
export function withoutComing(
  { coming = [], ...draft }: MessageDraft,
  goes: (file: ComingFile) => boolean,
): MessageDraft {
  const left = coming.filter((one) => !goes(one));
  return left.length === 0 ? draft : { ...draft, coming: left };
}

/** Without a file, whatever it belongs to. */
export function withoutFile(draft: MessageDraft, id: AttachmentId): MessageDraft {
  const others = (files: ReadonlyArray<Attachment>) => files.filter((file) => file.id !== id);
  return {
    ...draft,
    files: others(draft.files),
    ...(draft.captures === undefined
      ? {}
      : { captures: draft.captures.map((capture) => ({ ...capture, files: others(capture.files) })) }),
  };
}

const isSame = (one: MessageFolder, other: MessageFolder) =>
  one.environmentId === other.environmentId && one.path === other.path;
/** With a folder that it is about, once however often it is dropped. */
export const withFolder = (draft: MessageDraft, folder: MessageFolder): MessageDraft => ({
  ...withoutFolder(draft, folder),
  folders: [...(draft.folders ?? []).filter((one) => !isSame(one, folder)), folder],
});
export const withoutFolder = (draft: MessageDraft, folder: MessageFolder): MessageDraft => ({
  ...draft,
  folders: (draft.folders ?? []).filter((one) => !isSame(one, folder)),
});

/** One that the server has already. */
const uploaded = (attachment: DraftFile, of: string | null): Upload => ({
  id: keyOfFile(attachment),
  name: attachment.name,
  of,
  preview: undefined,
  state: { _tag: "Done", attachment },
});

/** One whose page was gone before the server had it. */
const lost = ({ id, name, of }: ComingFile): Upload => ({
  id,
  name,
  of,
  preview: undefined,
  state: { _tag: "Failed", reason: `Not uploaded. Add again: ${name}` },
});

/** By which the draft has it, once it is there. */
export const idIn = ({ state }: Upload): AttachmentId | undefined =>
  state._tag === "Done" ? state.attachment.id : undefined;

/**
 * The files as one sees them: in the order of the draft, with those that are on their way from this page where they were
 * added among the others of it, whichever is done sooner.
 */
export function filesShown(draft: MessageDraft, uploads: ReadonlyArray<Upload>): ReadonlyArray<Upload> {
  const here = new Set(uploads.map(({ id }) => id));
  const shownOf = (files: ReadonlyArray<Attachment>, of: string | null) => {
    const own = uploads.filter((upload) => upload.of === of);
    const shown = [
      ...files.map((file) => own.find((upload) => idIn(upload) === file.id) ?? uploaded(file, of)),
      ...(draft.coming ?? []).flatMap((file) => (file.of === of && !here.has(file.id) ? [lost(file)] : [])),
    ];
    for (const [index, upload] of own.entries()) {
      if (idIn(upload) === undefined) {
        const before = shown.indexOf(own[index - 1] ?? upload);
        const after = shown.findIndex((one) => own.indexOf(one) > index);
        shown.splice(before !== -1 ? before + 1 : after !== -1 ? after : shown.length, 0, upload);
      }
    }
    return shown;
  };
  return [
    ...shownOf(draft.files, null),
    ...(draft.captures ?? []).flatMap((capture) => shownOf(capture.files, capture.id)),
  ];
}

const idsOf = (files: ReadonlyArray<Attachment>) => files.map(({ id }) => id);

/**
 * What a text says where it speaks of something with the message, once that is sent: a file has its ID there. One that is
 * not with it any more is only a name, and a capture nothing: a stranger may have written its title.
 */
export const speaking = (draft: MessageDraft) => (text: string) =>
  replaceMentions(text, (mention, link) => {
    if (!isAttached(mention)) {
      return link;
    }
    const thing = thingNamed(draft, mention.id);
    if (thing?._tag === "File") {
      return renderMention({ kind: "attachment", id: thing.file.id, label: thing.file.name });
    }
    return thing?._tag === "Capture" ? link : mention.kind === "capture" ? "" : mention.label;
  });
/** Whether it says no more than that something is with the message, which one sees without it. */
const isWordless = (text: string) =>
  replaceMentions(text, (mention, link) => (isAttached(mention) ? "" : link)).trim() === "";

/** The message as it is sent, with its text as Markdown. */
export function messageOf(draft: MessageDraft, text: string): SendMessage {
  const { files, captures = [], citations = [], lineComments = [], folders = [], secrets = [] } = draft;
  const said = speaking(draft);
  return {
    text: withCitations(
      isWordless(text) ? "" : said(text),
      citations.map(({ id, label, comment }) => ({ kind: "message", id, label, comment: said(comment.trim()) })),
    ),
    attachmentIds: idsOf(files),
    ...(lineComments.length === 0
      ? {}
      : {
          lineComments: lineComments.map(({ key: _key, comment, ...one }) =>
            Object.assign(one, { comment: said(comment.trim()) }),
          ),
        }),
    ...(folders.length === 0 ? {} : { folders: folders.map(({ environmentId, path }) => ({ environmentId, path })) }),
    ...(secrets.length === 0 ? {} : { credentials: sentSecrets(secrets) }),
    ...(captures.length === 0
      ? {}
      : {
          captures: captures.map(({ id, title, source, url, text: captured, files: own }) => ({
            id,
            title,
            source,
            url,
            text: captured,
            attachmentIds: idsOf(own),
          })),
        }),
  };
}
