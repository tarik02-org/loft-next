import { ask } from "@loft/database/Store";
import * as Attachment from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import * as ByteSource from "@loft/utils/ByteSource";
import { dayHere } from "@loft/utils/wallClock";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { pathsById } from "./attachmentPaths.ts";
import { Attachments } from "./Attachments.ts";
import type { KeptAttachment } from "./Attachments.ts";
import { AttachmentStore } from "./AttachmentStore.ts";
import type { Held, StoredAttachment } from "./AttachmentStore.ts";
import { AttachmentStoreLive } from "./AttachmentStoreLive.ts";
import { fileThere, versionOf } from "./fileThere.ts";
import { StoredFiles } from "./StoredFiles.ts";
import { UploadStore } from "./UploadStore.ts";
import { UploadStoreLive } from "./UploadStoreLive.ts";

const UNSENT_LASTS = Duration.days(1);

/** How long an environment has to say something of its files, for somebody who only looks. */
const LOOK_LASTS = Duration.seconds(10);

const shown = ({ id, name, mimeType, size }: StoredAttachment): Attachment.Attachment => ({ id, name, mimeType, size });
const linkOf = (held: Held): Attachment.FileLink | null =>
  held._tag === "Link" ? { environmentId: held.environmentId, environment: held.environment, path: held.path } : null;
const kept = (row: StoredAttachment): KeptAttachment => ({
  ...shown(row),
  projectId: row.projectId,
  seenOn: row.seenOn,
  ...(row.held._tag === "Copy" ? { isStored: true, link: null } : { isStored: false, link: linkOf(row.held) }),
});

/** What to say of a link whose environment does not answer. */
const stateBy = ({ reason }: EnvironmentUnavailable): Attachment.AttachmentState =>
  reason._tag === "Gone" ? "Gone" : reason._tag === "Asleep" || reason._tag === "Waking" ? "Asleep" : "Away";

export const makeAttachments = Effect.fn("makeAttachments")(function* () {
  const store = yield* AttachmentStore;
  const catalog = yield* Catalog;
  const files = yield* EnvironmentFiles;
  const stored = yield* StoredFiles;
  const uploads = yield* UploadStore;

  const row = Effect.fnUntraced(function* (id: Attachment.AttachmentId) {
    return (yield* ask(store.get(id))) ?? (yield* new NotFound({ entity: "Attachment", id }));
  });

  /** What a link leads to now; nothing if that is gone. */
  const followed = Effect.fnUntraced(function* ({ environmentId, path }: Attachment.FileLink) {
    if (environmentId === null) {
      return undefined;
    }
    const environment = yield* Effect.catchTag(catalog.environment(environmentId), "NotFound", () => Effect.undefined);
    return environment === undefined ? undefined : yield* fileThere(files, environment, path);
  });

  const open: Attachments["Service"]["open"] = Effect.fn("Attachments.open")(function* (id) {
    const { held } = yield* row(id);
    switch (held._tag) {
      case "Copy":
        return { ...(yield* stored.open(held.fileId)), version: id };
      case "Link": {
        const there = yield* followed(held);
        return there === undefined
          ? yield* new NotFound({ entity: "Attachment", id })
          : { ...there, version: versionOf(there) };
      }
      case "Gone":
        return yield* new NotFound({ entity: "Attachment", id });
    }
  });

  const stateOf = Effect.fnUntraced(function* ({ size, held }: StoredAttachment) {
    if (held._tag !== "Link") {
      return held._tag === "Gone" ? "Gone" : "Here";
    }
    const there = yield* followed(held);
    return there === undefined
      ? "Gone"
      : versionOf(there) === versionOf({ size, modifiedAt: held.modifiedAt })
        ? "Here"
        : "Changed";
  });

  const add: Attachments["Service"]["add"] = Effect.fn("Attachments.add")(function* (
    { name, mimeType, content },
    projectId,
    by,
  ) {
    const { id: fileId, size } = yield* stored.keep(content, Attachment.MAX_SIZE);
    const file = { name, mimeType, size };
    const id = yield* ask(store.add({ ...file, projectId, held: { _tag: "Copy", fileId }, by }));
    return { id, ...file };
  });

  const link: Attachments["Service"]["link"] = Effect.fn("Attachments.link")(function* (
    { name, mimeType, size, environment, path, modifiedAt },
    projectId,
    by,
  ) {
    const file = { name, mimeType, size };
    const id = yield* ask(
      store.add({
        ...file,
        projectId,
        held: { _tag: "Link", environmentId: environment.id, environment: environment.name, path, modifiedAt },
        by,
      }),
    );
    return { id, ...file };
  });

  const keep: Attachments["Service"]["keep"] = Effect.fn("Attachments.keep")(function* (id) {
    if ((yield* row(id)).held._tag === "Link") {
      const file = yield* stored.keep(ByteSource.content(yield* open(id)), Attachment.MAX_SIZE);
      yield* ask(store.setCopied(id, file));
    }
  });

  const againInAttachments: Attachments["Service"]["again"] = Effect.fn("Attachments.again")(function* (id) {
    const { name, mimeType, held, ...before } = yield* row(id);
    const again = Effect.gen(function* () {
      // Of one whose bytes are gone, that is known of the other one too.
      if (held._tag === "Copy" || held._tag === "Gone") {
        return { size: before.size, held };
      }
      const file = yield* stored.keep(ByteSource.content(yield* open(id)), Attachment.MAX_SIZE);
      return { size: file.size, held: { _tag: "Copy" as const, fileId: file.id } };
    });
    const { size, held: heldAgain } = yield* again;
    const copy = { name, mimeType, size };
    const copyId = yield* ask(store.add({ ...copy, projectId: null, held: heldAgain, by: undefined }));
    return { id: copyId, ...copy };
  });

  const get: Attachments["Service"]["get"] = Effect.fn("Attachments.get")((id) => Effect.map(row(id), kept));

  const now: Attachments["Service"]["now"] = Effect.fn("Attachments.now")(function* (ids) {
    const all = yield* ask(store.some(ids));
    const projectIds = new Set(
      all.flatMap(({ projectId, held }) => (projectId === null || held._tag !== "Copy" ? [] : [projectId])),
    );
    const paths = new Map(
      (yield* Effect.forEach(projectIds, (id) => ask(store.ofProject(id)))).flatMap((ofOne) =>
        Array.from(pathsById(ofOne)),
      ),
    );
    return yield* Effect.forEach(
      all,
      (found) =>
        stateOf(found).pipe(
          Effect.catchTags({
            EnvironmentUnavailable: (problem) => Effect.succeed(stateBy(problem)),
            FileFailed: () => Effect.succeed("Away" as const),
          }),
          Effect.timeoutOrElse({ duration: LOOK_LASTS, orElse: () => Effect.succeed("Away" as const) }),
          Effect.map((state) => ({
            id: found.id,
            state,
            size: found.size,
            link: linkOf(found.held),
            path: found.held._tag === "Copy" ? (paths.get(found.id) ?? null) : null,
          })),
        ),
      { concurrency: "unbounded" },
    );
  });

  const linked = ask(store.linked);

  const savedBy: Attachments["Service"]["savedBy"] = Effect.fn("Attachments.savedBy")((threadId, callId) =>
    Effect.map(ask(store.ofCall({ threadId, callId })), (found) => found.map(shown).toReversed()),
  );

  const see: Attachments["Service"]["see"] = Effect.fn("Attachments.see")(function* (images, projectId, by) {
    const seenOn = dayHere(yield* Clock.currentTimeMillis);
    yield* Effect.forEach(
      images,
      Effect.fnUntraced(function* ({ name, mimeType, bytes }, nth) {
        const { id: fileId, size } = yield* stored.keep(Stream.succeed(bytes), Attachment.MAX_SIZE);
        const id =
          (yield* ask(store.sameIn(projectId, fileId))) ??
          (yield* ask(
            store.add({
              name,
              mimeType,
              size,
              projectId,
              held: { _tag: "Copy", fileId },
              by: undefined,
              seenOn,
            }),
          ));
        yield* ask(store.see(by, id, nth));
      }),
      { discard: true },
    );
  });

  const seenBy: Attachments["Service"]["seenBy"] = Effect.fn("Attachments.seenBy")((threadId, callId) =>
    Effect.map(
      ask(store.seenIn({ threadId, callId })),
      (found) =>
        new Map(
          Object.entries(Arr.groupBy(found, (one) => one.callId)).map(([id, images]) => [
            CallId.make(id),
            images.map(({ callId: _callId, ...image }) => image),
          ]),
        ),
    ),
  );

  const list: Attachments["Service"]["list"] = Effect.fn("Attachments.list")((projectId) =>
    Effect.map(ask(store.ofProject(projectId)), (found) => found.map(kept)),
  );

  const share: Attachments["Service"]["share"] = Effect.fnUntraced(function* (from, to) {
    return yield* ask(store.share(from, to));
  });

  const removeAll: Attachments["Service"]["removeAll"] = Effect.fn("Attachments.removeAll")(function* (projectId) {
    yield* ask(store.removeOf(projectId));
  });

  const claim: Attachments["Service"]["claim"] = Effect.fn("Attachments.claim")(function* (ids, projectId) {
    return yield* Effect.forEach(
      ids,
      Effect.fnUntraced(function* (id) {
        // They are in the order they came to the project, which names them among its files.
        yield* ask(store.claim(id, projectId));
        const found = yield* row(id);
        return (yield* ask(store.isIn(id, projectId)))
          ? shown(found)
          : yield* new NotFound({ entity: "Attachment", id });
      }),
    );
  });

  const forgetUnsent = Effect.fn("Attachments.forgetUnsent")((id: Attachment.AttachmentId) => ask(store.removeOne(id)));

  const tidy = Effect.gen(function* () {
    yield* ask(store.removeUnsent(UNSENT_LASTS));
    yield* ask(uploads.removeLeft(UNSENT_LASTS));
    const days = (yield* catalog.settings).files?.keepDays ?? 0;
    if (days > 0) {
      yield* ask(store.emptyOld(days));
    }
    yield* stored.sweep;
  }).pipe(Effect.withSpan("Attachments.tidy"));

  return Attachments.of({
    add,
    link,
    keep,
    again: againInAttachments,
    get,
    now,
    linked,
    savedBy,
    see,
    seenBy,
    list,
    open,
    share,
    removeAll,
    claim,
    forgetUnsent,
    tidy,
  });
});

export const AttachmentsLive = Layer.effect(Attachments, makeAttachments()).pipe(
  Layer.provide([AttachmentStoreLive, UploadStoreLive]),
);
