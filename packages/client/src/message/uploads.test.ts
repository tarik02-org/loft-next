import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { waitUntil } from "@loft/domain/testing/waiting";
import { AttachmentId } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import { makeViewStore } from "#/views/viewStore.ts";
import { expect, it } from "@effect/vitest";

import type { PickedFile } from "#/connection/place.ts";
import { UploadFailed } from "#/connection/uploading.ts";
import { changeMessage, messageNow, NOTHING } from "#/message/messageDraft.ts";
import { makeUploads } from "#/message/uploads.ts";

const MB = 1024 * 1024;

/** Files that go when the test says so. */
const makeSending = () => {
  const going = new Map<string, Deferred.Deferred<Attachment, UploadFailed>>();
  const uploads = makeUploads(
    (file) =>
      Effect.suspend(() => {
        const end = Deferred.makeUnsafe<Attachment, UploadFailed>();
        going.set(file.name, end);
        return Deferred.await(end);
      }),
    () => undefined,
    () => Effect.never,
  );
  const store = makeViewStore(
    null,
    {
      watch: () => () => undefined,
      save: () => Effect.succeed({ at: 1, otherwise: [] }),
      keep: () => undefined,
      outlives: () => true,
      takeKept: () => [],
    },
    () => undefined,
  );
  const stateOf = (name: string) => uploads.store.getState().find((one) => one.name === name)?.state;
  return {
    going,
    uploads,
    store,
    stateOf,
    add: (...files: ReadonlyArray<PickedFile>) => {
      uploads.add({ store, name: "draft" }, files);
    },
    ends: (name: string, how: "Done" | "Failed") => {
      const end = going.get(name);
      if (end !== undefined) {
        Deferred.doneUnsafe(
          end,
          how === "Done"
            ? Effect.succeed({ id: AttachmentId.make(name), name, mimeType: "text/plain", size: 1 })
            : Effect.fail(new UploadFailed({ message: "No room" })),
        );
      }
      return Effect.sync(() => stateOf(name)?._tag).pipe(waitUntil(`the end of ${name}`, (tag) => tag === how));
    },
  };
};

it.live("sends one again that failed, and never one that is too large", () =>
  Effect.gen(function* () {
    const { add, ends, stateOf } = makeSending();
    add({ name: "a", size: 1 }, { name: "huge", size: 3 * 1024 * MB });
    yield* ends("a", "Failed");
    const [failed, huge] = [stateOf("a"), stateOf("huge")];
    expect(huge).toMatchObject({ _tag: "Failed" });
    expect(huge).not.toHaveProperty("again");
    if (failed?._tag === "Failed") {
      failed.again?.();
    }
    expect(stateOf("a")).toEqual({ _tag: "Uploading" });
    yield* ends("a", "Done");
  }),
);

it.live("has one that is on its way come into the draft that it was moved to", () =>
  Effect.gen(function* () {
    const { uploads, store, add, ends } = makeSending();
    const [from, to] = [
      { store, name: "draft" },
      { store, name: "thread" },
    ];
    changeMessage(from, (current) => ({ ...current, document: { type: "doc", content: [] } }));
    add({ name: "a", size: 1 });
    const written = messageNow(from);
    uploads.move(from, to);
    changeMessage(to, () => written);
    changeMessage(from, () => NOTHING);
    yield* ends("a", "Done");
    expect(messageNow(to)).toMatchObject({ files: [{ name: "a" }] });
    expect(messageNow(from)).toEqual(NOTHING);
  }),
);
