import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { Updater } from "./Updater.ts";

export const makeUpdater = Effect.fn("makeUpdater")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* ElectronApp;
  const scope = yield* Effect.scope;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const program = path.join(yield* app.resources, "cli", app.isWindows ? "loft.exe" : "loft");

  const isThere = Effect.orElseSucceed(fs.exists(program), () => false);

  const start: Updater["Service"]["start"] = Effect.fn("Updater.start")(function* ({
    app: replaced,
    program: inApp,
    with: newer,
    folder,
    opens,
  }) {
    // The one in the app goes with it.
    const own = path.join(folder, app.isWindows ? "updater.exe" : "updater");
    yield* fs.copyFile(program, own);
    const args = ["replace-app", replaced, "--program", inApp, "--with", newer, "--folder", folder];
    // By its input it knows that the app has ended: nobody else has the other end.
    const started = yield* spawner
      .spawn(
        ChildProcess.make(own, [...args, ...(opens ? ["--open"] : [])], {
          cwd: folder,
          detached: true,
          extendEnv: true,
          stdin: "pipe",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Scope.provide(scope));
    yield* Effect.asVoid(started.unref);
  });

  return Updater.of({ isThere, start });
});

export const UpdaterLive = Layer.effect(Updater, makeUpdater());
