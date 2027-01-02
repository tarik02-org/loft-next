import type { Stored } from "@loft/database/Store";
import type { Attachment, AttachmentId, FileLink } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import type { StoredFileId } from "./StoredFiles.ts";

/** What there is of an attachment. */
export type Held =
  | { readonly _tag: "Copy"; readonly fileId: StoredFileId }
  | ({
      readonly _tag: "Link";
      /** What the file was when it was linked, in milliseconds since the epoch. */
      readonly modifiedAt: number;
    } & FileLink)
  /** A copy whose bytes were too old to be kept. */
  | { readonly _tag: "Gone" };

export interface StoredAttachment extends Attachment {
  /** None for a message that is still to be sent. */
  readonly projectId: ProjectId | null;
  readonly held: Held;
  /** Of an image that only calls showed to an agent, and that nobody sent or saved: the day of the first one, `2026-12-25`. */
  readonly seenOn: string | null;
}

export interface AttachmentCall {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}
export interface AddAttachment extends Omit<StoredAttachment, "id" | "seenOn"> {
  readonly seenOn?: string;
  /** The agent's call that saves it. */
  readonly by: AttachmentCall | undefined;
}

/** An image that a call showed to its agent. */
export interface SeenImage extends Attachment {
  readonly callId: CallId;
}

export const LinkCount = Schema.Struct({ environmentId: EnvironmentId, count: Schema.Int });

type Attachments = Stored<ReadonlyArray<StoredAttachment>>;

/** The tables `attachments` and `attachments_also_in`. All lists have the newest first. */
export class AttachmentStore extends Context.Service<
  AttachmentStore,
  {
    readonly all: Attachments;
    readonly get: (id: AttachmentId) => Stored<StoredAttachment | undefined>;
    readonly some: (ids: ReadonlyArray<AttachmentId>) => Attachments;
    /** Its own, and those that it has from where it began. */
    readonly ofProject: (id: ProjectId) => Attachments;
    /** Whether a project has it, as its own or from where it began. */
    readonly isIn: (id: AttachmentId, projectId: ProjectId) => Stored<boolean>;
    /** Another project has all of these too, by the same IDs. */
    readonly share: (from: ProjectId, to: ProjectId) => Stored<void>;
    /** What a call saved, or the calls that it made in turn. */
    readonly ofCall: (call: AttachmentCall) => Attachments;
    /** What a call showed to its agent, or the calls that it made in turn, as each of them had it. */
    readonly seenIn: (call: AttachmentCall) => Stored<ReadonlyArray<SeenImage>>;
    readonly see: (call: AttachmentCall, id: AttachmentId, nth: number) => Stored<void>;
    /** The first one of a project with these bytes. */
    readonly sameIn: (id: ProjectId, fileId: StoredFileId) => Stored<AttachmentId | undefined>;
    readonly linked: Stored<ReadonlyArray<typeof LinkCount.Type>>;
    readonly add: (attachment: AddAttachment) => Stored<AttachmentId>;
    /** A link is a copy from now on. Nothing for one that is a copy already. */
    readonly setCopied: (id: AttachmentId, file: { readonly id: StoredFileId; readonly size: number }) => Stored<void>;
    /** Gives one that is in no project to this one, as the last that came to it. */
    readonly claim: (id: AttachmentId, projectId: ProjectId) => Stored<void>;
    /** What another project has too is its own from then on. */
    readonly removeOf: (id: ProjectId) => Stored<void>;
    /** One that is in no project. */
    readonly removeOne: (id: AttachmentId) => Stored<void>;
    /** Those that were not sent in this time, and that nobody has in a message that they write. */
    readonly removeUnsent: (after: Duration.Duration) => Stored<void>;
    /** Those of so many days have no bytes any more, but for projects that are pinned. */
    readonly emptyOld: (days: number) => Stored<void>;
  }
>()("@loft/server/files/AttachmentStore") {}
