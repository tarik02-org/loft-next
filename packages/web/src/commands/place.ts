import type { Place } from "@loft/client/commands/keys";

const MARKED: ReadonlySet<string> = new Set<Place>(["message", "file", "code", "terminal", "own"]);
const isMarked = (keys: string | undefined): keys is Place => keys !== undefined && MARKED.has(keys);

const FIELDS =
  'textarea, select, [role="textbox"], [role="searchbox"], input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])';

/** What a key press goes to, by the elements it goes through. Those that treat keys in their own way say so in `data-keys`. */
export function placeOf(path: ReadonlyArray<EventTarget>): Place {
  const elements = path.filter((target) => target instanceof HTMLElement);
  const [focused] = elements;
  const isField = focused !== undefined && (focused.isContentEditable || focused.matches(FIELDS));
  for (const { dataset } of elements) {
    const keys = dataset["keys"];
    if (isMarked(keys)) {
      // Beside its text, a file has fields too.
      return keys === "file" && isField ? "field" : keys;
    }
  }
  return isField ? "field" : "page";
}

/** Whether a key is pressed in the words of a tour. The app's commands count there, and what answers a card does not. */
export const isInSpotlight = (path: ReadonlyArray<EventTarget>): boolean =>
  path.some((target) => target instanceof HTMLElement && target.dataset["slot"] === "spotlight");

/**
 * Dialogs, menus and lists that are open over the page. Base UI marks its own. Glance and a spotlight are only to look at
 * beside it. One of a project that is not shown is still there, and nobody sees it.
 */
const OPEN = ["dialog", "alertdialog", "menu", "listbox"]
  .map((role) => `[role="${role}"][data-open]:not([data-slot="glance"], [data-slot="spotlight"])`)
  .join(", ");
export const isDialogOpen = (): boolean => [...document.querySelectorAll(OPEN)].some((one) => one.checkVisibility());
