import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";
import { createStore, useStore } from "zustand";

export const SetupStop = Schema.Literals(["models", "environments", "coding", "chats", "security", "composer"]);
export type SetupStop = typeof SetupStop.Type;

/** How far somebody has come, on any device: through setting up, and then to look around. */
const Progress = Schema.Literals(["new", "plugins", ...SetupStop.literals, "look", "done"]);
export type Progress = typeof Progress.Type;

export const useProgress = () => usePreference<Progress>("onboarding/tour", Progress, "new");

interface Begun {
  readonly from: Progress | undefined;
  /** Whether the person is there already, and is not to be led there once more. */
  readonly isThere: boolean;
}
/** Where it was begun from in this window. Another one only offers to resume it. */
const begun = createStore<Begun>(() => ({ from: undefined, isThere: false }));
export const useBegun = () => useStore(begun, ({ from }) => from);

/** Kept with the window: whoever signs in to a service leaves Loft for that, and it is loaded again after. */
const GOING = "loft/tour";
export const wasGoing = (): boolean => window.sessionStorage.getItem(GOING) !== null;
export const isThereNow = (): boolean => begun.getState().isThere;
export const begin = (from: Progress | undefined, isThere = false): void => {
  begun.setState({ from, isThere });
  if (from === undefined) {
    window.sessionStorage.removeItem(GOING);
  } else {
    window.sessionStorage.setItem(GOING, from);
  }
};
