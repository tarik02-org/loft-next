import { flushSync } from "react-dom";

/** A field is saved when it is left, and one that disappears with its dialog never is. */
export const leaveField = (): void => {
  flushSync(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
};
