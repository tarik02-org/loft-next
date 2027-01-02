import * as Layer from "effect/Layer";

import { ElectronIpcLive } from "./electron/ElectronIpcLive.ts";
import { ElectronMenuLive } from "./electron/ElectronMenuLive.ts";
import { ElectronNotificationsLive } from "./electron/ElectronNotificationsLive.ts";
import { ElectronSessionLive } from "./electron/ElectronSessionLive.ts";
import { ElectronShellLive } from "./electron/ElectronShellLive.ts";
import { ElectronTrayLive } from "./electron/ElectronTrayLive.ts";
import { ElectronWindowLive } from "./electron/ElectronWindowLive.ts";
import { LinkProgramLive } from "./LinkProgramLive.ts";
import { ownLayers } from "./ownLayers.ts";
import { ServerProgramLive } from "./ServerProgramLive.ts";
import { UpdaterLive } from "./UpdaterLive.ts";

/** All of the shell but the program itself and its files. */
export const ShellLive = ownLayers().pipe(
  Layer.provide([LinkProgramLive, ServerProgramLive, UpdaterLive]),
  Layer.provideMerge(
    Layer.mergeAll(
      ElectronIpcLive,
      ElectronMenuLive,
      ElectronNotificationsLive,
      ElectronSessionLive,
      ElectronShellLive,
      ElectronTrayLive,
      ElectronWindowLive,
    ),
  ),
);
