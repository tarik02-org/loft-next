import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import { Released } from "@loft/domain/Update";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Tar from "effect/encoding/Tar";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** The terms of Loft, and of what others wrote in it. */
const TERMS = ["LICENSE", "THIRD_PARTY_NOTICES.md"];

const decodeAbout = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String, built: Schema.DateTimeUtcFromString })),
);
const encodeReleased = Schema.encodeEffect(Schema.fromJsonString(Released));

/** Says of a file of a release what Loft or the desktop app asks for to know whether there is a newer one. */
export const describe = Effect.fn("Binaries.describe")(function* (
  { version, built, file }: Pick<typeof Released.Type, "version" | "built" | "file">,
  about: string,
  out: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const sha256 = yield* digest.digestHex(Digest.sha256, yield* fs.readFile(path.join(out, file)));

  yield* fs.writeFileString(path.join(out, about), yield* encodeReleased({ version, built, file, sha256 }));
});

/** What the archive of each is called. */
const ARCHIVES: Readonly<Record<string, string>> = {
  "loft-linux-x64": ReleaseFiles.SERVER_LINUX_X64,
  "loft-linux-arm64": ReleaseFiles.SERVER_LINUX_ARM64,
  "loft-darwin-arm64": ReleaseFiles.SERVER_MACOS,
  "loft-win-x64.exe": ReleaseFiles.SERVER_WINDOWS,
};

/** The same files make the same archive. */
const mtime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

/** The bundle, what `bundle.json` says of it for a Loft that updates itself, and the programs that it gets besides. */
export const archiveBundle = Effect.fn("Binaries.archiveBundle")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(out, { recursive: true });
  const about = yield* decodeAbout(yield* fs.readFileString(path.join(dist, "loft/about.json")));
  const file = ReleaseFiles.updateFile(about.version);
  yield* fs.copyFile(path.join(dist, "binary/bundle.zip"), path.join(out, file));
  yield* describe({ ...about, file }, ReleaseFiles.BUNDLE_ABOUT, out);
  const support = path.join(dist, "support");
  for (const name of (yield* fs.exists(support)) ? yield* fs.readDirectory(support) : []) {
    yield* fs.copyFile(path.join(support, name), path.join(out, name));
  }
});

/** The documentation as it is in the bundle, for whoever shows it elsewhere. The same files make the same archive. */
export const archiveDocs = Effect.fn("Binaries.archiveDocs")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(out, { recursive: true });
  const docs = path.join(dist, "loft/web/docs");
  const archive = yield* Stream.fromIterable((yield* fs.readDirectory(docs, { recursive: true })).toSorted()).pipe(
    Stream.filterEffect((name) => Effect.map(fs.stat(path.join(docs, name)), ({ type }) => type === "File")),
    Stream.mapEffect((name) =>
      Effect.map(fs.readFile(path.join(docs, name)), (bytes) => Tar.file(name.replaceAll(path.sep, "/"), bytes)),
    ),
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.mkUint8Array,
  );
  const packed = new Blob([new Uint8Array(archive)]).stream().pipeThrough(new CompressionStream("gzip"));
  yield* fs.writeFile(path.join(out, ReleaseFiles.DOCS), yield* Effect.promise(() => new Response(packed).bytes()));
});

/** An archive of each binary, with the binary as `loft` in it, as downloads forget which files are programs. */
export const archiveBinaries = Effect.fn("Binaries.archiveBinaries")(function* (dist: string, out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(out, { recursive: true });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const binaries = path.join(dist, "binaries");
  for (const name of (yield* fs.readDirectory(binaries)).toSorted()) {
    const file = path.join(out, yield* Effect.fromNullishOr(ARCHIVES[name]));
    const binary = path.join(binaries, name);
    if (name.endsWith(".exe")) {
      const entries = [["loft.exe", binary], ...TERMS.map((terms) => [terms, path.join(dist, "loft", terms)] as const)];
      yield* Stream.fromIterable(entries).pipe(
        Stream.mapEffect(([as = "", from = ""]) =>
          Effect.map(fs.readFile(from), (bytes) => Zip.file(as, bytes, { mtime })),
        ),
        Stream.pipeThroughChannel(Zip.encode()),
        Stream.run(fs.sink(file)),
      );
      continue;
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-binary-" });
        yield* fs.copyFile(binary, path.join(folder, "loft"));
        yield* fs.chmod(path.join(folder, "loft"), 0o755);
        if (name.includes("darwin")) {
          // With no certificate, as the desktop app: Macs with Apple's chips start nothing without a signature.
          const sign = ChildProcess.make(
            "rcodesign",
            ["sign", path.join(folder, "loft")],
            ChildProcessUtils.inheritStdio,
          );
          yield* spawner.spawn(sign).pipe(ChildProcessUtils.checked(sign.command), Effect.scoped);
        }
        yield* Effect.forEach(TERMS, (terms) => fs.copyFile(path.join(dist, "loft", terms), path.join(folder, terms)));
        const tar = ChildProcess.make(
          "tar",
          ["-czf", file, "-C", folder, "loft", ...TERMS],
          ChildProcessUtils.inheritStdio,
        );
        yield* spawner.spawn(tar).pipe(ChildProcessUtils.checked(tar.command), Effect.scoped);
      }),
    );
  }
});

/** The binary for Windows out of its archive, back to where the desktop app takes it from. Git's Bash has no `unzip`. */
export const takeWindowsBinary = Effect.fn("Binaries.takeWindowsBinary")(function* (archives: string, dist: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const name = "loft-win-x64.exe";
  const archive = path.join(archives, yield* Effect.fromNullishOr(ARCHIVES[name]));
  const binaries = path.join(dist, "binaries");
  yield* fs.makeDirectory(binaries, { recursive: true });
  yield* fs.stream(archive).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.filter(({ header }) => header.path === "loft.exe"),
    Stream.flatMap(({ body }) => body),
    Stream.run(fs.sink(path.join(binaries, name))),
  );
});
