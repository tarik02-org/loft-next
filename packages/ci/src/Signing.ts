import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import { NAMESPACES, signedPlugin, withSignature } from "@loft/domain/Signed";
import * as SshSignature from "@loft/utils/SshSignature";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as Release from "./Release.ts";

/** Of the environment `signing` at GitHub. It is empty, and not missing, where a workflow has not passed it on. */
const KEY = "LOFT_SIGNING_KEY";
/** What `ssh-keygen` calls a file that is for nothing more than that. */
const FILE = "file";
/** What is said of files that Loft and the desktop app get for themselves, each with a signature for that alone. */
const ABOUTS: ReadonlyMap<string, string> = new Map([
  [ReleaseFiles.BUNDLE_ABOUT, NAMESPACES.bundle],
  [ReleaseFiles.DESKTOP_MACOS_ABOUT, NAMESPACES.desktop],
  [ReleaseFiles.DESKTOP_WINDOWS_ABOUT, NAMESPACES.desktop],
]);
/** Beside the programs: it only says which version they are. */
const VERSION_OF_PROGRAMS = ".version";

export class CannotSign extends Schema.TaggedError<CannotSign>()("CannotSign", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** The key in a file that is gone afterwards, as `ssh-keygen` wants one. */
const keyFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = Redacted.value(yield* Config.Redacted(KEY).pipe(Config.withDefault(Redacted.make(""))));
  if (key.trim() === "") {
    return yield* new CannotSign({ detail: `${KEY} is empty: there is none, or this workflow was not given it` });
  }
  const file = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "loft-key-" }), "key");
  yield* fs.writeFileString(file, `${key.trim()}\n`, { mode: 0o600 });
  return file;
});

/** Says which key there is, and whether Loft goes by it. */
export const lookAtKey = Effect.fn("Signing.lookAtKey")(function* (known: ReadonlyArray<string>) {
  const { by } = yield* SshSignature.sign(new Uint8Array(), { key: yield* keyFile, namespace: FILE });
  yield* Effect.logInfo(`${yield* SshSignature.fingerprint(by)} is the key of CI: ${by}`);
  if (!known.includes(by)) {
    return yield* new CannotSign({ detail: "Loft does not know this key: it is not in LOFT_KEYS" });
  }
  return undefined;
}, Effect.scoped);

/** Signs the programs that Loft gives out for computers, and puts the signature of each into the other folder. */
export const signPrograms = Effect.fn("Signing.signPrograms")(function* (
  folder: string,
  out: string,
  known: ReadonlyArray<string>,
) {
  yield* lookAtKey(known);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = yield* keyFile;
  yield* fs.makeDirectory(out, { recursive: true });
  const programs = (yield* Release.filesIn(folder)).filter(({ name }) => !name.endsWith(VERSION_OF_PROGRAMS));
  yield* Effect.forEach(
    programs,
    Effect.fnUntraced(function* ({ name, bytes }) {
      const { signature } = yield* SshSignature.sign(bytes, { key, namespace: NAMESPACES.program });
      yield* fs.writeFileString(path.join(out, `${name}.sig`), signature);
    }),
    { discard: true },
  );
}, Effect.scoped);

/**
 * Signs what a release has in that folder, and puts into the other one what is new or changed by it: the plugins, and
 * where there is more than these the checksums of all files. Beside what is said of a file comes the signature of that.
 */
export const sign = Effect.fn("Signing.sign")(function* (folder: string, out: string, known: ReadonlyArray<string>) {
  yield* lookAtKey(known);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = yield* keyFile;
  yield* fs.makeDirectory(out, { recursive: true });
  const signatureOf = (bytes: Uint8Array, namespace: string) =>
    Effect.map(SshSignature.sign(bytes, { key, namespace }), ({ signature }) => signature);

  const files = yield* Effect.forEach(
    yield* Release.filesIn(folder),
    Effect.fnUntraced(function* ({ name, bytes }) {
      if (!name.endsWith(".loft")) {
        return { name, bytes };
      }
      const { unsigned } = signedPlugin(bytes);
      const signed = withSignature(unsigned, yield* signatureOf(unsigned, NAMESPACES.plugin));
      yield* fs.writeFile(path.join(out, name), signed);
      return { name, bytes: signed };
    }),
  );
  if (files.every(({ name }) => name.endsWith(".loft"))) {
    return;
  }
  for (const { name, bytes } of files) {
    const namespace = ABOUTS.get(name);
    if (namespace !== undefined) {
      yield* fs.writeFileString(path.join(out, `${name}.sig`), yield* signatureOf(bytes, namespace));
    }
  }
  const sums = yield* Release.sumsOf(files);
  yield* fs.writeFile(path.join(out, sums.name), sums.bytes);
  yield* fs.writeFileString(path.join(out, `${sums.name}.sig`), yield* signatureOf(sums.bytes, FILE));
}, Effect.scoped);
