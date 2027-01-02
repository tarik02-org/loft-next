import { AgentId } from "@loft/domain/AgentId";
import { LevelId } from "@loft/domain/LevelId";
import { Attachment } from "@loft/domain/Attachment";
import { Capture } from "@loft/domain/Capture";
import { CredentialKind, CredentialRef } from "@loft/domain/Credential";
import { commentedWith } from "@loft/domain/LineComment";
import { InstanceRef } from "@loft/domain/Equipment";
import type { Mention } from "@loft/domain/Mention";
import { FolderAt, NewPlace, ProjectId } from "@loft/domain/Project";
import { MessageFolder } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

import { ModelChoice } from "#/models/modelChoice.ts";

const { attachmentIds: _attachmentIds, ...captured } = Capture.fields;

/** What was captured for the message. The server has its files already, as those of the message itself. */
export const DraftCapture = Schema.Struct({ ...captured, files: Schema.Array(Attachment) });
export type DraftCapture = typeof DraftCapture.Type;

/** Words from a thread that the message cites, below what is written. */
const DraftCitation = Schema.Struct({
  /** Tells it from others, as the same place may be cited twice. */
  key: Schema.String,
  /** The place, as `fragmentId` writes it. */
  id: Schema.String,
  /** How the words begin. */
  label: Schema.String,
  comment: Schema.String,
});
type DraftCitation = typeof DraftCitation.Type;

/** What somebody has just cited, and said nothing of yet. */
export const citationsOf = (mentions: ReadonlyArray<Pick<Mention, "id" | "label">>): ReadonlyArray<DraftCitation> =>
  mentions.map(({ id, label }) => ({ key: crypto.randomUUID(), id, label, comment: "" }));

/** What is said of lines in changes, or of a file, below what is cited. */
export const DraftLineComment = commentedWith({ key: Schema.String, comment: Schema.String });
export type DraftLineComment = typeof DraftLineComment.Type;

/**
 * A secret that goes with the message. Of one that was entered for it, only the name is in the draft, and the value is in
 * `messageSecrets.ts`.
 */
export const DraftSecret = Schema.Union([
  Schema.TaggedStruct("Stored", { key: Schema.String, ref: CredentialRef, kind: CredentialKind }),
  Schema.TaggedStruct("New", {
    key: Schema.String,
    name: Schema.String,
    kind: CredentialKind,
    /** Those that it is kept for; none if it is only for the conversation. */
    zones: Schema.NullOr(Zones),
    /** The project that it is to belong to, in place of zones. */
    projectId: Schema.optionalKey(ProjectId),
  }),
]);
export type DraftSecret = typeof DraftSecret.Type;

/** A file that the server does not have yet. Only the page that it was added on can send it. */
const ComingFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  size: Schema.Finite,
  /** The capture that it belongs to; none for one of the message itself. */
  of: Schema.NullOr(Schema.String),
});
export type ComingFile = typeof ComingFile.Type;

/** One that the server has. */
export const DraftFile = Schema.Struct({
  ...Attachment.fields,
  /** By which the text speaks of it, where that began before there was an ID. */
  key: Schema.optionalKey(Schema.String),
});
export type DraftFile = typeof DraftFile.Type;

/** A message half written. */
export const MessageDraft = Schema.Struct({
  /** As the editor has it, with its mentions and quotes. */
  document: Schema.NullOr(Schema.JsonObject),
  files: Schema.Array(DraftFile),
  coming: Schema.optionalKey(Schema.Array(ComingFile)),
  captures: Schema.optionalKey(Schema.Array(DraftCapture)),
  citations: Schema.optionalKey(Schema.Array(DraftCitation)),
  lineComments: Schema.optionalKey(Schema.Array(DraftLineComment)),
  folders: Schema.optionalKey(Schema.Array(MessageFolder)),
  secrets: Schema.optionalKey(Schema.Array(DraftSecret)),
});
export type MessageDraft = typeof MessageDraft.Type;

const linesIn = ({ document }: MessageDraft): ReadonlyArray<Schema.Json> => {
  const content = document?.["content"];
  return Array.isArray(content) ? content : [];
};

export const EDITING = "editing";

/** By what a thread has the message that is being written to it. */
export const draftIn = (threadId: ThreadId): string => `thread ${threadId}`;

/** A message that came back, with what somebody has written in the meantime below it. */
export function withWritten(draft: MessageDraft, since: MessageDraft | undefined): MessageDraft {
  if (since === undefined) {
    return draft;
  }
  const coming = [...(draft.coming ?? []), ...(since.coming ?? [])];
  const captures = [...(draft.captures ?? []), ...(since.captures ?? [])];
  const citations = [...(draft.citations ?? []), ...(since.citations ?? [])];
  const lineComments = [...(draft.lineComments ?? []), ...(since.lineComments ?? [])];
  const folders = [...(draft.folders ?? []), ...(since.folders ?? [])];
  const secrets = [...(draft.secrets ?? []), ...(since.secrets ?? [])];
  return {
    document:
      draft.document === null || since.document === null
        ? (draft.document ?? since.document)
        : { ...draft.document, content: [...linesIn(draft), ...linesIn(since)] },
    files: [...draft.files, ...since.files],
    ...(coming.length === 0 ? {} : { coming }),
    ...(captures.length === 0 ? {} : { captures }),
    ...(citations.length === 0 ? {} : { citations }),
    ...(lineComments.length === 0 ? {} : { lineComments }),
    ...(folders.length === 0 ? {} : { folders }),
    ...(secrets.length === 0 ? {} : { secrets }),
  };
}

/** By what the draft of a new thread has its `StartDraft` beside it. */
export const startOf = (draft: string): string => `${draft} with`;

/** What a new thread is to start with; `null` for what nobody has chosen. */
export const StartDraft = Schema.Struct({
  choice: Schema.NullOr(ModelChoice),
  equipment: Schema.NullOr(NewPlace),
  /** How far its agent goes; without one, as settings say there. */
  level: Schema.optionalKey(LevelId),
  /** Who does its work; nobody in particular without one. */
  agentId: Schema.optionalKey(AgentId),
  /** What its project is to be called; it has the thread itself then, and none inside of it. */
  name: Schema.optionalKey(Schema.String),
  /** The main folders in environments. Those of one that is not attached any more do not count. */
  folders: Schema.optionalKey(Schema.Array(FolderAt)),
  /** What is to be brought in or sent away with the first message, beside environments. */
  words: Schema.optionalKey(Schema.Array(Schema.Struct({ ref: InstanceRef, isHere: Schema.Boolean }))),
});
export type StartDraft = typeof StartDraft.Type;
