import { refusedByOthers } from "@loft/database/testing/refused";
import { AttachmentId } from "@loft/domain/Attachment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { changeIn, newAttachment } from "../blobs/StorageStoreTest.ts";
import type { AttachmentInMemory, StoredRows } from "../blobs/StorageStoreTest.ts";
import { AttachmentStore } from "./AttachmentStore.ts";
import type { AttachmentCall, Held, StoredAttachment } from "./AttachmentStore.ts";

const isWithin = (one: AttachmentCall | undefined, { threadId, callId }: AttachmentCall) =>
  one?.threadId === threadId && (one.callId === callId || one.callId.startsWith(`${callId}/`));
const newestFirst = (one: AttachmentInMemory, other: AttachmentInMemory) =>
  other.createdAt - one.createdAt || other.nth - one.nth;
const always = () => true;
const isIn =
  (id: ProjectId) =>
  ({ projectId, alsoIn = [] }: AttachmentInMemory): boolean =>
    projectId === id || alsoIn.includes(id);

/** `AttachmentStore` over rows in memory. */
export const attachmentStoreTest = ({ attachments, files, environments, seen, texts, pinned }: StoredRows) => {
  const heldBy = ({ fileId, link }: AttachmentInMemory): Held => {
    if (fileId !== null) {
      return { _tag: "Copy", fileId };
    }
    if (link === null) {
      return { _tag: "Gone" };
    }
    // The environment may have another name by now, or be gone.
    const now = link.environmentId === null ? undefined : environments.get(link.environmentId);
    return { _tag: "Link", ...link, environmentId: now?.id ?? null, environment: now?.name ?? link.environment };
  };
  const shown = (row: AttachmentInMemory): StoredAttachment => {
    const { id, name, mimeType, size, projectId, seenOn } = row;
    return { id, name, mimeType, size, projectId, seenOn, held: heldBy(row) };
  };
  const some = (isSo: (row: AttachmentInMemory) => boolean) =>
    Effect.sync(() => [...attachments.values()].filter(isSo).toSorted(newestFirst).map(shown));
  const remove = (isSo: (row: AttachmentInMemory) => boolean) => {
    for (const row of attachments.values()) {
      if (isSo(row)) {
        attachments.delete(row.id);
      }
    }
  };
  /** The newest of all so far, also where no time has gone by. */
  const next = () => Math.max(0, ...[...attachments.values()].map(({ nth }) => nth)) + 1;

  return Layer.succeed(AttachmentStore, {
    all: some(always),
    get: (id) =>
      Effect.sync(() => {
        const row = attachments.get(id);
        return row === undefined ? undefined : shown(row);
      }),
    some: (ids) => some(({ id }) => ids.includes(id)),
    ofProject: (id) => some(isIn(id)),
    isIn: (id, projectId) =>
      Effect.sync(() => {
        const row = attachments.get(id);
        return row !== undefined && isIn(projectId)(row);
      }),
    share: (from, to) =>
      Effect.sync(() => {
        for (const { id, alsoIn = [] } of attachments.values()) {
          changeIn(attachments, id, isIn(from), { alsoIn: [...new Set([...alsoIn, to])] });
        }
      }),
    ofCall: (call) => some(({ by }) => isWithin(by, call)),
    seenIn: (call) =>
      Effect.sync(() =>
        seen
          .filter((one) => isWithin(one, call))
          .toSorted((one, other) =>
            one.callId < other.callId ? -1 : one.callId > other.callId ? 1 : one.nth - other.nth,
          )
          .flatMap(({ id, callId }) => {
            const row = attachments.get(id);
            return row === undefined ? [] : [{ id, name: row.name, mimeType: row.mimeType, size: row.size, callId }];
          }),
      ),
    see: ({ threadId, callId }, id, nth) =>
      Effect.sync(() => {
        if (!seen.some((one) => one.threadId === threadId && one.callId === callId && one.id === id)) {
          seen.push({ threadId, callId, id, nth });
        }
      }),
    sameIn: (id, fileId) =>
      Effect.sync(
        () =>
          [...attachments.values()]
            .filter((row) => isIn(id)(row) && row.fileId === fileId)
            .toSorted(newestFirst)
            .at(-1)?.id,
      ),
    linked: Effect.sync(() => {
      const ids = [...attachments.values()].flatMap((row): ReadonlyArray<EnvironmentId> => {
        const held = heldBy(row);
        return held._tag === "Link" && held.environmentId !== null ? [held.environmentId] : [];
      });
      return [...new Set(ids)].map((environmentId) => ({
        environmentId,
        count: ids.filter((id) => id === environmentId).length,
      }));
    }),
    add: ({ held, seenOn = null, ...attachment }) =>
      Effect.flatMap(Clock.currentTimeMillis, (createdAt) => {
        if (held._tag === "Copy" && !files.has(held.fileId)) {
          return refusedByOthers;
        }
        const id = AttachmentId.make(crypto.randomUUID());
        const { _tag, ...what } = held;
        attachments.set(id, {
          ...newAttachment({ id, name: attachment.name, fileId: null }),
          ...attachment,
          fileId: "fileId" in what ? what.fileId : null,
          link: "path" in what ? what : null,
          seenOn,
          createdAt,
          nth: next(),
        });
        return Effect.succeed(id);
      }),
    setCopied: (id, file) =>
      Effect.map(Clock.currentTimeMillis, (keptAt) => {
        const to = { fileId: file.id, size: file.size, link: null, keptAt };
        changeIn(attachments, id, ({ link }) => link !== null, to);
      }),
    claim: (id, projectId) =>
      Effect.map(Clock.currentTimeMillis, (createdAt) => {
        const to = { projectId, createdAt, nth: next() };
        changeIn(attachments, id, (row) => row.projectId === null, to);
      }),
    removeOf: (id) =>
      Effect.sync(() => {
        for (const row of attachments.values()) {
          const [heir, ...others] = (row.alsoIn ?? []).filter((one) => one !== id);
          const isOwn = row.projectId === id && heir !== undefined;
          const alsoIn = heir === undefined ? [] : [heir, ...others];
          attachments.set(row.id, isOwn ? { ...row, projectId: heir, alsoIn: others } : { ...row, alsoIn });
        }
        remove(({ projectId }) => projectId === id);
      }),
    removeOne: (one) =>
      Effect.sync(() => {
        remove(({ id, projectId }) => id === one && projectId === null);
      }),
    removeUnsent: (after) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        remove(
          ({ id, projectId, createdAt }) =>
            projectId === null &&
            createdAt < now - Duration.toMillis(after) &&
            !texts.some((text) => text.includes(id)),
        );
      }),
    emptyOld: (days) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const oldest = now - Duration.toMillis(Duration.days(days));
        for (const { id } of attachments.values()) {
          changeIn(
            attachments,
            id,
            ({ projectId, alsoIn = [], createdAt, keptAt }) =>
              projectId !== null &&
              ![projectId, ...alsoIn].some((one) => pinned.has(one)) &&
              (keptAt ?? createdAt) < oldest,
            { fileId: null },
          );
        }
      }),
  });
};
