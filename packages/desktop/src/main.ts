import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronAppLive } from "./electron/ElectronAppLive.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import { ElectronWindowLive } from "./electron/ElectronWindowLive.ts";
import { ShellLive } from "./runtime.ts";
import { shell } from "./shell.ts";
import { sayRuns, triedIn, updatedIn } from "./updated.ts";

const isPrepared = Latch.makeUnsafe();

const main = Effect.gen(function* () {
  const app = yield* ElectronApp;
  const args = yield* app.args;
  const tried = triedIn(args);
  if (tried !== undefined) {
    yield* app.hide;
    yield* isPrepared.open;
    yield* app.ready;
    const can = yield* Effect.flatMap(ElectronWindow, ({ canShow }) => canShow).pipe(
      Effect.provide(ElectronWindowLive),
    );
    yield* can ? sayRuns(tried) : Effect.void;
    yield* app.quit;
    return;
  }

  yield* app.keepDumps;
  const updated = updatedIn(args);
  // Two of them would write over each other's file, so another one does not even read it.
  if (yield* app.isOnlyOne) {
    yield* shell(isPrepared.open).pipe(Effect.scoped, Effect.provide(ShellLive));
  } else if (updated !== undefined) {
    // The person was sooner, and has opened the new version already.
    yield* sayRuns(updated);
  }
  // What was to be written is written by now.
  yield* app.quit;
});

NodeRuntime.runMain(
  main.pipe(Effect.provide(Layer.provideMerge(ElectronAppLive, NodeServices.layer)), Effect.ensuring(isPrepared.open)),
);

// Electron becomes ready only once this module has come to its end. What it has to hear before that, such as which
// servers count as encrypted, is in a file, and reading one takes a moment.
await Effect.runPromise(isPrepared.await);
