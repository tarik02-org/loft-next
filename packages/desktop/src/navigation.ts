import { wayTo } from "./address.ts";

/** Where an address is opened: in a window of the app, in the system's browser, or not at all. */
export type Destination = "app" | "browser" | "nowhere";

/** What the system may be asked to open. Anything else could start a program with what a page has written. */
const OUTSIDE: ReadonlySet<string> = new Set(["https:", "http:", "mailto:"]);

/** A folder or a file in an editor, as `plugins/open-in` writes it. The other addresses of editors do more than that. */
const EDITORS = /^(?:(?:vscode|cursor):\/\/(?:file|vscode-remote)|zed:\/\/(?:file|ssh))\//;

/** `origin` is that of the pages of the app. */
export function destinationOf(address: string, origin: string): Destination {
  const url = URL.parse(address);
  if (url === null) {
    return "nowhere";
  }
  // The origin of `blob:` is that of the page that made it, but no other window can read it.
  if (url.origin === origin && url.protocol !== "blob:") {
    return "app";
  }
  return OUTSIDE.has(url.protocol) || EDITORS.test(address) ? "browser" : "nowhere";
}

/** Whether a page to sign in on may be opened. */
export function isSignInPage(address: string): boolean {
  const url = URL.parse(address);
  return url !== null && wayTo(url) !== undefined;
}

/** What the server has besides the app: something of the API, such as a picture, and the documentation. */
const NOT_APP = /^\/(?:api|docs)(?:\/|$)/;
/** Whether it is the app, and nothing else that has a window of its own. */
export const isApp = (address: string): boolean => {
  const url = URL.parse(address);
  return url !== null && !NOT_APP.test(url.pathname);
};

/** Chromium asks for a microphone and a camera by the same name, `media`, so the shell calls the first one this. */
export const MICROPHONE = "microphone";
/** Those that the app uses. It has no use for the camera, the place or notifications. */
const PERMISSIONS: ReadonlySet<string> = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  MICROPHONE,
]);

/**
 * Whether the server's own page asks for one of them, and not a page inside of it. Chromium tells who asks as an origin
 * or as an address, with a slash at the end.
 */
export const isPermitted = (permission: string, asking: string, isWholePage: boolean, origin: string): boolean =>
  PERMISSIONS.has(permission) && isWholePage && URL.parse(asking)?.origin === origin;

/** Which way a window gesture or command steps through a page's history. */
export type HistoryStep = "back" | "forward";

/** A Mac calls a three-finger swipe by where the page comes from. */
export const swipeStep = (direction: string): HistoryStep | undefined =>
  direction === "left" ? "back" : direction === "right" ? "forward" : undefined;

/** Windows and Linux report mouse navigation buttons, browser keys, and system gestures here. */
export const appCommandStep = (command: string): HistoryStep | undefined =>
  command === "browser-backward" ? "back" : command === "browser-forward" ? "forward" : undefined;
