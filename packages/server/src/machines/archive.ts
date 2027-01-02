import type { EnvironmentId } from "@loft/domain/Environment";
import type { StorageId } from "@loft/domain/Storage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";

import { Blobs } from "../blobs/Blobs.ts";
import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { makeSealedBlobs, PARTS_AT_ONCE } from "../blobs/sealedBlobs.ts";
import type { SealedStore } from "../blobs/sealedBlobs.ts";
import { makeKeys } from "../secrets/keys.ts";
import type { Workplace } from "../environments/workplaces.ts";
import { isThere, notBack, notStored, packFolder, unpackFolder } from "./packing.ts";
import type { Archive } from "../environments/MachineArchive.ts";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";

const folderOf = (id: EnvironmentId) => `machines/${id}/`;
export const archivePlace = (id: EnvironmentId) => `machine-archive:${id}`;

/** Hardly one is larger. How large one becomes is known only once its machine is awake. */
const LARGE = 1024 ** 3;
/** Of one folder, which is half a terabyte. Whatever runs in a sandbox could go on for ever. */
const MOST_PARTS = 2 ** 16;

const inFolder = (id: EnvironmentId, archive: Pick<Archive, "id">) => `${folderOf(id)}${archive.id}/`;
const nameOf = (id: EnvironmentId, archive: Pick<Archive, "id">, folder: number, part: number) =>
  `${inFolder(id, archive)}${folder}-${part}`;

/** The parts of all folders, each with its name, which it is encrypted for: moved to another one, it does not open. */
const partsOf = (id: EnvironmentId, archive: Archive) =>
  archive.folders.flatMap(({ folder, parts }, index) => {
    let offset = 0;
    return parts.map((part, number) => {
      const from = offset;
      offset += part.size;
      return { ...part, folder, offset: from, name: nameOf(id, archive, index, number) };
    });
  });

/** Of all blobs that it is made of. */
export const namesOf = (id: EnvironmentId, archive: Archive): ReadonlyArray<string> =>
  partsOf(id, archive).map(({ name }) => name);

export const makeArchives = Effect.fn("makeArchives")(function* () {
  const blobs = yield* Blobs;
  const keys = yield* makeKeys();
  const sealedBlobs = yield* makeSealedBlobs();
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  /** How large those were that were not stored, so that no machine is woken again for one that does not fit. */
  const sizes = new Map<EnvironmentId, number>();

  const sha256 = (bytes: Uint8Array) => digest.digestHex(Digest.sha256, bytes);
  const storeOf = Effect.fnUntraced(function* (id: EnvironmentId, { key, storage }: Pick<Archive, "key" | "storage">) {
    const sealed = yield* Effect.orDie(Effect.fromResult(Base64.decode(key)));
    return sealedBlobs(storage, yield* keys.open(sealed, archivePlace(id)));
  });

  const fetch = Effect.fnUntraced(function* (
    store: SealedStore,
    { name, sha256: expected }: ReturnType<typeof partsOf>[number],
  ) {
    const bytes = yield* Effect.catchTag(store.get(name), "BlobProblem", (problem) => notBack(problem.detail, problem));
    return (yield* sha256(bytes)) === expected ? bytes : yield* notBack("a part of it is another one");
  });

  /** Removes all in a folder of a storage, but for what is in `kept`, if that may still be once it is known what it is. */
  const empty = Effect.fnUntraced(function* (
    storage: StorageId,
    folder: string,
    kept?: string,
    mayStill: Effect.Effect<boolean> = Effect.succeed(true),
  ) {
    const store = blobs.at(storage);
    const names = (yield* store.list(folder)).filter((name) => kept === undefined || !name.startsWith(kept));
    if (names.length > 0 && (yield* mayStill)) {
      yield* Effect.forEach(names, store.remove, { concurrency: PARTS_AT_ONCE, discard: true });
    }
  });

  return {
    /** Whether something can be stored now. */
    check: Effect.fn("Archives.check")(
      function* (id: EnvironmentId) {
        const storage = yield* blobs.fresh;
        yield* blobs.hasRoom(storage, Math.max(LARGE, sizes.get(id) ?? 0));
        const store = blobs.at(storage);
        const name = `${folderOf(id)}check-${yield* random.uuidV4()}`;
        yield* Effect.andThen(store.put(name, yield* random.randomBytes(32)), store.remove(name));
      },
      Effect.catchTag("BlobProblem", (problem) => notStored(problem.detail, problem)),
    ),
    /**
     * Stores the folders of a machine that are there, and has read all of it back once it returns. If it fails, nothing
     * of it stays.
     */
    save: Effect.fn("Archives.save")(function* (id: EnvironmentId, at: Workplace, folders: ReadonlyArray<string>) {
      const storage = yield* blobs.fresh;
      const made = {
        id: yield* random.uuidV4(),
        at: yield* Clock.currentTimeMillis,
        storage,
        key: Base64.encode(yield* keys.fresh(archivePlace(id))),
      };
      const store = yield* storeOf(id, made);
      const present = yield* Effect.filter(folders, (folder) => isThere(at, folder));
      let total = 0;
      /** Why the rest is only counted: once it is known how large it is, no machine is woken in vain again. */
      let noRoom: BlobProblem | undefined;
      const storeAll = Effect.forEach(present, (folder, index) =>
        packFolder(at, folder).pipe(
          Stream.zipWithIndex,
          Stream.mapEffect(
            Effect.fnUntraced(function* ([bytes, number]) {
              if (number >= MOST_PARTS) {
                return yield* notStored("a folder is too large");
              }
              total += bytes.length;
              sizes.set(id, total);
              if (noRoom === undefined) {
                yield* Effect.catchTag(blobs.hasRoom(storage, bytes.length), "BlobProblem", (problem) =>
                  Effect.sync(() => {
                    noRoom = problem;
                  }),
                );
              }
              if (noRoom === undefined) {
                yield* store.put(nameOf(id, made, index, number), bytes);
              }
              return { size: bytes.length, sha256: yield* sha256(bytes) };
            }),
            { concurrency: PARTS_AT_ONCE },
          ),
          Stream.runCollect,
          Effect.map((parts) => ({ folder, parts })),
        ),
      ).pipe(
        Effect.tap(() => noRoom ?? Effect.void),
        Effect.catchTag("BlobProblem", (problem) => notStored(problem.detail, problem)),
      );
      return yield* storeAll.pipe(
        Effect.map((saved): Archive => ({ ...made, folders: saved })),
        Effect.tap((archive) =>
          Effect.forEach(partsOf(id, archive), (part) => fetch(store, part), {
            concurrency: PARTS_AT_ONCE,
            discard: true,
          }),
        ),
        Effect.tap(() => Effect.sync(() => sizes.delete(id))),
        // Only its own: another server may have a whole one there by now.
        Effect.onError(() =>
          Effect.ignore(empty(storage, inFolder(id, made)), {
            log: "Warn",
            message: "Parts of an archive that failed were left behind",
          }),
        ),
      );
    }),
    /** Puts the folders into another machine, over what is there. */
    restore: Effect.fn("Archives.restore")(function* (id: EnvironmentId, at: Workplace, archive: Archive) {
      const store = yield* storeOf(id, archive);
      const parts = partsOf(id, archive);
      for (const { folder } of archive.folders) {
        const own = parts.filter((one) => one.folder === folder);
        yield* unpackFolder(
          at,
          folder,
          Stream.mapEffect(Stream.fromIterable(own), (part) => fetch(store, part)),
        );
      }
      return undefined;
    }),
    /** Removes all that was ever stored of a machine there, but for `kept`. */
    clear: Effect.fn("Archives.clear")(
      (id: EnvironmentId, storage: StorageId, kept?: Pick<Archive, "id">, mayStill?: Effect.Effect<boolean>) =>
        empty(storage, folderOf(id), kept === undefined ? undefined : inFolder(id, kept), mayStill),
      Effect.catchTag(
        "BlobProblem",
        (cause) =>
          new ProviderError({
            reason: "Unavailable",
            detail: `Its archive was not removed: ${cause.detail}`,
            cause,
          }),
      ),
    ),
  };
});
