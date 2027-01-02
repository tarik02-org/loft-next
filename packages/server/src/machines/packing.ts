import { printedText, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import type { OnPrinted } from "@loft/plugin/server/EnvironmentProvider";
import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { PART } from "../blobs/sealedBlobs.ts";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { onFiles } from "../environments/onFiles.ts";
import type { Workplace } from "../environments/workplaces.ts";
import { zstdDecompression } from "./NodeZstd.ts";
import PACK from "./packFolder.sh" with { type: "text" };
import UNPACK from "./unpackFolder.sh" with { type: "text" };

/** For one part. Much that is alike gets small, so it may be gigabytes of a folder. */
const LONG = Duration.minutes(60);
/** Parts that are on their way beside the one that is worked on. */
const AHEAD = 2;

const LINE = new TextEncoder().encode("\n");
/** How what `zstd` packed begins. Anything else was packed with `gzip`. */
const ZSTD = [0x28, 0xb5, 0x2f, 0xfd];

const failed = (what: string) => (detail: string, cause?: BlobProblem | FileFailed | ProviderError) =>
  new ProviderError({
    reason: "Unavailable",
    detail: `${what}: ${detail.trim() || "unknown reason"}`,
    ...(cause === undefined ? {} : { cause }),
  });
type Failed = ReturnType<typeof failed>;
export const notStored = failed("Couldn't archive its folders");
export const notBack = failed("Its archive can't be read");

const TOO_MUCH = "it sent more than it was asked for";

/** Others, such as those of BSD and BusyBox, take other options, and end with 1 for every error. */
const isGnuTar = ({ run }: Workplace) => Effect.map(run(["tar", "--version"]), ({ text }) => text.includes("GNU"));

/** Its template may name one by now that it was not made with. */
export const isThere = ({ files, pathOf }: Workplace, folder: string) =>
  onFiles((context) => files.exists(pathOf(folder), context)).pipe(
    Effect.catchTag("FileFailed", (error) => Effect.fail(notStored(error.message, error))),
  );

/** Runs a script of ours there until the scope closes. `exited` fails unless it `endsWell`, with what it complained of. */
const begin = Effect.fnUntraced(function* (
  at: Workplace,
  argv: ReadonlyArray<string>,
  stdout: OnPrinted["stdout"],
  because: Failed,
  endsWell: (exitCode: number) => Effect.Effect<boolean, ProviderError> = (exitCode) => Effect.succeed(exitCode === 0),
) {
  const complaint = printedText({ most: 2000 });
  const asFailed = <A, R>(effect: Effect.Effect<A, ProviderError, R>) =>
    Effect.catchTag(effect, "ProviderError", (error) => Effect.fail(because(error.message, error)));
  const program = yield* asFailed(at.start(["sh", "-c", ...argv], { stdout, stderr: complaint.take }));
  const exited = Effect.gen(function* () {
    const exitCode = yield* asFailed(program.exited);
    if (!(yield* asFailed(endsWell(exitCode)))) {
      return yield* because(complaint.whole().text.trim() || `it ended with exit code ${exitCode}`);
    }
    return undefined;
  });
  return { ...program, exited };
});

const late = (because: Failed) => because(`it took longer than ${Duration.format(LONG)}`);

/**
 * A folder of a machine, packed and cut into parts. Each is packed only as those before it are taken. It fails at its end
 * if they are not all of it.
 */
export const packFolder = (at: Workplace, folder: string): Stream.Stream<Uint8Array, ProviderError> =>
  Effect.gen(function* () {
    const came = yield* Queue.unbounded<Uint8Array, ProviderError | Cause.Done>();
    let [asked, received] = [0, 0];
    const take = (bytes: Uint8Array) => {
      received += bytes.length;
      // Anything may run in a sandbox, and could fill our memory.
      if (received > asked * PART) {
        Queue.failCauseUnsafe(came, Cause.fail(notStored(TOO_MUCH)));
      } else {
        Queue.offerUnsafe(came, bytes);
      }
    };
    // GNU's `tar` ends with 1 if something changed while it read, which is no reason to keep nothing.
    const endsWell = (exitCode: number) => (exitCode === 1 ? isGnuTar(at) : Effect.succeed(exitCode === 0));
    const { write, exited } = yield* begin(at, [PACK, "sh", at.pathOf(folder)], take, notStored, endsWell);
    const ask = Effect.suspend(() => {
      asked += 1;
      return write(LINE);
    });
    yield* Effect.replicateEffect(ask, AHEAD, { discard: true });
    yield* exited.pipe(
      // Even of an empty folder there is something.
      Effect.andThen(Effect.suspend(() => (received === 0 ? notStored("nothing came of it") : Queue.end(came)))),
      Effect.catchTag("ProviderError", (error) => Queue.fail(came, error)),
      Effect.forkScoped,
    );
    return ByteSource.inParts(Stream.fromQueue(came), PART).pipe(
      Stream.timeoutOrElse({ duration: LONG, orElse: () => Stream.fail(late(notStored)) }),
      Stream.tap(() => ask),
    );
  }).pipe(Stream.unwrap);

const isProviderError = Schema.is(ProviderError);
const unzstd = Effect.fnUntraced(function* (packed: Stream.Stream<Uint8Array, ProviderError>) {
  const from = yield* Stream.toReadableStreamEffect(packed);
  return Stream.fromReadableStream({
    evaluate: () => from.pipeThrough<Uint8Array>(zstdDecompression()),
    onError: (error) => (isProviderError(error) ? error : notBack("it is damaged")),
  });
}, Stream.unwrap);

/** Unpacks a folder in a machine over what is there. */
export const unpackFolder = Effect.fn("unpackFolder")(function* (
  at: Workplace,
  folder: string,
  content: Stream.Stream<Uint8Array, ProviderError>,
) {
  const pull = yield* Stream.toPull(content);
  const [first, ...more] = yield* Effect.catchTag(pull, "Done", () => notBack("it is empty"));
  const packed = Stream.concat(Stream.make(first, ...more), Stream.fromPull(Effect.succeed(pull)));
  const isZstd = ZSTD.every((byte, index) => first[index] === byte);
  // It may come from another image than that of its template now.
  const isOurs = isZstd && (yield* at.missing(["zstd"])).length > 0;
  const program = isOurs ? ["cat"] : [isZstd ? "zstd" : "gzip", "-dc"];
  const parts = isOurs ? ByteSource.inParts(unzstd(packed), PART) : packed;
  // Without `P`, GNU's puts off links with `..`, and then compares the inode of each folder before it gives it its mode
  // and owner. OverlayFS changes these numbers, so large archives failed. Without `p`, it takes some modes away.
  const options = (yield* isGnuTar(at)) ? "-xpPf" : "-xf";

  const taken = yield* Queue.unbounded<void, ProviderError>();
  let [sent, lines] = [0, 0];
  const count = (bytes: Uint8Array) => {
    lines += bytes.length;
    if (lines > sent) {
      Queue.failCauseUnsafe(taken, Cause.fail(notBack(TOO_MUCH)));
    } else {
      Queue.offerAllUnsafe(
        taken,
        Array.from(bytes, () => undefined),
      );
    }
  };
  const argv = [UNPACK, "sh", at.pathOf(folder), options, ...program];
  const { write, closeInput, exited } = yield* begin(at, argv, count, notBack);
  const ended = yield* Effect.forkScoped(Effect.tapError(exited, (error) => Queue.fail(taken, error)));
  const beforeLate = Effect.timeoutOrElse({ duration: LONG, orElse: () => Effect.fail(late(notBack)) });
  yield* Stream.runForEach(
    parts,
    Effect.fnUntraced(function* (bytes) {
      if (sent > AHEAD) {
        yield* beforeLate(Queue.take(taken));
      }
      sent += 1;
      yield* write(bytes);
    }),
  );
  yield* closeInput;
  // One that says too much may never end.
  yield* beforeLate(Effect.raceFirst(Fiber.join(ended), Effect.forever(Queue.take(taken))));
}, Effect.scoped);
