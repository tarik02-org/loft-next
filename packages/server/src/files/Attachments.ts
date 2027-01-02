import type { CallId } from "@loft/domain/CallId";
import type * as Attachment from "@loft/domain/Attachment";
import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import type { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import type { FileTooLarge } from "./StoredFiles.ts";

export interface NewAttachment<E, R> {
  readonly name: string;
  readonly mimeType: string;
  readonly content: Stream.Stream<Uint8Array, E, R>;
}

/** An image that a call shows to its agent. */
export interface NewImage extends Pick<Attachment.Attachment, "name" | "mimeType"> {
  readonly bytes: Uint8Array;
}

/** A file that stays where it is. */
export interface NewLink extends Pick<Attachment.Attachment, "name" | "mimeType" | "size"> {
  readonly environment: Pick<Environment, "id" | "name">;
  /** The full path there. */
  readonly path: string;
  /** In milliseconds since the epoch. */
  readonly modifiedAt: number;
}

export type KeptAttachment = Attachment.Attachment & {
  readonly projectId: Project.ProjectId | null;
  /** Of an image that only calls showed to an agent, and that nobody sent or saved: the day of the first one, `2026-12-25`. */
  readonly seenOn: string | null;
} & (
    | {
        /** Whether the server has the bytes. */
        readonly isStored: true;
        readonly link: null;
      }
    /** Without a link it is gone. */
    | { readonly isStored: false; readonly link: Attachment.FileLink | null }
  );

/** An attachment as it is opened now. */
export interface OpenAttachment extends ByteSource.ByteSource<BlobProblem | FileFailed | EnvironmentUnavailable> {
  /** Another one for other content. */
  readonly version: string;
}

/** What keeps a file from being read that is there. */
export const UNREADABLE = ["BlobProblem", "EnvironmentUnavailable", "FileFailed", "FileTooLarge"] as const;
/** Says that to who asked for it, after these words. */
export const unreadable =
  (before: string) =>
  ({ message }: { readonly message: string }) =>
    Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: `${before}${message}` }));

/** Files of conversations: those that the server keeps for projects, and links to those that it does not. */
export class Attachments extends Context.Service<
  Attachments,
  {
    /**
     * Keeps a file, for a project or for a message still to be sent. It takes as long as the bytes take to come, so it
     * is nothing for a transaction.
     */
    readonly add: <E, R>(
      file: NewAttachment<E, R>,
      projectId: Project.ProjectId | null,
      /** The agent's call that saves it. */
      by?: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
    ) => Effect.Effect<Attachment.Attachment, E | FileTooLarge | BlobProblem, R>;
    /** Remembers where a file is, in place of a copy: one that an agent shows, or one for a message still to be sent. */
    readonly link: (
      file: NewLink,
      projectId: Project.ProjectId | null,
      by?: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
    ) => Effect.Effect<Attachment.Attachment>;
    /** Makes a link a copy of what it leads to now. Nothing for what is one already. */
    readonly keep: (
      id: Attachment.AttachmentId,
    ) => Effect.Effect<void, NotFound | FileTooLarge | BlobProblem | FileFailed | EnvironmentUnavailable>;
    /**
     * The same file once more, for a message still to be sent, whichever project has it. One that is only linked to is
     * read for that, so it is nothing for a transaction either.
     */
    readonly again: (
      id: Attachment.AttachmentId,
    ) => Effect.Effect<
      Attachment.Attachment,
      NotFound | FileTooLarge | BlobProblem | FileFailed | EnvironmentUnavailable
    >;
    /** What a call saved, or the calls it made in turn. */
    readonly savedBy: (
      threadId: Thread.ThreadId,
      callId: CallId,
    ) => Effect.Effect<ReadonlyArray<Attachment.Attachment>>;
    /** Keeps what a call shows to its agent. An image that the project has already is only said to be seen again. */
    readonly see: (
      images: ReadonlyArray<NewImage>,
      projectId: Project.ProjectId,
      by: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
    ) => Effect.Effect<void, FileTooLarge | BlobProblem>;
    /** The images that a call showed to its agent, and those of the calls it made in turn, each by its call. */
    readonly seenBy: (
      threadId: Thread.ThreadId,
      callId: CallId,
    ) => Effect.Effect<ReadonlyMap<CallId, ReadonlyArray<Attachment.Attachment>>>;
    readonly get: (id: Attachment.AttachmentId) => Effect.Effect<KeptAttachment, NotFound>;
    /** Of those that there are. It asks the environments that links lead to, and wakes none. */
    readonly now: (
      ids: ReadonlyArray<Attachment.AttachmentId>,
    ) => Effect.Effect<ReadonlyArray<Attachment.AttachmentNow>>;
    /** How many links there are to each environment. */
    readonly linked: Effect.Effect<ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly count: number }>>;
    /** A project's, the newest first, with those that are gone. */
    readonly list: (projectId: Project.ProjectId) => Effect.Effect<ReadonlyArray<KeptAttachment>>;
    /** Not found if it is gone. A link is read from its environment, which is not woken for it. */
    readonly open: (
      id: Attachment.AttachmentId,
    ) => Effect.Effect<OpenAttachment, NotFound | BlobProblem | FileFailed | EnvironmentUnavailable>;
    /** Has another project have all that this one has now, at the same paths. */
    readonly share: (from: Project.ProjectId, to: Project.ProjectId) => Effect.Effect<void>;
    /** Forgets a project's, but for what another one has too. */
    readonly removeAll: (projectId: Project.ProjectId) => Effect.Effect<void>;
    /** Gives files that are in no project to this one. Fails for one that is in another. */
    readonly claim: (
      ids: ReadonlyArray<Attachment.AttachmentId>,
      projectId: Project.ProjectId,
    ) => Effect.Effect<ReadonlyArray<Attachment.Attachment>, NotFound>;
    /** Forgets one that is in no project; nothing for any other. */
    readonly forgetUnsent: (id: Attachment.AttachmentId) => Effect.Effect<void>;
    /** Forgets what was never sent, what is older than the settings say, and the bytes that nobody needs. */
    readonly tidy: Effect.Effect<void>;
  }
>()("@loft/server/files/Attachments") {}
