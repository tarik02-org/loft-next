import { spawn } from "node:child_process";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { Updater, UpdaterNotStarted } from "./Updater.ts";

export const makeUpdater = Effect.fn("makeUpdater")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const app = yield* ElectronApp;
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
    yield* Effect.callback<void, UpdaterNotStarted>((resume) => {
      const args = ["replace-app", replaced, "--program", inApp, "--with", newer, "--folder", folder];
      // By its input it knows that the app has ended: nobody else has the other end.
      const started = spawn(own, [...args, ...(opens ? ["--open"] : [])], {
        cwd: folder,
        detached: true,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
      started.once("spawn", () => {
        started.unref();
        resume(Effect.void);
      });
      started.once("error", (cause) => {
        resume(Effect.fail(new UpdaterNotStarted({ cause })));
      });
    });
  });

  return Updater.of({ isThere, start });
});

export const UpdaterLive = Layer.effect(Updater, makeUpdater());
