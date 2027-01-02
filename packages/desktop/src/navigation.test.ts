import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import { Tell } from "./contract.ts";
import { isOf } from "./hearing.ts";
import {
  appCommandStep,
  destinationOf,
  isApp,
  isPermitted,
  isSignInPage,
  MICROPHONE,
  swipeStep,
} from "./navigation.ts";

const SERVER = Server.make("https://loft.example.com");

describe("where a link leads", () => {
  it.each([
    [`${SERVER}/threads/1`, "app"],
    [`${SERVER}/api/attachments/1`, "app"],
    ["https://github.com/a/b", "browser"],
    ["mailto:somebody@example.com", "browser"],
    // Another origin is another place, however like the server it is.
    ["http://loft.example.com/", "browser"],
    [`${SERVER}:8443/`, "browser"],
    [`${SERVER}.evil.example/`, "browser"],
    ["https://loft.example.com@evil.example/", "browser"],
    ["file:///etc/passwd", "nowhere"],
    ["javascript:alert(1)", "nowhere"],
    ["data:text/html,hello", "nowhere"],
    ["smb://host/share", "nowhere"],
    ["ms-msdt:/id", "nowhere"],
    [`blob:${SERVER}/1`, "nowhere"],
    ["vscode://vscode-remote/ssh-remote+nimbus.loft/work/harbour?windowId=_blank", "browser"],
    ["cursor://file/work/harbour/tide.ts:12", "browser"],
    ["zed://ssh/nimbus.loft/work/harbour", "browser"],
    // Editors do more than that by their addresses.
    ["vscode://vscode.git/clone?url=https://evil.example", "nowhere"],
    ["cursor://anysphere.cursor-deeplink/mcp/install?name=a", "nowhere"],
    ["zed://extension/a", "nowhere"],
    ["jetbrains://gateway/ssh/environment?h=a", "nowhere"],
    ["no address", "nowhere"],
  ])("%s: %s", (address, destination) => {
    expect(destinationOf(address, SERVER)).toBe(destination);
  });
});

it("tells pages of the app from what the server gives out", () => {
  expect(isApp(`${SERVER}/`)).toBe(true);
  expect(isApp(`${SERVER}/threads/1`)).toBe(true);
  expect(isApp(`${SERVER}/api/attachments/1`)).toBe(false);
  expect(isApp(`${SERVER}/docs/guide/threads`)).toBe(false);
  expect(isApp("no address")).toBe(false);
});

describe("signing in at a service", () => {
  it("is on pages of the web, and in the open only within a private network", () => {
    expect(isSignInPage("https://github.com/login/oauth/authorize?client_id=1")).toBe(true);
    expect(isSignInPage("http://git.local/oauth")).toBe(true);
    expect(isSignInPage("http://git.example.com/oauth")).toBe(false);
    expect(isSignInPage("file:///etc/passwd")).toBe(false);
    expect(isSignInPage("vscode://settings")).toBe(false);
  });
});

describe("what a page may ask of the system", () => {
  it("is the clipboard and the whole screen, for the server's own", () => {
    expect(isPermitted("clipboard-sanitized-write", SERVER, true, SERVER)).toBe(true);
    for (const own of ["clipboard-read", "fullscreen", MICROPHONE]) {
      expect(isPermitted(own, `${SERVER}/`, true, SERVER)).toBe(true);
      expect(isPermitted(own, "https://github.com/", true, SERVER)).toBe(false);
      expect(isPermitted(own, "", true, SERVER)).toBe(false);
      // A page inside of another, as that of a service to sign in to, or a craft.
      expect(isPermitted(own, SERVER, false, SERVER)).toBe(false);
    }
    for (const other of ["media", "geolocation", "notifications", "openExternal", "fileSystem", "hid"]) {
      expect(isPermitted(other, SERVER, true, SERVER)).toBe(false);
    }
  });
});

describe("what a page tells the shell", () => {
  const own = { contents: 1, origin: SERVER, address: `${SERVER}/`, isWholePage: true };

  it("is heard from the server's own page alone", () => {
    expect(isOf(own, SERVER)).toBe(true);
    expect(isOf({ ...own, origin: "https://evil.example" }, SERVER)).toBe(false);
    expect(isOf({ ...own, origin: "null" }, SERVER)).toBe(false);
    expect(isOf({ ...own, isWholePage: false }, SERVER)).toBe(false);
  });

  it("is passed over if the shell does not know it", () => {
    for (const message of [
      undefined,
      "Unread",
      { _tag: "Later", count: 3 },
      { _tag: "Unread", count: -1 },
      { _tag: "Unread", count: "3" },
      { _tag: "Mode", mode: "sepia" },
      { _tag: "SignInAt" },
    ]) {
      expect(Tell.decode(message)).toEqual(Option.none());
    }
    expect(Tell.decode({ _tag: "Mode", mode: "dark" })).toEqual(Option.some({ _tag: "Mode", mode: "dark" }));
    expect(Tell.decode({ _tag: "Unread", count: 3 })).toEqual(Option.some({ _tag: "Unread", count: 3 }));
  });
});

describe("window navigation gestures and commands", () => {
  it("maps macOS swipe directions to history steps", () => {
    expect(swipeStep("left")).toBe("back");
    expect(swipeStep("right")).toBe("forward");
    expect(swipeStep("up")).toBeUndefined();
    expect(swipeStep("down")).toBeUndefined();
    expect(swipeStep("")).toBeUndefined();
  });

  it("maps Windows and Linux app-commands to history steps", () => {
    expect(appCommandStep("browser-backward")).toBe("back");
    expect(appCommandStep("browser-forward")).toBe("forward");
    expect(appCommandStep("browser-refresh")).toBeUndefined();
    expect(appCommandStep("")).toBeUndefined();
  });
});
