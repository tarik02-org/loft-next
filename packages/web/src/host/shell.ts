import * as Effect from "effect/Effect";
import type { ShellBridge } from "@loft/domain/Shell";

import { browser } from "#/host/browser.ts";
import type { Host } from "#/host/Host.ts";

/** Kept with the cookie of the server, so it is of this app and this server. */
const NOTIFIES = "loft.notifies";

/** The desktop shell, `packages/desktop`: a window that has nothing but the app in it. */
export const makeShell = (bridge: ShellBridge): Host => ({
  // Its menu has only what the app leaves alone, but this is the system's.
  keptKeys: (platform) => (platform === "mac" ? ["Mod+Q"] : []),
  // Only Windows asks for one itself. Elsewhere that is the work of a browser, and the shell would wait for nothing.
  hasPasskeys: () => /\bWindows\b/.test(navigator.userAgent) && browser.hasPasskeys(),
  // These end the page where a style is asked for in there: https://crbug.com/583473835, which 47 has mended.
  canSkipHidden: !/\bElectron\/4[56]\./.test(navigator.userAgent),
  // It has a page of its own for that, which also tells of a certificate that is not valid. A worker would hide it.
  needsWorker: false,
  swipesHistory: bridge.swipesHistory,
  notifier: {
    isOn: () => localStorage.getItem(NOTIFIES) !== null,
    turn: (isOn) => {
      if (isOn) {
        localStorage.setItem(NOTIFIES, "yes");
      } else {
        localStorage.removeItem(NOTIFIES);
      }
    },
    tell: (all) => {
      bridge.tell({ _tag: "Told", all });
    },
    show: (one) => {
      bridge.tell({ _tag: "Notify", one });
    },
    onRefused: bridge.heedRefusals,
  },
  computer: {
    heed: bridge.heedComputer,
    // It is empty for what was never a file, such as a picture that was copied.
    pathOf: (file) => bridge.pathOf(file) || undefined,
    give: bridge.give,
    takeBack: bridge.takeBack,
    choose: (word) => {
      bridge.tell({ _tag: "ThisComputer", word });
    },
  },
  desktop: {
    heed: bridge.heedDesktop,
    switchServer: (server) => {
      bridge.tell({ _tag: "SwitchServer", server });
    },
    localAction: (action) => {
      bridge.tell({ _tag: "LocalAction", action });
    },
    setAskOnLaunch: (ask) => {
      bridge.tell({ _tag: "SetAskOnLaunch", ask });
    },
    updateApp: (doing) => {
      bridge.tell({ _tag: "UpdateApp", doing });
    },
    setAppUpdates: (mode) => {
      bridge.tell({ _tag: "SetAppUpdates", mode });
    },
  },
  textMenus: {
    heed: bridge.heedMenus,
    choose: (chosen) => {
      bridge.tell({ _tag: "Chosen", chosen });
    },
  },
  appMenu: bridge.heedAppMenu && {
    tell: (menu) => {
      bridge.tell({ _tag: "AppMenu", menu });
    },
    heed: bridge.heedAppMenu,
    does: (doing) => {
      bridge.tell({ _tag: "Do", doing });
    },
  },
  showUnread: (count) => {
    browser.showUnread(count);
    bridge.tell({ _tag: "Unread", count });
  },
  showMode: (mode) => {
    bridge.tell({ _tag: "Mode", mode });
  },
  signInHere:
    bridge.signsInHere === true
      ? () => {
          bridge.tell({ _tag: "SignInHere" });
        }
      : undefined,
  askForServer: () => {
    bridge.tell({ _tag: "OtherServer" });
  },
  showLicenses: () => {
    bridge.tell({ _tag: "Licenses" });
  },
  followLinks: bridge.follow,
  signInAt: (address) =>
    Effect.sync(() => {
      bridge.tell({ _tag: "SignInAt", address });
    }),
  signsInBeside: true,
  askBeforeLeaving: browser.askBeforeLeaving,
});
