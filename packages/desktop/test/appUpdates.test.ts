import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { DESKTOP_WINDOWS, DESKTOP_WINDOWS_ABOUT } from "@loft/domain/ReleaseFiles";
import { NAMESPACES } from "@loft/domain/Signed";
import type { UpdateMode } from "@loft/domain/Update";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as SshSignature from "@loft/utils/SshSignature";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { asTheApp, makeAppUpdates } from "../src/AppUpdatesLive.ts";
import type { AppUpdates } from "../src/AppUpdates.ts";
import { KeptStore } from "../src/KeptStore.ts";
import { makeElectron } from "./standIns.ts";

const OWN = { version: "0.1.0-nightly.20270102.aaaaaaa", built: "2027-01-02T12:00:00.000Z" };
// Its commit sorts before that of the one that runs.
const NEWER = { version: "0.1.0-nightly.20270102.0000000", built: "2027-01-02T15:00:00.000Z" };
const address = (name: string) => `https://github.example/${name}`;
const PACKAGE = "an installer";

const keyIn = Effect.fnUntraced(function* (folder: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* spawner.string(
    ChildProcess.make("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", `${folder}/${name}`]),
  );
  return (yield* fs.readFileString(`${folder}/${name}.pub`)).trim();
});

interface Offered {
  readonly version: string;
  readonly built: string;
  /** What the file of the release has in it. What is signed is always of the real one. */
  readonly file?: string;
  readonly isForged?: boolean;
}

/** The app on Windows, and a release that it is offered. */
const running = (
  { file = PACKAGE, isForged = false, ...release }: Offered,
  use: (there: {
    readonly updates: AppUpdates["Service"];
    readonly electron: ReturnType<typeof makeElectron>;
    readonly folder: string;
    readonly asked: () => number;
  }) => Effect.Effect<void, unknown, FileSystem.FileSystem | KeptStore>,
  { mode = "tell", problem }: { readonly mode?: UpdateMode; readonly problem?: string } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${folder}/app.asar`);
    yield* fs.writeFileString(`${folder}/app.asar/package.json`, JSON.stringify(OWN));
    yield* fs.makeDirectory(`${folder}/Programs/Loft`, { recursive: true });
    if (problem !== undefined) {
      yield* fs.makeDirectory(`${folder}/Programs/.loft-update`);
      yield* fs.writeFileString(`${folder}/Programs/.loft-update/problem`, problem);
    }

    const key = yield* keyIn(folder, "key");
    yield* keyIn(folder, "other");
    const sha256 = Hex.encode(yield* (yield* Digest.Digest).digest(Digest.sha256, new TextEncoder().encode(PACKAGE)));
    const about = JSON.stringify({ ...release, file: DESKTOP_WINDOWS, sha256 });
    const { signature } = yield* SshSignature.sign(new TextEncoder().encode(about), {
      key: `${folder}/${isForged ? "other" : "key"}`,
      namespace: NAMESPACES.desktop,
    });

    const electron = makeElectron({ folder, isWindows: true, program: `${folder}/Programs/Loft/Loft.exe` });
    let asked = 0;
    electron.answers.set("https://api.github.com/repos/tarik02-org/loft/releases?per_page=100", () => {
      asked += 1;
      const names = [DESKTOP_WINDOWS, DESKTOP_WINDOWS_ABOUT, `${DESKTOP_WINDOWS_ABOUT}.sig`];
      return Response.json([
        {
          tag_name: `v${release.version}`,
          draft: false,
          prerelease: true,
          published_at: release.built,
          assets: names.map((name) => ({ name, browser_download_url: address(name) })),
        },
      ]);
    });
    electron.answers.set(address(DESKTOP_WINDOWS_ABOUT), new Response(about));
    electron.answers.set(address(`${DESKTOP_WINDOWS_ABOUT}.sig`), new Response(signature));
    electron.answers.set(address(DESKTOP_WINDOWS), new Response(file));

    yield* Effect.gen(function* () {
      yield* (yield* KeptStore).change((kept) => ({
        ...kept,
        appUpdates: mode,
        appTried: problem === undefined ? null : release.version,
      }));
      yield* use({ updates: yield* makeAppUpdates([key]), electron, folder, asked: () => asked });
    }).pipe(Effect.provide(asTheApp.pipe(Layer.provideMerge(Layer.merge(electron.layer, electron.updater)))));
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)));

it.live("gets what Loft has signed and built later, and has it in place as the person quits", () =>
  running(NEWER, ({ updates, electron, folder }) =>
    Effect.gen(function* () {
      yield* updates.check;
      expect(yield* updates.now).toMatchObject({ version: OWN.version, newer: NEWER.version, step: null });
      yield* updates.finish;
      expect(electron.replaced).toEqual([]);

      expect(yield* updates.get).toBe(true);
      expect(yield* updates.now).toMatchObject({ step: "ready", problem: null });
      yield* updates.finish;
      const installer = `${folder}/Programs/.loft-update/${NEWER.version}/${DESKTOP_WINDOWS}`;
      expect(electron.replaced).toEqual([
        {
          app: `${folder}/Programs/Loft`,
          program: "Loft.exe",
          with: installer,
          folder: `${folder}/Programs/.loft-update`,
          opens: false,
        },
      ]);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(installer)).toBe(PACKAGE);
    }),
  ),
);

it.live("takes nothing that somebody else has signed", () =>
  running({ ...NEWER, isForged: true }, ({ updates, electron }) =>
    Effect.gen(function* () {
      yield* updates.check;
      expect(yield* updates.now).toMatchObject({
        newer: null,
        problem: "The newest version isn't signed by Loft, so it wasn't installed",
      });
      expect(yield* updates.get).toBe(false);
      yield* updates.finish;
      expect(electron.replaced).toEqual([]);
    }),
  ),
);

it.live("takes no older version, also if Loft has signed it", () =>
  running({ version: "0.1.0-nightly.20270102.fffffff", built: "2027-01-02T09:00:00.000Z" }, ({ updates }) =>
    Effect.gen(function* () {
      yield* updates.check;
      expect(yield* updates.now).toMatchObject({ newer: null, problem: null });
      expect(yield* updates.get).toBe(false);
    }),
  ),
);

it.live("keeps nothing of a file that is another one than what was signed", () =>
  running({ ...NEWER, file: "something else" }, ({ updates, electron, folder }) =>
    Effect.gen(function* () {
      yield* updates.check;
      expect(yield* updates.get).toBe(false);
      expect(yield* updates.now).toMatchObject({ newer: NEWER.version, step: null });
      expect((yield* updates.now)?.problem).toContain("incomplete");
      yield* updates.finish;
      expect(electron.replaced).toEqual([]);
      expect(yield* (yield* FileSystem.FileSystem).readDirectory(`${folder}/Programs/.loft-update`)).toEqual([]);
    }),
  ),
);

it.live("installs nothing while the system shuts down", () =>
  running(NEWER, ({ updates, electron }) =>
    Effect.gen(function* () {
      yield* updates.check;
      yield* updates.get;
      electron.shutDown();
      yield* updates.finish;
      expect(electron.replaced).toEqual([]);
    }),
  ),
);

const settled = (
  updates: AppUpdates["Service"],
  isSo: (now: Effect.Success<AppUpdates["Service"]["now"]>) => boolean,
) => waitUntil("the app to have looked", isSo)(updates.now);

it.live("looks and gets it by itself only if the person wants that", () =>
  Effect.gen(function* () {
    yield* running(
      NEWER,
      ({ updates }) =>
        Effect.gen(function* () {
          yield* updates.begin;
          yield* settled(updates, (now) => now?.step === "ready");
        }).pipe(Effect.scoped),
      { mode: "itself" },
    );
    yield* running(
      NEWER,
      ({ updates, asked }) =>
        Effect.gen(function* () {
          yield* updates.begin;
          expect(yield* Effect.sync(asked).pipe(stays((times) => times === 0))).toBe(0);
          yield* updates.choose("tell");
          expect(yield* updates.now).toMatchObject({ newer: NEWER.version, step: null });
        }).pipe(Effect.scoped),
      { mode: "off" },
    );
  }),
);

it.live("tries a version that didn't run again only if the person says so", () =>
  running(
    NEWER,
    ({ updates }) =>
      Effect.gen(function* () {
        yield* updates.begin;
        const now = yield* settled(updates, (one) => one?.newer === NEWER.version);
        expect(now).toMatchObject({
          step: null,
          problem: "The new version ended as it started, so the one before is back",
        });
        yield* updates.check;
        expect(yield* updates.now).toMatchObject({ step: null, problem: now?.problem });
        expect(yield* updates.get).toBe(true);
      }).pipe(Effect.scoped),
    { mode: "itself", problem: "The new version ended as it started" },
  ),
);
