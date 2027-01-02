import { hasValues } from "@loft/client/message/messageSecrets";
import { uploadsHere } from "@loft/client/message/uploads";
import { dictationsHere } from "@loft/client/speech/dictationsHere";
import { unsavedHere } from "@loft/client/unsaved/unsaved";

import { hasTouchedWithin } from "@loft/client/waking/acting";

// Whether a page may be loaded again without anybody asking for it. Drafts, open tabs and the place in a thread are the
// same afterwards. All else that somebody has begun would be gone.

/** So long nobody has touched a page that is in sight, before it is loaded again. */
const LITTLE_WHILE_MS = 60_000;
/** The same where they wait for it, as they have started the update here. They may write meanwhile. */
const MOMENT_MS = 3000;
/** So long an update may take: the server waits for agents. */
const LONGEST_MS = 30 * 60_000;

let startedAt: number | undefined;
/** An update of Loft was started in this page. */
export const noteStarted = (): void => {
  startedAt = Date.now();
};
const isStartedHere = () => startedAt !== undefined && Date.now() - startedAt < LONGEST_MS;

/** Those that the address brings back, as it does the settings, say so by `data-by-address`. */
const OPEN = ":is([role=dialog], [role=alertdialog], [role=menu]):not([data-by-address])";
const isAnyOpen = () =>
  // A toast has such a role too, and nobody has begun anything in it.
  [...document.querySelectorAll(OPEN)].some((one) => one.checkVisibility() && one.closest("[role=region]") === null);

/** Fields that no form and no draft tells of, such as a search, or the password of a vault. */
const isTyped = () => {
  const field = document.activeElement;
  return (
    ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== "") ||
    [...document.querySelectorAll<HTMLInputElement>("input[type=password]")].some(({ value }) => value !== "")
  );
};

export const mayReload = (): boolean =>
  !uploadsHere.isBusy() &&
  !dictationsHere.isBusy() &&
  !unsavedHere.isAny() &&
  !hasValues() &&
  !isAnyOpen() &&
  !isTyped() &&
  (document.visibilityState === "hidden" || !hasTouchedWithin(isStartedHere() ? MOMENT_MS : LITTLE_WHILE_MS));
