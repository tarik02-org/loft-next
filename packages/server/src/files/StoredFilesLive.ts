import { ask, makeAtomically, makeFitting, orDieAway, rows, uuid, uuids } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { StorageId } from "@loft/domain/Storage";
import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Bytes from "effect/Bytes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Blobs } from "../blobs/Blobs.ts";
import { makeCopying } from "../blobs/copyBlobs.ts";
import { makeSealedBlobs, PART, PARTS_AT_ONCE } from "../blobs/sealedBlobs.ts";
import type { MoveRun } from "../blobs/StorageStore.ts";
import { makeKeys } from "../secrets/keys.ts";
import { storedFilePlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { makeSealing } from "../secrets/sealing.ts";
import { FileTooLarge, StoredFileId, StoredFiles } from "./StoredFiles.ts";
import type { FileInParts } from "./StoredFiles.ts";

/** Where the bytes of a file are, and what they are encrypted with. */
export const FileRow = Schema.Struct({
  id: StoredFileId,
  storage: StorageId,
  /** Where some of its bytes may be too, which are to go. */
  alsoIn: Schema.NullOr(StorageId),
  /** Sealed. */
  key: Schema.Uint8Array,
  /** How much may be there, also of one that is not whole. */
  size: Schema.Finite,
});
export type FileRow = typeof FileRow.Type;

const asFiles = rows(FileRow);
const asIds = rows(Schema.Struct({ id: StoredFileId }));
const asHeld = rows(Schema.Struct({ ...FileRow.fields, isGoing: Schema.Boolean }));

/** So many are taken at once. */
const SOME = 50;

/**
 * The table `stored_files`. A file has a fingerprint while others may find it as the like of theirs: not before it is
 * whole, and not once it is to go.
 */
export const makeStoredFileQueries = Effect.fn("makeStoredFileQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("stored_files", FileRow);

  const columns = sql`id::text, storage_id::text AS storage, also_in::text AS "alsoIn", key, size::float8 AS size`;

  /** Whether it is on its way to where it has bytes too. */
  const isGoing = sql`
    EXISTS (
      SELECT 1 FROM storages s
      WHERE s.id = stored_files.storage_id AND s.moves_to = stored_files.also_in AND s.move_problem IS NULL
    )
  `;

  const files = (condition: Statement.Fragment) => sql`SELECT ${columns} FROM stored_files WHERE ${condition}`;

  const before = (time: Statement.Fragment, after: Duration.Duration) =>
    sql`${time} - ${Duration.toSeconds(after)}::float8 * interval '1 second'`;

  return {
    all: asFiles(files(sql`true`)),
    get: (id: StoredFileId) => Effect.map(asFiles(files(sql`id = ${uuid(id)}`)), ([file]) => file),
    add: Effect.fn("StoredFiles.add")(function* ({ id, storage, key }: Omit<FileRow, "size" | "alsoIn">) {
      yield* sql`INSERT INTO stored_files (id, storage_id, key, used_at) VALUES (${id}, ${storage}, ${key}, ${yield* now})`;
    }),
    grow: Effect.fn("StoredFiles.grow")(function* (id: StoredFileId, size: number) {
      yield* sql`UPDATE stored_files SET size = greatest(size, ${size}), used_at = ${yield* now} WHERE id = ${uuid(id)}`;
    }),
    findLike: Effect.fn("StoredFiles.findLike")(function* (fingerprint: string, storage: StorageId) {
      // Its time is what keeps it from being swept away before somebody refers to it.
      const [like] = yield* sql`
        UPDATE stored_files SET used_at = ${yield* now}
        WHERE fingerprint = ${fingerprint} AND storage_id = ${uuid(storage)}
        RETURNING id::text
      `.pipe(asIds);
      return like?.id;
    }),
    settle: (id: StoredFileId, fingerprint: string) =>
      Effect.flatMap(now, (time) =>
        sql`UPDATE stored_files SET fingerprint = ${fingerprint}, used_at = ${time} WHERE id = ${uuid(id)}`.pipe(
          Effect.as(true),
          Effect.catchReason("SqlError", "UniqueViolation", () => Effect.succeed(false)),
        ),
      ),
    hideUnused: Effect.fn("StoredFiles.hideUnused")(function* (after: Duration.Duration) {
      const time = yield* now;
      // The row is looked at again once it is free, so one that was found again just now stays.
      yield* sql`
        UPDATE stored_files f SET fingerprint = NULL
        WHERE f.fingerprint IS NOT NULL AND f.used_at < ${before(time, after)}
          AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.file_id = f.id)
          AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.file_id = f.id)
      `;
    }),
    hidden: (after: Duration.Duration) =>
      Effect.flatMap(now, (time) =>
        fitting(
          files(sql`
            fingerprint IS NULL AND used_at < ${before(time, after)}
            AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.file_id = stored_files.id)
          `),
        ),
      ),
    remove: Effect.fn("StoredFiles.remove")(function* (id: StoredFileId) {
      yield* sql`DELETE FROM stored_files WHERE id = ${uuid(id)}`;
    }),
    wholeIn: (storage: StorageId, but: ReadonlyArray<StoredFileId>) =>
      asFiles(
        files(sql`
          storage_id = ${uuid(storage)} AND fingerprint IS NOT NULL AND id <> ALL(${uuids(but)}::uuid[])
          LIMIT ${SOME}
        `),
      ),
    mark: (id: StoredFileId, { from, to }: { readonly from: StorageId; readonly to: StorageId }) =>
      sql`
        UPDATE stored_files SET also_in = ${uuid(to)}
        WHERE id = ${uuid(id)} AND storage_id = ${uuid(from)} AND (also_in IS NULL OR also_in = ${uuid(to)})
        RETURNING id::text
      `.pipe(
        asIds,
        Effect.map(({ length }) => length > 0),
      ),
    moveTo: (id: StoredFileId, { from, to, run }: MoveRun, isSamePlace: boolean) =>
      sql`
        UPDATE stored_files SET storage_id = ${uuid(to)}, also_in = ${isSamePlace ? sql`NULL` : uuid(from)}
        WHERE id = ${uuid(id)} AND storage_id = ${uuid(from)} AND fingerprint IS NOT NULL
          AND ${isSamePlace ? sql`true` : sql`also_in = ${uuid(to)}`}
          AND EXISTS (
            SELECT 1 FROM storages WHERE id = ${uuid(from)} AND moves_to = ${uuid(to)} AND move_problem IS NULL
              AND move_run = ${uuid(run)} AND held_until > ${databaseNow}
          )
        RETURNING id::text
      `.pipe(
        asIds,
        Effect.map(({ length }) => (length > 0 ? ("Moved" as const) : ("NoMore" as const))),
        Effect.catchReason("SqlError", "UniqueViolation", () => Effect.succeed("Like" as const)),
      ),
    join: Effect.fn("StoredFiles.join")(function* (id: StoredFileId, storage: StorageId, after: Duration.Duration) {
      const time = yield* now;
      // Its like is not swept away meanwhile.
      const [like] = yield* sql`
        UPDATE stored_files SET used_at = ${time}
        WHERE storage_id = ${uuid(storage)} AND fingerprint = (
          SELECT fingerprint FROM stored_files WHERE id = ${uuid(id)}
        ) RETURNING id::text
      `.pipe(asIds);
      if (like === undefined || like.id === id) {
        return false;
      }
      const [hidden] = yield* sql`
        UPDATE stored_files SET fingerprint = NULL
        WHERE id = ${uuid(id)} AND fingerprint IS NOT NULL AND used_at < ${before(time, after)} RETURNING id::text
      `.pipe(asIds);
      if (hidden !== undefined) {
        yield* sql`UPDATE attachments SET file_id = ${uuid(like.id)} WHERE file_id = ${uuid(id)}`;
      }
      return hidden !== undefined;
    }, sql.withTransaction),
    strewn: (storage?: StorageId) =>
      Effect.map(
        asIds(sql`
          SELECT id::text FROM stored_files
          WHERE ${storage === undefined ? sql`also_in IS NOT NULL` : sql`also_in = ${uuid(storage)}`} AND NOT ${isGoing}
        `),
        (all) => all.map(({ id }) => id),
      ),
    held: (id: StoredFileId) =>
      Effect.map(
        asHeld(sql`
          SELECT ${columns}, ${isGoing} AS "isGoing" FROM stored_files WHERE id = ${uuid(id)} FOR UPDATE OF stored_files
        `),
        ([file]) => file,
      ),
    unmark: Effect.fn("StoredFiles.unmark")(function* (id: StoredFileId) {
      yield* sql`UPDATE stored_files SET also_in = NULL WHERE id = ${uuid(id)}`;
    }),
  };
});
export type StoredFileQueries = Effect.Success<ReturnType<typeof makeStoredFileQueries>>;

export const storedFileRows = Effect.flatMap(makeStoredFileQueries(), ({ all }) => all);

/** For how long nobody has to refer to one, and how long a part of it may take. */
const GRACE = Duration.hours(1);
/** What came of a request that broke off is taken away while nobody waits, but not for ever. */
const CLEARING_LASTS = Duration.seconds(30);
/** Another process may store or forget an equal file at the same moment. */
const TRIES = 5;

/** By a random ID: the hash of what is in it would tell whoever sees the names which known files are there. */
const nameOf = (id: StoredFileId, part: number) => `files/${id.slice(0, 2)}/${id}-${part}`;

/** Of all that may be there of it. */
const namesOf = ({ id, size }: Pick<FileRow, "id" | "size">) =>
  Array.from({ length: Math.ceil(size / PART) }, (_, part) => nameOf(id, part));

export const makeStoredFiles = Effect.fn("makeStoredFiles")(function* (files: StoredFileQueries) {
  const atomically = yield* makeAtomically();
  const blobs = yield* Blobs;
  const { copy, remove, removeOrLeave } = yield* makeCopying();
  const digest = yield* Digest.Digest;
  const keys = yield* makeKeys();
  const random = yield* SecureRandom.SecureRandom;
  const sealedBlobs = yield* makeSealedBlobs();
  const sealing = yield* makeSealing();
  const secrets = yield* Secrets;

  const clear = (file: Pick<FileRow, "id" | "size">, storage: StorageId) => remove(namesOf(file), storage);
  const forget = Effect.fnUntraced(function* (row: FileRow) {
    yield* clear(row, row.storage);
    if (row.alsoIn !== null) {
      yield* removeOrLeave(namesOf(row), row.alsoIn);
    }
    yield* ask(files.remove(row.id));
  });

  /**
   * Takes away the bytes that a file has in another storage than its own. Nobody can move it there meanwhile: whoever is
   * about to has to copy it again. Even one on its way there, if `isAny`.
   */
  const gatherOne = Effect.fnUntraced(
    function* (id: StoredFileId, isAny: boolean, take: typeof remove = remove) {
      const row = yield* ask(files.held(id));
      if (row !== undefined && row.alsoIn !== null && (isAny || !row.isGoing)) {
        yield* take(namesOf(row), row.alsoIn);
        yield* ask(files.unmark(id));
      }
    },
    atomically,
    orDieAway,
  );
  const gather = Effect.fnUntraced(function* (storage?: StorageId) {
    const tried = yield* Effect.forEach(yield* ask(files.strewn(storage)), (id) => Effect.exit(gatherOne(id, false)));
    yield* tried.find(Exit.isFailure) ?? Effect.void;
  });

  const rowOf = Effect.fnUntraced(function* (id: StoredFileId) {
    return (
      (yield* ask(files.get(id))) ??
      (yield* new BlobProblem({ reason: { _tag: "Missing" }, detail: "It's no longer stored" }))
    );
  });

  const inParts = Effect.fnUntraced(function* ({ id, storage, key: sealed }: Pick<FileRow, "id" | "storage" | "key">) {
    const key = yield* keys.open(sealed, storedFilePlace(id));
    const store = sealedBlobs(storage, key);
    const restOf = `${id}-rest`;
    return {
      id,
      put: Effect.fnUntraced(function* (part, bytes) {
        // Before it is there, so that a server that stops now knows of it.
        yield* ask(files.grow(id, part * PART + bytes.length));
        yield* store.put(nameOf(id, part), bytes);
        return yield* digest.digest(Digest.sha256, bytes);
      }),
      seal: (rest) => sealing.seal(key, rest, restOf),
      unseal: (rest) => Effect.orDie(sealing.open(key, rest, restOf)),
      settle: Effect.fnUntraced(function* (hashes) {
        const fingerprint = yield* secrets.fingerprint(hashes);
        for (let tries = 1; tries <= TRIES; tries += 1) {
          // It may be this one, if a server stopped before anybody referred to it.
          const like = yield* ask(files.findLike(fingerprint, storage));
          if (like !== undefined || (yield* ask(files.settle(id, fingerprint)))) {
            return like ?? id;
          }
        }
        return yield* Effect.die(new Error("A file that is equal to this one comes and goes"));
      }),
      forget: Effect.gen(function* () {
        const row = yield* ask(files.get(id));
        if (row !== undefined) {
          yield* forget(row);
        }
      }),
    } satisfies FileInParts;
  });
  const begin = Effect.gen(function* () {
    const storage = yield* blobs.fresh;
    const id = StoredFileId.make(yield* random.uuidV4());
    const key = yield* keys.fresh(storedFilePlace(id));
    yield* ask(files.add({ id, storage, key }));
    return { storage, file: yield* inParts({ id, storage, key }) };
  });

  const beginInFiles = Effect.map(begin, ({ file }) => file);
  const goOn = Effect.fn("StoredFiles.goOn")((id: StoredFileId) => Effect.flatMap(rowOf(id), inParts));

  const keep: StoredFiles["Service"]["keep"] = Effect.fn("StoredFiles.keep")(function* (content, most) {
    const { storage, file } = yield* begin;
    let size = 0;
    const hashes = yield* ByteSource.inParts(content, PART).pipe(
      Stream.mapEffect(
        Effect.fnUntraced(function* (bytes: Uint8Array, part: number) {
          const end = part * PART + bytes.length;
          if (end > most) {
            return yield* new FileTooLarge({ most });
          }
          size = Math.max(size, end);
          return yield* file.put(part, bytes);
        }),
        { concurrency: PARTS_AT_ONCE },
      ),
      Stream.runCollect,
      // Its row stays for the next sweep, which looks again: a part may arrive after its request was given up.
      Effect.onError(() => clear({ id: file.id, size }, storage).pipe(Effect.timeout(CLEARING_LASTS), Effect.ignore)),
    );
    const id = yield* file.settle(Bytes.concat(hashes));
    if (id !== file.id) {
      // If the store does not answer, the next sweep takes it away.
      yield* Effect.ignore(file.forget);
    }
    return { id, size };
  });

  const open: StoredFiles["Service"]["open"] = Effect.fn("StoredFiles.open")(function* (id) {
    const row = yield* rowOf(id);
    const key = yield* keys.open(row.key, storedFilePlace(id));
    const part = (number: number) => {
      const from = (storage: StorageId) => sealedBlobs(storage, key).get(nameOf(id, number));
      return from(row.storage).pipe(
        // It may have been moved since it was opened.
        Effect.catchReason("BlobProblem", "Missing", (_, problem) => {
          return Effect.flatMap(ask(files.get(id)), (current) =>
            current === undefined || current.storage === row.storage ? Effect.fail(problem) : from(current.storage),
          );
        }),
      );
    };
    return {
      size: row.size,
      read: (offset, length) =>
        length === 0
          ? Stream.empty
          : Stream.range(Math.floor(offset / PART), Math.floor((offset + length - 1) / PART)).pipe(
              Stream.mapEffect((number) =>
                Effect.map(part(number), (bytes) =>
                  bytes.subarray(Math.max(0, offset - number * PART), offset + length - number * PART),
                ),
              ),
            ),
    };
  });

  const someIn = Effect.fn("StoredFiles.someIn")((storage: StorageId) =>
    Effect.map(ask(files.wholeIn(storage, [])), (all) => {
      const some = all.find(({ size }) => size > 0);
      return some === undefined ? undefined : nameOf(some.id, 0);
    }),
  );

  const wholeIn = Effect.fn("StoredFiles.wholeIn")((storage: StorageId, but: ReadonlyArray<StoredFileId>) =>
    Effect.map(ask(files.wholeIn(storage, but)), (all) => all.map(({ id }) => id)),
  );

  const move = Effect.fn("StoredFiles.move")(function* (id: StoredFileId, run: MoveRun, isSamePlace: boolean) {
    const { from, to } = run;
    const row = yield* ask(files.get(id));
    if (row === undefined || row.storage !== from) {
      return true;
    }
    if (!isSamePlace) {
      const mark = ask(files.mark(id, { from, to }));
      if (!(yield* mark)) {
        // It has a copy in a third one, which may be gone for good.
        yield* gatherOne(id, false, removeOrLeave);
        if (!(yield* mark)) {
          return false;
        }
      }
      // What came of it stays there if this fails: whoever moves it next writes over it, or `gather` takes it away.
      if (!(yield* copy(namesOf(row), run))) {
        return false;
      }
    }
    switch (yield* ask(files.moveTo(id, run, isSamePlace))) {
      case "Moved":
        yield* gatherOne(id, false);
        return true;
      case "NoMore":
        if ((yield* ask(files.get(id))) === undefined) {
          // Nobody can know of these any more.
          yield* clear(row, to);
        }
        return false;
      case "Like": {
        if (!isSamePlace) {
          yield* gatherOne(id, true);
        }
        const isJoined = yield* ask(files.join(id, to, GRACE));
        if (isJoined) {
          yield* forget({ ...row, alsoIn: null });
        }
        return isJoined;
      }
    }
  });

  const sweep = Effect.gen(function* () {
    // From here on nobody finds them, and only then their bytes go: a server that stops in between goes on with that
    // later.
    yield* ask(files.hideUnused(GRACE));
    const gone = yield* ask(files.hidden(GRACE));
    yield* Effect.forEach(
      gone,
      (row) =>
        Effect.catchTag(forget(row), "BlobProblem", (error) =>
          Effect.logWarning("What is left of a file was not removed", { table: "stored_files", row: row.id, error }),
        ),
      { discard: true },
    );
    yield* Effect.ignore(gather(), { log: "Warn", message: "Copies of files were not removed" });
  }).pipe(Effect.withSpan("StoredFiles.sweep"));

  return StoredFiles.of({ begin: beginInFiles, goOn, keep, open, someIn, wholeIn, move, gather, sweep });
});

export const StoredFilesLive = Layer.effect(StoredFiles, Effect.flatMap(makeStoredFileQueries(), makeStoredFiles));
