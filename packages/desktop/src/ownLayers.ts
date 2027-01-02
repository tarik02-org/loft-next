import * as Layer from "effect/Layer";

import { AppsLive } from "./AppsLive.ts";
import type { AppUpdates } from "./AppUpdates.ts";
import { AppUpdatesLive } from "./AppUpdatesLive.ts";
import { ComingBackLive } from "./ComingBackLive.ts";
import { CrashLogLive } from "./CrashLogLive.ts";
import { KeptStoreLive } from "./KeptStoreLive.ts";
import { LicensesPageLive } from "./LicensesPageLive.ts";
import { LocalServerLive } from "./LocalServerLive.ts";
import { NoticesLive } from "./NoticesLive.ts";
import { OwnPageLive } from "./OwnPageLive.ts";
import { ThisComputerLive } from "./ThisComputerLive.ts";
import { ServersLive } from "./ServersLive.ts";

/** The shell's own part, which has Electron only through its services: tests put others in their place. */
export const ownLayers = (
  appUpdates: Layer.Layer<AppUpdates, never, Layer.Services<typeof AppUpdatesLive>> = AppUpdatesLive,
) =>
  AppsLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        appUpdates,
        LicensesPageLive,
        OwnPageLive.pipe(Layer.provideMerge(LocalServerLive)),
        NoticesLive,
        ThisComputerLive,
      ),
    ),
    Layer.provideMerge(ServersLive),
    Layer.provideMerge(KeptStoreLive),
    Layer.provideMerge(CrashLogLive),
    Layer.provide(ComingBackLive),
  );
