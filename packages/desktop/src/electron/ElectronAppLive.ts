import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { app, crashReporter, nativeTheme, powerMonitor, protocol } from "electron";

import { AppEvent, ElectronApp } from "./ElectronApp.ts";
import { during, makeRunning } from "./running.ts";
import type { Chosen } from "@loft/domain/Theme";

/** As `electron-builder.yml` has it. */
const APP_ID = "loft.desktop";

export const makeElectronApp = Effect.fn("makeElectronApp")(function* () {
  const path = yield* Path.Path;
  // An AppImage is gone from where it runs as soon as it ends.
  const program = yield* Config.String("APPIMAGE").pipe(Config.withDefault(process.execPath));

  const isMac = process.platform === "darwin";
  const isWindows = process.platform === "win32";
  const dataFolder = Effect.sync(() => app.getPath("userData"));
  const homeFolder = Effect.sync(() => app.getPath("home"));
  // From a checkout, what `pnpm bundle` of the server takes too.
  const resources = Effect.sync(() => (app.isPackaged ? process.resourcesPath : `${app.getAppPath()}/dist/resources`));

  // Electron has it beside itself, and electron-builder puts it where a Mac allows one.
  const chromiumLicenses = Effect.sync(
    () =>
      `${process.platform === "darwin" ? process.resourcesPath : process.execPath.replace(/[\\/][^\\/]*$/, "")}/LICENSES.chromium.html`,
  );

  const programInApp = Effect.sync(() => process.execPath);

  const argsInApp = Effect.sync(() => process.argv.slice(1));

  const versions = Effect.sync(() => ({
    app: app.getVersion(),
    electron: process.versions.electron,
    system: `${process.platform} ${process.getSystemVersion()} ${process.arch}`,
  }));

  const keepDumps = Effect.sync(() => {
    crashReporter.start({ uploadToServer: false });
  });

  const hide = Effect.sync(() => {
    if (process.platform === "darwin") {
      app.setActivationPolicy("prohibited");
    }
    app.setPath("userData", path.join(app.getPath("temp"), `loft-${process.pid}`));
  });

  const isOnlyOne = Effect.sync(() => app.requestSingleInstanceLock());

  const prepare: ElectronApp["Service"]["prepare"] = Effect.fnUntraced(function* ({ scheme, trusted }) {
    return yield* Effect.sync(() => {
      app.enableSandbox();
      // Windows shows notifications only of a program that it knows by a name, which the package gave it.
      if (process.platform === "win32" && app.isPackaged) {
        app.setAppUserModelId(APP_ID);
      }
      // The page of a window that was put away hears what there is to notify of, and would else do so once a minute.
      app.commandLine.appendSwitch("disable-background-timer-throttling");
      protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);
      if (trusted.length > 0) {
        app.commandLine.appendSwitch("unsafely-treat-insecure-origin-as-secure", trusted.join(","));
      }
    });
  });

  let isEndedByPersonNow = true;
  const ready = Effect.promise(() => app.whenReady()).pipe(
    // Windows ends the app then without a word, so nothing comes after that.
    Effect.andThen(
      Effect.sync(() =>
        powerMonitor.on("shutdown", () => {
          isEndedByPersonNow = false;
        }),
      ),
    ),
    Effect.asVoid,
  );
  const isEndedByPerson = Effect.sync(() => isEndedByPersonNow);

  const hear: ElectronApp["Service"]["hear"] = Effect.fnUntraced(function* (handle) {
    const run = yield* makeRunning();
    const tell = (event: AppEvent) => {
      run(handle(event));
    };
    const onLink = (event: Electron.Event, url: string) => {
      event.preventDefault();
      tell(AppEvent.LinkOpened({ url }));
    };
    const onStartedAgain = (_event: Electron.Event, args: ReadonlyArray<string>) => {
      tell(AppEvent.StartedAgain({ args }));
    };
    const onActivated = () => {
      tell(AppEvent.Activated());
    };
    const onLastClosed = () => {
      tell(AppEvent.LastWindowClosed());
    };
    const onPageGone = (
      _event: Electron.Event,
      contents: Electron.WebContents,
      { reason, exitCode }: Electron.RenderProcessGoneDetails,
    ) => {
      tell(AppEvent.ProcessGone({ process: "Page", reason, exitCode, address: contents.getURL() }));
    };
    const onChildGone = (_event: Electron.Event, { type, name, reason, exitCode }: Electron.Details) => {
      tell(AppEvent.ProcessGone({ process: type, ...(name === undefined ? {} : { name }), reason, exitCode }));
    };
    const onEnding = (event: Electron.Event) => {
      event.preventDefault();
      tell(AppEvent.Ending());
    };
    yield* during(
      () => {
        app.on("open-url", onLink);
        app.on("second-instance", onStartedAgain);
        app.on("activate", onActivated);
        app.on("window-all-closed", onLastClosed);
        app.on("render-process-gone", onPageGone);
        app.on("child-process-gone", onChildGone);
        app.on("will-quit", onEnding);
      },
      () => {
        app.off("open-url", onLink);
        app.off("second-instance", onStartedAgain);
        app.off("activate", onActivated);
        app.off("window-all-closed", onLastClosed);
        app.off("render-process-gone", onPageGone);
        app.off("child-process-gone", onChildGone);
        app.off("will-quit", onEnding);
      },
    );
  });

  const takeLinks = Effect.fnUntraced(function* (scheme: string) {
    return yield* Effect.sync(() => {
      // Of what the system would run from a checkout, it would only know that it is Electron.
      if (app.isPackaged) {
        app.setAsDefaultProtocolClient(scheme);
      }
    });
  });

  const showMode = Effect.fnUntraced(function* (mode: Chosen["mode"]) {
    return yield* Effect.sync(() => {
      nativeTheme.themeSource = mode;
    });
  });

  const showUnread = Effect.fnUntraced(function* (count: number) {
    return yield* Effect.sync(() => {
      if (app.dock === undefined) {
        app.setBadgeCount(count);
      } else {
        app.dock.setBadge(count === 0 ? "" : String(count));
      }
    });
  });

  const quit = Effect.sync(() => {
    app.quit();
  });

  const restart = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
    return yield* Effect.sync(() => {
      isEndedByPersonNow = false;
      app.relaunch({ execPath: program, args: [...args] });
      app.quit();
    });
  });

  return ElectronApp.of({
    isMac,
    isWindows,
    dataFolder,
    homeFolder,
    resources,
    chromiumLicenses,
    program: programInApp,
    args: argsInApp,
    versions,
    keepDumps,
    hide,
    isOnlyOne,
    prepare,
    ready,
    hear,
    takeLinks,
    showMode,
    showUnread,
    quit,
    isEndedByPerson,
    restart,
  });
});

export const ElectronAppLive = Layer.effect(ElectronApp, makeElectronApp());
