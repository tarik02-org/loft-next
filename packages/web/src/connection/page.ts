import * as Effect from "effect/Effect";
import { passkeys } from "#/connection/passkeys.ts";
import { removeWorker } from "#/connection/worker.ts";
import type { Place } from "@loft/client/connection/place";

import { onLeaving } from "#/connection/leaving.ts";
import { keptHere } from "#/connection/keptHere.ts";
import { forgetSent, resumable, sendFile } from "#/connection/sending.ts";
import { lookForNewer } from "#/connection/upgrade.ts";
import { voice } from "#/connection/voice.ts";
import { host } from "#/host/here.ts";

/** This page, for all that needs none. */
export const makePage = (): Place => ({
  address: window.location.origin,
  followNetwork: (tell) => {
    const look = () => {
      tell(navigator.onLine);
    };
    look();
    window.addEventListener("online", look);
    window.addEventListener("offline", look);
    return () => {
      window.removeEventListener("online", look);
      window.removeEventListener("offline", look);
    };
  },
  followSight: (tell) => {
    const look = () => {
      tell(document.visibilityState === "visible");
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
    };
  },
  onLeaving,
  onUnread: lookForNewer,
  signInAt: host.signInAt,
  signsInBeside: host.signsInBeside,
  sendFile,
  resumable,
  passkeys,
  voice,
  onSignedOut: Effect.andThen(
    Effect.sync(() => {
      forgetSent();
    }),
    removeWorker,
  ),
  onceDrawn: (then) => {
    // Nothing is drawn in a page that nobody sees.
    if (!document.hidden) {
      requestAnimationFrame(then);
    }
  },
  onNextFrame: (then) => {
    const frame = requestAnimationFrame(then);
    return () => {
      cancelAnimationFrame(frame);
    };
  },
  device: {
    keys: () => Object.keys(localStorage),
    get: (key) => localStorage.getItem(key),
    set: (key, value) => {
      localStorage.setItem(key, value);
    },
    remove: (key) => {
      localStorage.removeItem(key);
    },
  },
  kept: keptHere,
  previewOf: (file) => {
    if (!(file instanceof File && file.type.startsWith("image/"))) {
      return undefined;
    }
    const address = URL.createObjectURL(file);
    return {
      address,
      forget: () => {
        URL.revokeObjectURL(address);
      },
    };
  },
});
