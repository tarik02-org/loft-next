import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import { app, BaseWindow, dialog, nativeTheme, screen, systemPreferences, WebContentsView } from "electron";
import type { BaseWindowConstructorOptions, WebPreferences } from "electron";

import type { ShellChosen, ShellDoing } from "@loft/domain/Shell";
import { NO_SWIPE_ARGUMENT } from "../channels.ts";
import { isCrash } from "../Crash.ts";
import type { Question } from "../leaving.ts";
import { appCommandStep, swipeStep } from "../navigation.ts";
import type { HistoryStep } from "../navigation.ts";
import { ElectronWindow, WindowEvent } from "./ElectronWindow.ts";
import type { OpenWindow, WindowOptions } from "./ElectronWindow.ts";
import { act as actOn } from "./acting.ts";
import { openMenuWithAlt, showContextMenus } from "./menu.ts";
import { load, reload } from "./reload.ts";
import { during, makeRunning } from "./running.ts";
import { followMode, withoutFrame } from "./titleBar.ts";

/** What any window has, whoever wrote its page. */
const CLOSED_IN = { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false } as const;

/** The ground of the theme "Rafter", for as long as there is no page. */
const ground = () => (nativeTheme.shouldUseDarkColors ? "#020707" : "#f0f7f7");

/** Asks over a window, and waits for the answer: whether to leave or proceed. */
function askDialog(window: BaseWindow, { message, detail, leave, stay }: Question): boolean {
  const buttons = [leave, stay];
  const staying = buttons.indexOf(stay);
  return (
    dialog.showMessageBoxSync(window, {
      type: "warning",
      message,
      detail,
      buttons,
      defaultId: staying,
      cancelId: staying,
      noLink: true,
    }) !== staying
  );
}

interface ActiveView {
  readonly view: WebContentsView;
  readonly preload: WindowOptions["preload"];
  readonly detach: () => void;
  readonly onClosed: () => void;
}

interface WindowHost {
  readonly window: BaseWindow;
  readonly isFrameless: boolean;
  readonly own: Scope.Closeable;
  active: ActiveView | undefined;
}

function fit({ window, active }: WindowHost) {
  if (active !== undefined && !window.isDestroyed() && !active.view.webContents.isDestroyed()) {
    const { width, height } = window.contentView.getBounds();
    active.view.setBounds({ x: 0, y: 0, width, height });
  }
}

function resizeFor(window: BaseWindow, { x, y, width, height, minWidth, minHeight }: WindowOptions) {
  if (window.isMaximized()) {
    window.unmaximize();
  }
  window.setMinimumSize(minWidth ?? 0, minHeight ?? 0);
  const animate = process.platform === "darwin" && !systemPreferences.getAnimationSettings().prefersReducedMotion;
  if (x !== undefined && y !== undefined) {
    window.setBounds({ x, y, width, height }, animate);
    return;
  }
  const { workArea } = screen.getDisplayMatching(window.getBounds());
  window.setBounds(
    {
      x: workArea.x + Math.max(0, Math.round((workArea.width - width) / 2)),
      y: workArea.y + Math.max(0, Math.round((workArea.height - height) / 2)),
      width,
      height,
    },
    animate,
  );
}

export const makeElectronWindow = Effect.fn("makeElectronWindow")(function* () {
  const path = yield* Path.Path;
  const all = yield* Effect.scope;
  const run = yield* makeRunning();
  /** Those that are to go, whatever they say of being hidden or beforeunload. */
  const going = new WeakSet<BaseWindow>();
  /** Maps active WebContents IDs to their host BaseWindow so another view can reuse the same OS window. */
  const hosts = new Map<number, WindowHost>();
  const fronts = new Set<(contents: number | undefined) => Effect.Effect<void>>();
  const tellFront = (host: WindowHost | undefined) => {
    for (const handle of fronts) {
      run(handle(host?.active?.view.webContents.id));
    }
  };
  let isQuitting = false;
  let isAskingOnQuit = false;
  const onQuitting = () => {
    isQuitting = true;
  };
  yield* during(
    () => app.on("before-quit", onQuitting),
    () => app.off("before-quit", onQuitting),
  );

  const windowOptionsOf = (options: WindowOptions): BaseWindowConstructorOptions => {
    const { x, y, width, height, minWidth, minHeight, isFrameless } = options;
    return {
      title: "Loft",
      width,
      height,
      ...(x === undefined || y === undefined ? {} : { x, y }),
      ...(minWidth === undefined ? {} : { minWidth }),
      ...(minHeight === undefined ? {} : { minHeight }),
      ...(isFrameless ? withoutFrame() : {}),
      backgroundColor: ground(),
      autoHideMenuBar: true,
      // Linux asks each window for one. Elsewhere it is that of the program.
      ...(process.platform === "linux" ? { icon: path.join(import.meta.dirname, "icon-512.png") } : {}),
    };
  };

  const webPreferencesOf = ({ partition, preload, args = [] }: WindowOptions): WebPreferences => ({
    ...CLOSED_IN,
    partition,
    additionalArguments: [
      ...args,
      ...(process.platform === "darwin" && !systemPreferences.isSwipeTrackingFromScrollEventsEnabled()
        ? [NO_SWIPE_ARGUMENT]
        : []),
    ],
    ...(preload === undefined ? {} : { preload: path.join(import.meta.dirname, `${preload}.cjs`) }),
  });

  const hearFront: ElectronWindow["Service"]["hearFront"] = Effect.fn("ElectronWindow.hearFront")((handle) =>
    during(
      () => fronts.add(handle),
      () => fronts.delete(handle),
    ),
  );

  const screens = Effect.sync(() => screen.getAllDisplays().map(({ workArea }) => workArea));

  const canShow = Effect.callback<boolean>((resume) => {
    const { webContents } = new WebContentsView({ webPreferences: CLOSED_IN });
    webContents.loadURL("data:text/html,Loft").then(
      () => {
        resume(Effect.succeed(true));
      },
      () => {
        resume(Effect.succeed(false));
      },
    );
    return Effect.sync(() => {
      webContents.close();
    });
  });

  const open = Effect.fnUntraced(function* (options: WindowOptions) {
    const { reuse, isFrameless, mayGo, beforeLeaving, isOnlyHidden, drawsMenus, drawsAppMenu, hear } = options;
    const existing = reuse === undefined ? undefined : hosts.get(reuse.contents);
    const reused =
      existing !== undefined && !existing.window.isDestroyed() && existing.isFrameless === isFrameless
        ? existing
        : undefined;

    let host: WindowHost;
    if (reused !== undefined) {
      host = reused;
    } else {
      const own = yield* Scope.fork(all);
      const window = new BaseWindow(windowOptionsOf(options));
      host = { window, isFrameless, own, active: undefined };
      window.contentView.on("bounds-changed", () => fit(host));
      window.on("resized", () => fit(host));
      window.on("focus", () => tellFront(host));
      window.on("closed", () => {
        const last = host.active;
        host.active = undefined;
        if (last !== undefined) {
          last.detach();
          last.onClosed();
        }
        if (BaseWindow.getFocusedWindow() === null) {
          tellFront(undefined);
        }
        run(Scope.close(host.own, Exit.void));
      });
      if (isFrameless) {
        yield* Scope.provide(followMode(window), own);
      }
    }

    const { window } = host;
    const view = new WebContentsView({ webPreferences: webPreferencesOf(options) });
    view.setBackgroundColor(ground());
    const { webContents } = view;
    let isDetached = false;
    /** Set while `askLeave` waits for `beforeunload` to either destroy the contents or be cancelled by Stay. */
    let onStay: (() => void) | undefined;

    /** Whether the person has pressed something since the page last pasted: it gets no copied files by itself. */
    let hasPressed = false;
    let pressedAt = 0;
    const press = () => {
      hasPressed = true;
      pressedAt = Date.now();
    };
    webContents.on("before-input-event", (_event, { type }) => {
      if (type === "keyDown") {
        press();
      }
    });
    webContents.on("before-mouse-event", (_event, { type }) => {
      if (type === "mouseDown") {
        press();
      }
    });
    const mayDo = (doing: ShellDoing): boolean => {
      if (doing !== "paste" && doing !== "pastePlain") {
        return true;
      }
      const may = hasPressed;
      hasPressed = false;
      return may;
    };

    const whileActive = (act: () => void) =>
      Effect.sync(() => {
        if (!isDetached && !window.isDestroyed() && !webContents.isDestroyed()) {
          act();
        }
      });

    const answerMenu = showContextMenus(webContents, {
      run,
      areDrawn: () => drawsMenus?.() === true,
      draw: (menu) => {
        tell(WindowEvent.MenuWanted({ menu }));
      },
    });

    const handle: OpenWindow = {
      contents: webContents.id,
      address: Effect.sync(() => (webContents.isDestroyed() ? "" : webContents.getURL())),
      place: Effect.sync(() =>
        window.isDestroyed()
          ? { x: 0, y: 0, width: 0, height: 0, isMaximized: false }
          : { ...window.getNormalBounds(), isMaximized: window.isMaximized() },
      ),
      load: (address) =>
        whileActive(() => {
          run(load(webContents, address));
        }),
      reload: whileActive(() => {
        run(reload(webContents));
      }),
      tell: ({ name, encode }, message) =>
        whileActive(() => {
          webContents.send(name, encode(message));
        }),
      maximize: whileActive(() => {
        window.maximize();
      }),
      isPutAway: Effect.sync(
        () => !isDetached && !window.isDestroyed() && !window.isVisible() && !window.isMinimized(),
      ),
      bringUp: whileActive(() => {
        if (window.isMinimized()) {
          window.restore();
        }
        window.show();
        window.focus();
      }),
      chooseFolder: Effect.suspend(() =>
        isDetached || window.isDestroyed()
          ? Effect.succeed(null)
          : Effect.map(
              Effect.promise(() =>
                dialog.showOpenDialog(window, {
                  properties: ["openDirectory", "createDirectory", "showHiddenFiles"],
                  buttonLabel: "Choose",
                }),
              ),
              ({ filePaths: [folder] }) => folder ?? null,
            ),
      ),
      confirm: (question) =>
        Effect.sync(() => (!isDetached && !window.isDestroyed() ? askDialog(window, question) : false)),
      askLeave: Effect.callback<boolean>((resume) => {
        if (isDetached || window.isDestroyed() || webContents.isDestroyed() || beforeLeaving === undefined) {
          resume(Effect.succeed(true));
          return;
        }
        if (onStay !== undefined) {
          resume(Effect.succeed(false));
          return;
        }
        let settled = false;
        const finish = (allowed: boolean) => {
          if (settled) {
            return;
          }
          settled = true;
          webContents.off("destroyed", onDestroyed);
          onStay = undefined;
          resume(Effect.succeed(allowed));
        };
        const onDestroyed = () => {
          finish(true);
        };
        onStay = () => {
          finish(false);
        };
        webContents.once("destroyed", onDestroyed);
        webContents.close({ waitForBeforeUnload: true });
      }),
      answerMenu: (chosen: ShellChosen) =>
        whileActive(() => {
          answerMenu(chosen);
        }),
      act: (doing) =>
        Effect.suspend(() =>
          isDetached || window.isDestroyed() || !mayDo(doing) ? Effect.void : actOn(doing, window),
        ),
      pressedAt: Effect.sync(() => pressedAt),
      close: Effect.sync(() => {
        if (!isDetached && !window.isDestroyed()) {
          going.add(window);
          window.close();
        }
      }),
    };

    const tell = (event: WindowEvent) => {
      if (!isDetached) {
        run(hear(event, handle));
      }
    };

    const closing = () =>
      tell(WindowEvent.Closing({ place: { ...window.getNormalBounds(), isMaximized: window.isMaximized() } }));
    const onClose = (event: Electron.Event) => {
      if (!isQuitting && !going.has(window) && isOnlyHidden?.() === true) {
        event.preventDefault();
        window.hide();
        return;
      }
      // Honor the page's beforeunload prompt before closing a BaseWindow whose view is still active.
      if (!going.has(window) && beforeLeaving !== undefined && !webContents.isDestroyed()) {
        event.preventDefault();
        // Quit asks all the windows to close at once. Nested dialogs can destroy a view even after Stay.
        if (onStay === undefined && !isAskingOnQuit) {
          const onQuit = isQuitting;
          isAskingOnQuit = onQuit;
          run(
            Effect.map(handle.askLeave, (may) => {
              if (onQuit) {
                isAskingOnQuit = false;
              }
              if (may && !isDetached && !window.isDestroyed()) {
                going.add(window);
                // Cancelling close for beforeunload also cancelled Electron's quit, not just this window.
                if (isQuitting) {
                  app.quit();
                } else {
                  window.close();
                }
              }
            }),
          );
        }
        return;
      }
      going.add(window);
      closing();
    };
    const step = (way: HistoryStep | undefined) => {
      if (webContents.isDestroyed()) {
        return;
      }
      const { navigationHistory } = webContents;
      if (way === "back" && navigationHistory.canGoBack()) {
        navigationHistory.goBack();
      } else if (way === "forward" && navigationHistory.canGoForward()) {
        navigationHistory.goForward();
      }
    };
    const onSwipe = (_event: Electron.Event, direction: string) => {
      step(swipeStep(direction));
    };
    const onAppCommand = (_event: Electron.Event, command: string) => {
      step(appCommandStep(command));
    };
    window.on("close", onClose);
    window.on("swipe", onSwipe);
    window.on("app-command", onAppCommand);

    const detach = () => {
      hosts.delete(handle.contents);
      if (!window.isDestroyed()) {
        closing();
        window.off("close", onClose);
        window.off("swipe", onSwipe);
        window.off("app-command", onAppCommand);
      }
      isDetached = true;
    };
    const onClosed = () => {
      // BaseWindow does not destroy its children's renderers for us.
      if (!webContents.isDestroyed()) {
        webContents.close();
      }
      run(hear(WindowEvent.Closed(), handle));
    };

    webContents.setWindowOpenHandler(({ url }) => {
      tell(WindowEvent.Asked({ address: url }));
      return { action: "deny" };
    });
    const stay = (event: Electron.Event<Electron.WebContentsWillNavigateEventParams>) => {
      if (event.isMainFrame && !mayGo(event.url)) {
        event.preventDefault();
        tell(WindowEvent.HeldBack({ address: event.url }));
      }
    };
    webContents.on("will-navigate", stay);
    webContents.on("will-redirect", stay);
    webContents.on("will-prevent-unload", (event) => {
      const question = beforeLeaving?.(webContents.getURL());
      if (question === undefined || askDialog(window, question)) {
        // Prevented is what the page has asked for, so that it goes.
        event.preventDefault();
      } else {
        // Nothing is about to go any more, and the next one who closes it may only hide it again.
        going.delete(window);
        isQuitting = false;
        onStay?.();
      }
    });
    webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) {
        tell(WindowEvent.Began());
      }
    });
    webContents.on("did-navigate", (_event, address, status) => {
      tell(WindowEvent.Arrived({ address, status }));
    });
    webContents.on("did-fail-load", (_event, _code, said, address, isMainFrame) => {
      // Aborted is what became a download, or was kept from going there.
      if (isMainFrame && said !== "ERR_ABORTED") {
        tell(WindowEvent.Failed({ address, said }));
      }
    });
    webContents.on("render-process-gone", (_event, details) => {
      if (!isDetached && isCrash(details) && !isQuitting && !going.has(window)) {
        tell(WindowEvent.Died({ address: webContents.getURL() }));
      }
    });
    if (isFrameless) {
      openMenuWithAlt(window, webContents, () => {
        const isOwn = drawsAppMenu?.() === true;
        if (isOwn) {
          tell(WindowEvent.AppMenuWanted());
        }
        return isOwn;
      });
    }

    // askLeave can already have destroyed the old renderer. Never replace the native root underneath it.
    const previous = host.active;
    if (previous !== undefined) {
      previous.detach();
      host.active = undefined;
      window.contentView.removeChildView(previous.view);
    }
    host.active = { view, preload: options.preload, detach, onClosed };
    hosts.set(handle.contents, host);
    window.contentView.addChildView(view);
    fit(host);
    if (window.isFocused()) {
      tellFront(host);
    }
    if (previous !== undefined && previous.preload !== options.preload) {
      resizeFor(window, options);
      fit(host);
    }
    previous?.onClosed();
    return handle;
  });

  return ElectronWindow.of({ hearFront, canShow, screens, open });
});

export const ElectronWindowLive = Layer.effect(ElectronWindow, makeElectronWindow());
