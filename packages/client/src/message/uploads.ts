import * as FileSize from "@loft/utils/FileSize";
import { isImage, MAX_SIZE } from "@loft/domain/Attachment";
import type { Attachment, AttachmentId } from "@loft/domain/Attachment";
import * as Effect from "effect/Effect";
import { createStore, useStore } from "zustand";

import {
  changeMessage,
  cutOff,
  idIn,
  messageNow,
  withComing,
  withFile,
  withoutComing,
} from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import { here } from "#/connection/place.ts";
import type { PickedFile, Place, Preview } from "#/connection/place.ts";
import { filesAgain, uploadAttachment } from "#/queries/files.ts";
import { UploadFailed } from "#/connection/uploading.ts";

/** Smaller ones are there before anybody has read how much of them is. */
const TELLS_FROM = 5 * 1024 * 1024;

export interface Upload {
  /** By which the text of the message speaks of it too. */
  readonly id: string;
  readonly name: string;
  /** The capture that it belongs to; none for one of the message itself. */
  readonly of: string | null;
  /** For an image: the file itself, while the server has nothing of it to show. */
  readonly preview: string | undefined;
  readonly state:
    /** How much of a large one is there, in percent; nothing of a small one, or once all is. */
    | { readonly _tag: "Uploading"; readonly percent?: number }
    | { readonly _tag: "Done"; readonly attachment: Attachment }
    | {
        readonly _tag: "Failed";
        readonly reason: string;
        /** Goes on with it. Nothing for what cannot be sent at all. */
        readonly again?: () => void;
      };
}

/** What was too large, or what went wrong with it. */
const failed = (reason: string): Upload["state"] => ({ _tag: "Failed", reason });

interface Added extends Upload {
  readonly draft: DraftPlace;
  /** Tells it from all others here: a file that text took along is called the same in two messages. */
  readonly own: string;
  /** Its place among all that were added here, which it has again if it comes back. */
  readonly nth: number;
}
/** What is to come: a file of this device, or once more one that the server has. */
type Wanted =
  | { readonly _tag: "Picked"; readonly file: PickedFile }
  | { readonly _tag: "Again"; readonly file: Pick<Attachment, "id" | "name" | "size"> };
const isSame = (one: DraftPlace, other: DraftPlace) => one.store === other.store && one.name === other.name;

/** Answers once the server has the file. */
type Send = (file: PickedFile, onProgress: (sent: number) => void) => Effect.Effect<Attachment, UploadFailed>;
type Again = (id: AttachmentId) => Effect.Effect<Attachment, UploadFailed>;

/**
 * The files that were added on a page, on their way to the server and once they are there, in the order in which they
 * were added. They go on when nobody looks at their message any more: each goes into its draft once it has come. One that
 * failed is there until it is taken away, so that nobody thinks it was sent.
 */
export function makeUploads(send: Send, previewOf: Place["previewOf"], again: Again) {
  const store = createStore<ReadonlyArray<Added>>(() => []);
  const running = new Map<string, AbortController>();
  let added = 0;
  /** What those are of that are not on the server yet, or that stayed where they are: agents may lose that again. */
  const wantedOf = new Map<string, Wanted>();
  /** Those that were taken away and may come back, as their mention may. */
  const aside = new Map<string, { readonly upload: Added; readonly wanted: Wanted }>();
  /** Lets go of the drafts that files are still to come to, or have failed to. */
  const held = new Map<string, () => void>();
  /** The place keeps a file for as long as its preview is not given back. */
  const previews = new Map<string, Preview>();
  const forgetPreview = ({ own }: Added) => {
    previews.get(own)?.forget();
    previews.delete(own);
  };
  const letGo = (own: string) => {
    held.get(own)?.();
    held.delete(own);
  };
  const change = (own: string, to: Partial<Pick<Upload, "state" | "preview" | "name">>) => {
    store.setState((all) => all.map((one) => (one.own === own ? { ...one, ...to } : one)), true);
  };
  const settle = (own: string, end: Upload["state"]) => {
    const upload = store.getState().find((one) => one.own === own);
    if (upload === undefined || !running.delete(own)) {
      return;
    }
    const { id } = upload;
    // A link may have called it something else.
    change(own, { state: end, ...(end._tag === "Done" ? { name: end.attachment.name } : {}) });
    if (end._tag === "Done") {
      const all = store.getState();
      const later = new Set(all.slice(all.findIndex((one) => one.own === own) + 1).map(idIn));
      changeMessage(upload.draft, (draft) =>
        withFile(
          withoutComing(draft, (one) => one.id === id),
          upload.of === null ? { ...end.attachment, key: id } : end.attachment,
          upload.of,
          (other) => later.has(other),
        ),
      );
      letGo(own);
      const wanted = wantedOf.get(own);
      if (wanted?._tag !== "Picked" || wanted.file.at === undefined) {
        wantedOf.delete(own);
      }
      if (isImage(end.attachment)) {
        // The server's takes its place.
        change(own, { preview: undefined });
        forgetPreview(upload);
      }
    }
  };
  const isHereIn = (draft: DraftPlace) => (id: string) =>
    store.getState().some((one) => one.id === id && isSame(one.draft, draft));
  const put = (upload: Added, wanted: Wanted) => {
    const { own, draft } = upload;
    const preview = wanted._tag === "Picked" ? previewOf(wanted.file) : undefined;
    if (preview !== undefined) {
      previews.set(own, preview);
    }
    store.setState(
      (all) => [...all, { ...upload, preview: preview?.address }].toSorted((one, other) => one.nth - other.nth),
      true,
    );
    // Or its project would forget the draft, and what is written there later would be lost with the file that comes.
    held.set(own, draft.store.hold());
  };
  const add = (draft: DraftPlace, wanted: Wanted, of: string | null, key?: string): Upload => {
    const { name, size } = wanted.file;
    // The text speaks of the one that an earlier page could not send.
    const id = key ?? cutOff(messageNow(draft), { name, size, of }, isHereIn(draft))?.id ?? crypto.randomUUID();
    // One that is on a computer of theirs may stay there, whatever its size.
    const isTooLarge = size > MAX_SIZE && wanted._tag === "Picked" && wanted.file.at === undefined;
    const state = isTooLarge ? failed(`Larger than ${FileSize.say(MAX_SIZE)}`) : ({ _tag: "Uploading" } as const);
    const own = crypto.randomUUID();
    added += 1;
    const upload = { id, own, nth: added, name, of, preview: undefined, state, draft };
    put(upload, wanted);
    if (!isTooLarge) {
      // Or nobody would hear of it if the page was gone before the server had it.
      changeMessage(draft, (current) => withComing(current, { id, name, size, of }, isHereIn(draft)));
      begin(own, wanted);
    }
    return upload;
  };
  const begin = (own: string, wanted: Wanted) => {
    const controller = new AbortController();
    running.set(own, controller);
    wantedOf.set(own, wanted);
    let shown = 0;
    const progress = (sent: number) => {
      const percent = Math.floor(sent * 100);
      if (wanted.file.size < TELLS_FROM || percent <= shown || !running.has(own)) {
        return;
      }
      shown = percent;
      change(own, { state: { _tag: "Uploading", ...(percent === 100 ? {} : { percent }) } });
    };
    const once = () => {
      change(own, { state: { _tag: "Uploading" } });
      begin(own, wanted);
    };
    Effect.runFork(
      (wanted._tag === "Picked" ? send(wanted.file, progress) : again(wanted.file.id)).pipe(
        Effect.match({
          onSuccess: (attachment): Upload["state"] => ({ _tag: "Done", attachment }),
          onFailure: ({ message }): Upload["state"] => ({ _tag: "Failed", reason: message, again: once }),
        }),
        Effect.flatMap((end) => Effect.sync(() => settle(own, end))),
      ),
      { signal: controller.signal },
    );
  };
  const drop = (draft: DraftPlace, goes: (upload: Upload) => boolean = () => true) => {
    const gone = store.getState().filter((one) => isSame(one.draft, draft) && goes(one));
    for (const { own } of gone) {
      running.get(own)?.abort();
      running.delete(own);
      wantedOf.delete(own);
      letGo(own);
    }
    store.setState((all) => all.filter((one) => !gone.includes(one)), true);
    gone.forEach(forgetPreview);
  };
  return {
    store,
    add: (draft: DraftPlace, files: Iterable<PickedFile>, of: string | null = null): ReadonlyArray<Upload> =>
      [...files].map((file) => add(draft, { _tag: "Picked", file }, of)),
    /** Has the server make a file once more that is with another message, for the text that speaks of it as `key`. */
    again: (
      draft: DraftPlace,
      file: Pick<Attachment, "id" | "name" | "size">,
      { key, of = null }: { readonly key?: string; readonly of?: string | null } = {},
    ) => {
      add(draft, { _tag: "Again", file }, of, key);
    },
    /** Says of something that it does not go with a draft. */
    refuse: (draft: DraftPlace, name: string, why: string) => {
      const own = crypto.randomUUID();
      added += 1;
      const refused: Added = {
        id: own,
        own,
        nth: added,
        name,
        of: null,
        preview: undefined,
        state: failed(why),
        draft,
      };
      store.setState((all) => [...all, refused], true);
    },
    /** Has those that have not come yet go into another draft, as what speaks of them does. */
    move: (from: DraftPlace, to: DraftPlace) => {
      const isMoved = (one: Added) => isSame(one.draft, from) && one.state._tag !== "Done";
      for (const { own } of store.getState().filter((one) => isMoved(one) && held.has(one.own))) {
        letGo(own);
        held.set(own, to.store.hold());
      }
      store.setState((all) => all.map((one) => (isMoved(one) ? { ...one, draft: to } : one)), true);
    },
    /** Has no more to do with those of a draft that `goes` is true of, and stops them. */
    drop,
    /** The same with a file, or all of a capture, that may come back. */
    setAside: (draft: DraftPlace, key: string) => {
      const isMeant = ({ id, of }: Upload) => id === key || of === key;
      for (const upload of store.getState().filter((one) => isSame(one.draft, draft) && isMeant(one))) {
        const wanted = wantedOf.get(upload.own);
        if (wanted !== undefined) {
          aside.set(upload.own, { upload, wanted });
        }
      }
      drop(draft, isMeant);
    },
    /** Has a file that is still on its way for a message, or was, go to another one too. Answers whether it does. */
    alsoFor: (draft: DraftPlace, key: string, of: string | null): boolean => {
      const isIt = ({ id }: Upload) => id === key;
      const there = store.getState().find(isIt);
      const wanted =
        (there === undefined ? undefined : wantedOf.get(there.own)) ??
        [...aside.values()].find(({ upload }) => isIt(upload))?.wanted ??
        (there?.state._tag === "Done" ? ({ _tag: "Again", file: there.state.attachment } as const) : undefined);
      if (wanted === undefined) {
        return false;
      }
      add(draft, wanted, of, key);
      return true;
    },
    /** Goes on with what was set aside. */
    bringBack: (draft: DraftPlace, key: string) => {
      for (const [own, { upload, wanted }] of aside) {
        if (upload.id === key || upload.of === key) {
          aside.delete(own);
          put({ ...upload, draft, state: { _tag: "Uploading" } }, wanted);
          begin(own, wanted);
        }
      }
    },
    /** Whether something would be lost if the page were gone now. */
    isBusy: () => running.size > 0,
  };
}

const copyOf: Again = (id) =>
  filesAgain([id]).pipe(
    Effect.catchTags({
      NotFound: () => new UploadFailed({ message: "This file no longer exists" }),
      Rejected: ({ message }) => new UploadFailed({ message }),
      ServerAway: ({ message }) => new UploadFailed({ message }),
    }),
    Effect.flatMap(([copy]) =>
      copy === undefined ? new UploadFailed({ message: "This file no longer exists" }) : Effect.succeed(copy),
    ),
  );

/** Those of this page. */
export const uploadsHere = makeUploads(uploadAttachment, (file) => Effect.runSync(here).previewOf(file), copyOf);
export const useUploads = (draft: DraftPlace): ReadonlyArray<Upload> =>
  useStore(uploadsHere.store).filter((one) => isSame(one.draft, draft));
