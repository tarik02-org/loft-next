import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Layer from "effect/Layer";

import { StorageStore } from "../../../src/blobs/StorageStore.ts";
import { AttachmentStore } from "../../../src/files/AttachmentStore.ts";
import type { AddAttachment } from "../../../src/files/AttachmentStore.ts";
import { StoredFileId } from "../../../src/files/StoredFiles.ts";
import type { StoredFileQueries } from "../../../src/files/StoredFilesLive.ts";
import { wholeIn } from "./storedRows.ts";

/** What attachments are of, wherever that is kept. */
export class AttachmentGround extends Context.Service<
  AttachmentGround,
  {
    readonly project: Effect.Effect<ProjectId>;
    readonly pin: (id: ProjectId) => Effect.Effect<void>;
    readonly thread: (id: ProjectId) => Effect.Effect<ThreadId>;
    readonly environment: (name: string) => Effect.Effect<EnvironmentId>;
    readonly removeEnvironment: (id: EnvironmentId) => Effect.Effect<void>;
    /** Somebody has this in what they write: in a project, or for a new thread. */
    readonly writes: (text: string, where: "project" | "draft") => Effect.Effect<void>;
    /** So long goes by for all attachments. */
    readonly passes: (time: Duration.Duration) => Effect.Effect<void>;
  }
>()("@loft/server/test/AttachmentGround") {}

const NONE = AttachmentId.make("00000000-0000-4000-8000-000000000000");
const DAY = Duration.days(1);

/** One that leads to a file at an environment. */
const linkTo = (environmentId: EnvironmentId, environment = "nimbus") =>
  ({ _tag: "Link", environmentId, environment, path: "/srv/a.txt", modifiedAt: 1_700_000_000_123.5 }) as const;

/** What a store of attachments promises, wherever it keeps them. */
export const attachmentStoreContract = <E, R>(
  where: Layer.Layer<AttachmentStore | StorageStore | AttachmentGround | R, E>,
  fileQueries: Effect.Effect<StoredFileQueries, never, R>,
) => {
  const fileHere = Effect.gen(function* () {
    const [files, { fresh }] = [yield* fileQueries, yield* StorageStore];
    return yield* wholeIn(files, yield* fresh);
  });

  /** One of a new file, for a message that is still to be sent. */
  const addHere = Effect.fnUntraced(function* (more: Partial<AddAttachment> = {}) {
    const held = more.held ?? { _tag: "Copy", fileId: yield* fileHere };
    const what = { name: "a.txt", mimeType: "text/plain", size: 3, projectId: null, by: undefined };
    return yield* (yield* AttachmentStore).add({ ...what, ...more, held });
  });

  layer(where)("a store of attachments", (it) => {
    it.effect("has a file as it was added, a copy or a link, and refuses one whose bytes are not there", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const projectId = yield* ground.project;
        const fileId = yield* fileHere;
        const file = { name: "tides ü.png", mimeType: "image/png", size: 5_000_000_000 };
        const copy = yield* store.add({ ...file, projectId, held: { _tag: "Copy", fileId }, by: undefined });
        expect(yield* store.get(copy)).toEqual({
          id: copy,
          ...file,
          projectId,
          held: { _tag: "Copy", fileId },
          seenOn: null,
        });
        const held = linkTo(yield* ground.environment("nimbus"));
        const link = yield* addHere({ held, seenOn: "2026-12-25" });
        expect(yield* store.get(link)).toMatchObject({ projectId: null, held, seenOn: "2026-12-25" });
        const gone = yield* addHere({ held: { _tag: "Gone" } });
        expect(yield* store.get(gone)).toMatchObject({ held: { _tag: "Gone" } });
        expect(yield* store.get(NONE)).toBeUndefined();
        const nowhere = StoredFileId.make(NONE);
        expect(Exit.isFailure(yield* Effect.exit(addHere({ held: { _tag: "Copy", fileId: nowhere } })))).toBe(true);
      }),
    );

    it.effect("lists the newest first, and has one that is claimed as the last that came to its project", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const [projectId, other] = [yield* ground.project, yield* ground.project];
        const ids = [yield* addHere(), yield* addHere({ projectId }), yield* addHere()] as const;
        yield* store.claim(ids[2], projectId);
        yield* store.claim(ids[0], projectId);
        // It is of one project, and stays where it came.
        yield* store.claim(ids[1], other);
        yield* store.claim(ids[2], projectId);
        const ofProject = Effect.map(store.ofProject(projectId), (all) => all.map(({ id }) => id));
        expect(yield* ofProject).toEqual([ids[0], ids[2], ids[1]]);
        expect((yield* store.some([ids[1], ids[0], NONE])).map(({ id }) => id)).toEqual([ids[0], ids[1]]);
        expect(yield* store.ofProject(other)).toEqual([]);
        const elsewhere = yield* addHere({ projectId: other });
        yield* store.removeOf(projectId);
        expect([yield* ofProject, (yield* store.ofProject(other)).map(({ id }) => id)]).toEqual([[], [elsewhere]]);
      }),
    );

    it.effect("shares those of a project with another one, which keeps them once the first is gone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const [first, second, third] = [yield* ground.project, yield* ground.project, yield* ground.project];
        const fileId = yield* fileHere;
        const its = yield* addHere({ projectId: first, held: { _tag: "Copy", fileId } });
        const idsOf = (id: ProjectId) => Effect.map(store.ofProject(id), (all) => all.map((one) => one.id));
        yield* store.share(first, second);
        yield* store.share(second, third);
        const later = yield* addHere({ projectId: first });
        expect([yield* idsOf(first), yield* idsOf(second), yield* idsOf(third)]).toEqual([[later, its], [its], [its]]);
        expect(yield* store.sameIn(second, fileId)).toBe(its);
        expect([yield* store.isIn(its, second), yield* store.isIn(later, second)]).toEqual([true, false]);
        yield* ground.pin(third);
        yield* ground.passes(Duration.days(60));
        yield* store.emptyOld(30);
        expect((yield* store.get(its))?.held._tag).toBe("Copy");
        yield* store.removeOf(first);
        yield* store.removeOf(second);
        expect([yield* idsOf(first), yield* idsOf(second), yield* idsOf(third)]).toEqual([[], [], [its]]);
        yield* store.removeOf(third);
        expect(yield* store.get(its)).toBeUndefined();
      }),
    );

    it.effect("knows what a call saved, and what the calls did that it made in turn", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const projectId = yield* ground.project;
        const [threadId, other] = [yield* ground.thread(projectId), yield* ground.thread(projectId)];
        const by = (callId: string, of = threadId) => ({ threadId: of, callId: CallId.make(callId) });
        const own = yield* addHere({ by: by("one") });
        const within = yield* addHere({ by: by("one/c1") });
        yield* addHere({ by: by("one2") });
        yield* addHere({ by: by("one", other) });
        const saved = yield* store.ofCall(by("one"));
        expect(saved.map(({ id }) => id)).toEqual([within, own]);
      }),
    );

    it.effect("has the images that calls showed in their order, each once for a call", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const projectId = yield* ground.project;
        const threadId = yield* ground.thread(projectId);
        const by = (callId: string) => ({ threadId, callId: CallId.make(callId) });
        const [pier, boat] = [yield* addHere({ name: "pier.png" }), yield* addHere({ name: "boat.png" })];
        yield* store.see(by("one/c2"), pier, 0);
        yield* store.see(by("one/c1"), boat, 1);
        yield* store.see(by("one/c1"), pier, 0);
        yield* store.see(by("one/c1"), pier, 2);
        yield* store.see(by("two"), pier, 0);
        const seen = yield* store.seenIn(by("one"));
        expect(seen.map(({ callId, name }) => `${callId} ${name}`)).toEqual([
          "one/c1 pier.png",
          "one/c1 boat.png",
          "one/c2 pier.png",
        ]);
        expect(seen[0]).toEqual({
          id: pier,
          name: "pier.png",
          mimeType: "text/plain",
          size: 3,
          callId: "one/c1",
        });
      }),
    );

    it.effect("finds the first of a project with the same bytes, and none of another project", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const [projectId, other] = [yield* ground.project, yield* ground.project];
        const fileId = yield* fileHere;
        const held = { _tag: "Copy", fileId } as const;
        const first = yield* addHere({ projectId, held });
        yield* addHere({ projectId, held });
        expect(yield* store.sameIn(projectId, fileId)).toBe(first);
        expect([yield* store.sameIn(other, fileId), yield* store.sameIn(projectId, yield* fileHere)]).toEqual([
          undefined,
          undefined,
        ]);
      }),
    );

    it.effect("makes a link a copy once, counts links, and still knows where one led whose environment is gone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const environmentId = yield* ground.environment("cirrus");
        const held = linkTo(environmentId, "as it was called then");
        const [first, second] = [yield* fileHere, yield* fileHere];
        const [one, other] = [yield* addHere({ held }), yield* addHere({ held })];
        const count = Effect.map(
          store.linked,
          (all) => all.find((linked) => linked.environmentId === environmentId)?.count,
        );
        expect(yield* count).toBe(2);
        // By the name that it has now.
        expect(yield* store.get(one)).toMatchObject({ held: { environmentId, environment: "cirrus" } });
        yield* store.setCopied(one, { id: first, size: 7 });
        yield* store.setCopied(one, { id: second, size: 8 });
        expect(yield* store.get(one)).toMatchObject({ size: 7, held: { _tag: "Copy", fileId: first } });
        expect(yield* count).toBe(1);
        yield* ground.removeEnvironment(environmentId);
        expect(yield* store.get(other)).toMatchObject({
          held: { _tag: "Link", environmentId: null, environment: "as it was called then", path: "/srv/a.txt" },
        });
        expect(yield* count).toBeUndefined();
      }),
    );

    it.effect("forgets what was not sent in time, but for what somebody still writes with", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const projectId = yield* ground.project;
        const ids = [yield* addHere(), yield* addHere(), yield* addHere(), yield* addHere({ projectId })] as const;
        yield* ground.writes(JSON.stringify({ files: [{ id: ids[1] }] }), "project");
        yield* ground.writes(JSON.stringify({ files: [{ id: ids[2] }] }), "draft");
        const left = Effect.map(store.some(ids), (all) => all.map(({ id }) => id).toReversed());
        yield* ground.passes(Duration.hours(25));
        const fresh = yield* addHere();
        yield* store.removeUnsent(DAY);
        expect(yield* left).toEqual([ids[1], ids[2], ids[3]]);
        expect(yield* store.get(fresh)).toBeDefined();
      }),
    );

    it.effect("forgets one alone that was not sent, and none of a project", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const ids = [yield* addHere(), yield* addHere(), yield* addHere({ projectId: yield* ground.project })] as const;
        yield* store.removeOne(ids[0]);
        yield* store.removeOne(ids[2]);
        expect((yield* store.some(ids)).map(({ id }) => id).toReversed()).toEqual([ids[1], ids[2]]);
      }),
    );

    it.effect("lets go of the bytes of old ones, by when they came or were copied, and of none that is pinned", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* AttachmentStore, yield* AttachmentGround];
        const [projectId, pinned] = [yield* ground.project, yield* ground.project];
        yield* ground.pin(pinned);
        const held = linkTo(yield* ground.environment("stratus"));
        const old = yield* addHere({ projectId });
        const copied = yield* addHere({ projectId, held });
        const link = yield* addHere({ projectId, held });
        const ofPinned = yield* addHere({ projectId: pinned });
        const unsent = yield* addHere();
        yield* ground.passes(Duration.days(31));
        yield* store.setCopied(copied, { id: yield* fileHere, size: 1 });
        const late = yield* addHere({ projectId });
        yield* store.emptyOld(30);
        const tags = yield* Effect.forEach([old, copied, link, ofPinned, unsent, late], (id) =>
          Effect.map(store.get(id), (one) => one?.held._tag),
        );
        expect(tags).toEqual(["Gone", "Copy", "Link", "Copy", "Copy", "Copy"]);
      }),
    );
  });
};
