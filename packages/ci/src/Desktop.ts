import { extract } from "@electron-internal/extract-zip";
import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import { Released } from "@loft/domain/Update";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Binaries from "./Binaries.ts";
import * as Server from "./Server.ts";

export const PLATFORMS = ["mac", "win"] as const;
type Platform = (typeof PLATFORMS)[number];

const DESKTOP = "packages/desktop";
/** Loft Link, which `electron-builder.yml` takes along if it is there. */
const LINKS = "crates/cli/dist";
/** Loft's server as one file, as `pnpm binaries` makes it, which goes along in the same way. */
const SERVERS = "packages/server/dist/binaries";

/** A package of the desktop app is not what it has to be. */
export class PackageBroken extends Schema.TaggedError<PackageBroken>()("PackageBroken", {
  description: Schema.String,
}) {
  override get message(): string {
    return `The package of the desktop app is broken: ${this.description}`;
  }
}
const packageBroken = (description: string) => new PackageBroken({ description });

/** Whether a package has a program in it, where there was one to take along. */
const hasBrought = Effect.fnUntraced(function* (built: string, packed: string) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.exists(built)) && !(yield* fs.exists(packed))) {
    return yield* packageBroken(`${built} is not in it`);
  }
});

/** Electron has the terms of Chromium beside itself. They have to go along, and the shell opens them there. */
const hasChromiumLicenses = Effect.fnUntraced(function* (folder: string) {
  if (!(yield* (yield* FileSystem.FileSystem).exists(`${folder}/LICENSES.chromium.html`))) {
    return yield* packageBroken("the licenses of Chromium are not in it");
  }
});

/** Of the environment `signing` at GitHub: a certificate that Loft has made itself, and its private key, as PEM. */
const CERTIFICATE = "LOFT_MAC_CERTIFICATE";

const unpackMac = (archive: string, folder: string) =>
  Effect.tryPromise({
    try: () => extract(archive, { dir: folder }),
    catch: (cause) => packageBroken(`${archive} cannot be unpacked: ${String(cause)}`),
  });

/** What the app for Macs brings along and starts: Loft Link, and the server. */
const LINK_IN = "Contents/Resources/cli/loft";
const SERVER_IN = "Contents/Resources/server/loft";

/**
 * Looks at the app as a person has it once the archive is unpacked. `rcodesign verify` refuses every signature without a
 * certificate, so the app is compared with the one that was signed: all files, where links lead, and all signatures.
 */
const checkMac = Effect.fn("Desktop.checkMac")(function* (signed: string, archive: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-desktop-" });
  yield* unpackMac(archive, folder);
  const app = path.join(folder, path.basename(signed));
  const compared = yield* spawner.string(ChildProcess.make("rcodesign", ["diff-signatures", signed, app]));
  const others = compared.split("\n").filter((line) => /^[+-]/.test(line));
  if (others.length > 0) {
    return yield* packageBroken(
      `what comes out of the archive is not what was signed:\n${others.slice(0, 20).join("\n")}`,
    );
  }
  for (const program of ["Contents/MacOS/Loft", LINK_IN, SERVER_IN]) {
    const file = path.join(app, program);
    if ((yield* fs.exists(file)) && ((yield* fs.stat(file)).mode & 0o111) !== 0o111) {
      return yield* packageBroken(`${program} cannot be started`);
    }
  }
}, Effect.scoped);

/** The options of `rcodesign` for the certificate of Loft; nothing where there is none. */
const certificateOptions = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const certificate = yield* Config.Redacted(CERTIFICATE).pipe(Config.withDefault(Redacted.make("")));
  if (Redacted.value(certificate).trim() === "") {
    return undefined;
  }

  const file = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "loft-certificate-" }), "certificate.pem");
  yield* fs.writeFileString(file, Redacted.value(certificate), { mode: 0o600 });
  // A time from Apple's server would only matter once the certificate is over, and nobody could publish without it.
  return ["--pem-file", file, "--timestamp-url", "none"];
});

/** Signs the app with all that is in it, and packs what comes of that. */
const packMac = Effect.fnUntraced(function* (folder: string, out: string, certificate: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const options = { ...ChildProcessUtils.inheritStdio, cwd: folder };
  const archive = path.join(out, ReleaseFiles.DESKTOP_MACOS);

  // Loft Link, the server and all else in it that has a signature too, each with one of its own.
  const sign = ChildProcess.make("rcodesign", ["sign", ...certificate, "Loft.app"], options);
  yield* spawner.spawn(sign).pipe(ChildProcessUtils.checked(sign.command), Effect.scoped);

  // That of electron-builder has files in place of the links of frameworks, if it is made on Linux.
  const zip = ChildProcess.make("zip", ["-qry", path.resolve(archive), "Loft.app"], options);
  yield* spawner.spawn(zip).pipe(ChildProcessUtils.checked(zip.command), Effect.scoped);
  yield* checkMac(path.join(folder, "Loft.app"), archive);
});

/** Makes the package from the app. Only who publishes has a certificate, so here it is signed without one. */
const finishMac = Effect.fnUntraced(function* (out: string) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = path.join(DESKTOP, "release/mac-arm64");
  const options = { ...ChildProcessUtils.inheritStdio, cwd: folder };
  const link = path.resolve(folder, "Loft.app", LINK_IN);
  const server = path.resolve(folder, "Loft.app", SERVER_IN);
  yield* hasBrought(`${LINKS}/loft-cli-macos-arm64`, link);
  yield* hasBrought(`${SERVERS}/loft-darwin-arm64`, server);
  yield* hasChromiumLicenses(path.join(folder, "Loft.app/Contents/Resources"));
  // Whoever builds may keep its files for itself. What can be started stays so, which artifacts of GitHub forget.
  const permissions = ChildProcess.make("chmod", ["-R", "u=rwX,go=rX", "Loft.app"], options);
  yield* spawner.spawn(permissions).pipe(ChildProcessUtils.checked(permissions.command), Effect.scoped);
  const fs = yield* FileSystem.FileSystem;
  for (const program of [link, server]) {
    if (yield* fs.exists(program)) {
      const executable = ChildProcess.make("chmod", ["755", program], ChildProcessUtils.inheritStdio);
      yield* spawner.spawn(executable).pipe(ChildProcessUtils.checked(executable.command), Effect.scoped);
    }
  }
  yield* packMac(folder, out, []);
});

const decodeAbout = Schema.decodeEffect(Schema.fromJsonString(Released));

/**
 * Signs the package for Macs again with the certificate of Loft, so that each version is the same app to macOS, which
 * forgets what the person has allowed to an app that is another one. Without a certificate it stays as it is.
 */
export const signMac = Effect.fn("Desktop.signMac")(
  function* (out: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const certificate = yield* certificateOptions;
    if (certificate === undefined) {
      yield* Effect.logInfo(`${CERTIFICATE} is empty, so the app for Macs has no certificate`);
      return;
    }

    const archive = path.join(out, ReleaseFiles.DESKTOP_MACOS);
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-desktop-" });
    yield* unpackMac(archive, folder);
    yield* fs.remove(archive);
    yield* packMac(folder, out, certificate);

    const about = yield* decodeAbout(yield* fs.readFileString(path.join(out, ReleaseFiles.DESKTOP_MACOS_ABOUT)));
    yield* Binaries.describe(about, ReleaseFiles.DESKTOP_MACOS_ABOUT, out);
  },
  Effect.scoped,
  Effect.catchTag("ProgramFailed", ({ message }) => packageBroken(message)),
);

const finishWindows = Effect.fnUntraced(function* (out: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(DESKTOP, "release");
  yield* hasBrought(`${LINKS}/loft-cli-windows-x64.exe`, path.join(folder, "win-unpacked/resources/cli/loft.exe"));
  yield* hasBrought(`${SERVERS}/loft-win-x64.exe`, path.join(folder, "win-unpacked/resources/server/loft.exe"));
  yield* hasChromiumLicenses(path.join(folder, "win-unpacked"));
  yield* fs.copyFile(path.join(folder, ReleaseFiles.DESKTOP_WINDOWS), path.join(out, ReleaseFiles.DESKTOP_WINDOWS));
});

/** Makes the package of the desktop app for a system, from what `pnpm --dir packages/desktop build` has left. */
export const make = Effect.fn("Desktop.make")(
  function* (platform: Platform, version: string, out: string) {
    yield* (yield* FileSystem.FileSystem).makeDirectory(out, { recursive: true });
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const built = yield* DateTime.now;
    // Not through `pnpm`, which may be a script on Windows that only a shell can start.
    const pack = ChildProcess.make(
      process.execPath,
      [
        "node_modules/electron-builder/cli.js",
        ...(platform === "mac" ? ["--mac", "--arm64", "--dir"] : ["--win", "--x64"]),
        "--publish",
        "never",
        `--config.extraMetadata.version=${version}`,
        // By this the app knows what is newer than itself: the commits in the names of two nightlies are in no order.
        `--config.extraMetadata.built=${DateTime.formatIso(built)}`,
      ],
      { ...ChildProcessUtils.inheritStdio, cwd: DESKTOP },
    );
    yield* spawner.spawn(pack).pipe(ChildProcessUtils.checked("electron-builder"), Effect.scoped);
    yield* platform === "mac" ? finishMac(out) : finishWindows(out);

    const [file, about] =
      platform === "mac"
        ? [ReleaseFiles.DESKTOP_MACOS, ReleaseFiles.DESKTOP_MACOS_ABOUT]
        : [ReleaseFiles.DESKTOP_WINDOWS, ReleaseFiles.DESKTOP_WINDOWS_ABOUT];
    yield* Binaries.describe({ version, built, file }, about, out);
  },
  Effect.catchTag("ProgramFailed", ({ message }) => packageBroken(message)),
);

/** Installs the app twice without a question, and starts the server that it brought. Only for a computer that is thrown away. */
export const tryInstaller = Effect.fn("Desktop.tryInstaller")(
  function* (out: string) {
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory({ prefix: "loft-desktop-" });
    const install = (env: Record<string, string> = {}) =>
      // NSIS wants the folder last, and without quotes.
      ChildProcess.make(path.resolve(out, ReleaseFiles.DESKTOP_WINDOWS), ["/S", `/D=${folder}`], {
        ...ChildProcessUtils.inheritStdio,
        env,
        extendEnv: true,
      });
    yield* spawner.spawn(install()).pipe(ChildProcessUtils.checked("the installer"), Effect.scoped);
    yield* Server.tryOut(path.join(folder, "resources/server/loft.exe"), []);

    // As the server of somebody's own, and Loft Link, go on while another version of the app is installed: also where
    // electron-builder would not ask PowerShell, and ends all that has this name.
    const other = path.join(yield* fs.makeTempDirectory({ prefix: "loft-other-" }), "loft.exe");
    yield* fs.copyFile("C:/Windows/System32/ping.exe", other);
    const running = yield* spawner.spawn(ChildProcess.make(other, ["-t", "127.0.0.1"], { stdout: "ignore" }));
    yield* spawner
      .spawn(install({ PSExecutionPolicyPreference: "Restricted" }))
      .pipe(ChildProcessUtils.checked("the installer"), Effect.scoped);
    if (!(yield* running.isRunning)) {
      return yield* packageBroken("the installer ends programs that are called loft.exe, and not only the app");
    }
    return undefined;
  },
  Effect.scoped,
  Effect.catchTag("ProgramFailed", ({ message }) => packageBroken(message)),
);
