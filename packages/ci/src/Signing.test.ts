import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { NAMESPACES, signedPlugin } from "@loft/domain/Signed";
import * as SshSignature from "@loft/utils/SshSignature";
import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Release from "./Release.ts";
import * as Signing from "./Signing.ts";

const withKey = (key: string) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_SIGNING_KEY: key })));

/** What there is to release, and a key as the environment of GitHub has it. */
const made = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* spawner.string(
    ChildProcess.make("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", `${folder}/key`]),
  );
  yield* fs.makeDirectory(`${folder}/release`);
  const plugin = yield* Stream.make(Zip.file("plugin.json", new TextEncoder().encode("{}"))).pipe(
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );
  yield* fs.writeFile(`${folder}/release/claude-1.0.0.loft`, plugin);
  yield* fs.writeFileString(`${folder}/release/loft-server-linux-x86_64.tar.gz`, "all of Loft");
  return {
    folder,
    plugin,
    key: yield* fs.readFileString(`${folder}/key`),
    publicKey: (yield* fs.readFileString(`${folder}/key.pub`)).trim(),
  };
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer), { excludeTestServices: true })("signing a release", (it) => {
  it.effect("signs each program for a computer, and not what says its version", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { folder, key, publicKey } = yield* made;
      const [programs, out] = [`${folder}/programs`, `${folder}/signatures`];
      yield* fs.makeDirectory(programs);
      const names = ["loft-cli-linux-x64", "loft-cli-windows-x64.exe"];
      yield* Effect.forEach(names, (name) => fs.writeFileString(`${programs}/${name}`, name));
      yield* fs.writeFileString(`${programs}/loft-cli.version`, "0.2.0");
      yield* withKey(key)(Signing.signPrograms(programs, out, [publicKey]));
      expect((yield* fs.readDirectory(out)).toSorted()).toEqual(names.map((name) => `${name}.sig`));
      for (const name of names) {
        const signature = yield* fs.readFileString(`${out}/${name}.sig`);
        expect(yield* SshSignature.signer(new TextEncoder().encode(name), signature, NAMESPACES.program)).toBe(
          publicKey,
        );
      }
    }),
  );

  it.effect(
    "signs the plugins, what is said of the bundle and the desktop app, and the checksums of all as they are then",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const { folder, plugin, key, publicKey } = yield* made;
        const out = `${folder}/signed`;
        yield* fs.writeFileString(`${folder}/release/bundle.json`, `{"version":"0.2.0"}`);
        const desktop = ["loft-update-desktop-macos-arm64.json", "loft-update-desktop-windows-x64.json"];
        yield* Effect.forEach(desktop, (name) => fs.writeFileString(`${folder}/release/${name}`, name));
        yield* withKey(key)(Signing.sign(`${folder}/release`, out, [publicKey]));

        expect((yield* fs.readDirectory(out)).toSorted()).toEqual([
          "SHA256SUMS",
          "SHA256SUMS.sig",
          "bundle.json.sig",
          "claude-1.0.0.loft",
          ...desktop.map((name) => `${name}.sig`),
        ]);
        for (const name of desktop) {
          const ofDesktop = yield* fs.readFileString(`${out}/${name}.sig`);
          expect(yield* SshSignature.signer(new TextEncoder().encode(name), ofDesktop, NAMESPACES.desktop)).toBe(
            publicKey,
          );
        }
        const { unsigned, signature = "" } = signedPlugin(yield* fs.readFile(`${out}/claude-1.0.0.loft`));
        expect(unsigned).toEqual(plugin);
        expect(yield* SshSignature.signer(unsigned, signature, NAMESPACES.plugin)).toBe(publicKey);
        const bundle = yield* fs.readFile(`${folder}/release/bundle.json`);
        const ofBundle = yield* fs.readFileString(`${out}/bundle.json.sig`);
        expect(yield* SshSignature.signer(bundle, ofBundle, NAMESPACES.bundle)).toBe(publicKey);

        // As the workflows put them together, and as a person checks them who has the public key.
        yield* fs.copy(out, `${folder}/release`, { overwrite: true });
        yield* fs.writeFileString(`${folder}/release/allowed`, `loft ${publicKey}\n`);
        const checked = yield* spawner.string(
          ChildProcess.make(
            "sh",
            [
              "-c",
              "ssh-keygen -Y verify -f allowed -I loft -n file -s SHA256SUMS.sig < SHA256SUMS && sha256sum --check SHA256SUMS",
            ],
            { cwd: `${folder}/release`, extendEnv: true },
          ),
        );
        expect(checked).toContain('Good "file" signature for loft');
        expect(checked).toContain("claude-1.0.0.loft: OK");
        yield* fs.remove(`${folder}/release/allowed`);
        const names = (yield* Release.summedFilesIn(`${folder}/release`)).map(({ name }) => name);
        expect(names.filter((name) => name === "SHA256SUMS")).toHaveLength(1);
      }),
  );

  it.effect("signs the checksums of files that come without a bundle", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { folder, key, publicKey } = yield* made;
      yield* fs.remove(`${folder}/release/claude-1.0.0.loft`);
      yield* withKey(key)(Signing.sign(`${folder}/release`, `${folder}/signed`, [publicKey]));
      expect((yield* fs.readDirectory(`${folder}/signed`)).toSorted()).toEqual(["SHA256SUMS", "SHA256SUMS.sig"]);
    }),
  );

  it.effect("signs a plugin that is released by itself, with nothing beside it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { folder, key, publicKey } = yield* made;
      yield* fs.remove(`${folder}/release/loft-server-linux-x86_64.tar.gz`);
      yield* withKey(key)(Signing.sign(`${folder}/release`, `${folder}/signed`, [publicKey]));
      expect(yield* fs.readDirectory(`${folder}/signed`)).toEqual(["claude-1.0.0.loft"]);
    }),
  );

  it.effect("signs nothing without a key, or with one that Loft does not know", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { folder, key } = yield* made;
      const signing = Effect.flip(Signing.sign(`${folder}/release`, `${folder}/signed`, []));
      expect((yield* withKey("")(signing)).message).toContain("LOFT_SIGNING_KEY is empty");
      expect((yield* withKey(key)(signing)).message).toContain("does not know this key");
      expect(yield* fs.exists(`${folder}/signed`)).toBe(false);
    }),
  );
});
