import { isTypedOnScreen } from "@loft/ui/screenKeyboard";
import { useEffect, useEffectEvent } from "react";

import { isDialogOpen, isInSpotlight, placeOf } from "#/commands/place.ts";
import { useConversation } from "#/dock/panel.ts";

interface CardKeys {
  /** Whether they count in the message field too, while that is empty. */
  readonly isInMessage: boolean;
  /** Chooses what has the number, from 1 on; answers whether something has it. */
  readonly onNumber: (n: number) => boolean;
  /** Sends what was chosen; answers whether there was something to send. */
  readonly onEnter: () => boolean;
}

/**
 * Numbers and Enter for the card that a person is asked with, while nothing is written. They are no commands, as they
 * mean something only beside what they are written on.
 */
export function useCardKeys(isAsked: boolean, { isInMessage, onNumber, onEnter }: CardKeys): void {
  const { isInSight } = useConversation();
  const hear = useEffectEvent((event: KeyboardEvent) => {
    const isPlain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.isComposing;
    if (!isPlain || event.repeat || event.defaultPrevented || !isInSight() || isDialogOpen()) {
      return;
    }
    const path = event.composedPath();
    if (isInSpotlight(path)) {
      return;
    }
    const place = placeOf(path);
    const isWriting = isInMessage && place === "message";
    // A button that has the focus is pressed with Enter. A click beside all of them gives it to the tab around, which is
    // not among what Tab goes through.
    const isOnNothing = place === "page" && event.target instanceof HTMLElement && event.target.tabIndex < 0;
    const isEnter = event.key === "Enter" && ((isWriting && !isTypedOnScreen()) || isOnNothing);
    const isNumber = /^[1-9]$/.test(event.key) && (isWriting || place === "page");
    if ((isEnter && onEnter()) || (isNumber && onNumber(Number(event.key)))) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  useEffect(() => {
    if (!isAsked) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      hear(event);
    };
    // Before the message field, which would write the number.
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isAsked]);
}
