import type { HeldBy } from "@loft/ui/DictationBar";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PointerEvent } from "react";

/** From when on a press is no tap any more. */
const HOLD_MS = 350;
/** A click comes only after the button was let go, on some phones not at once. It is no press of its own. */
const CLICK_MS = 100;

interface HoldingOptions {
  /** Whether a press on the button begins it, and does not lead somewhere else. */
  readonly canBegin: boolean;
  readonly onBegin: () => void;
  /** What a press does that nobody holds, such as one by a screen reader. */
  readonly onPress: () => void;
  /** Not called after a tap. */
  readonly onRelease: () => void;
}

/** A button, and keys, that do something for as long as they are held. */
export function useHolding({ canBegin, onBegin, onPress, onRelease }: HoldingOptions) {
  const [by, setBy] = useState<HeldBy>();
  /** Since when it is held; nothing once it was let go. */
  const since = useRef<number>(undefined);
  const isClickToCome = useRef(false);
  const hold = (next: HeldBy) => {
    since.current = Date.now();
    setBy(next);
  };
  /** However that is told, and however often. */
  const letGo = () => {
    const isHeld = since.current !== undefined && Date.now() - since.current >= HOLD_MS;
    since.current = undefined;
    if (isHeld) {
      onRelease();
    }
  };
  const letGoOfKeys = useEffectEvent(() => {
    letGo();
    setBy(undefined);
  });
  useEffect(() => {
    if (by !== "key") {
      return undefined;
    }
    // Any of them: a Mac tells of no other key that is let go while ⌘ is down. Of none is told in another window.
    const onEnd = () => letGoOfKeys();
    window.addEventListener("keyup", onEnd, true);
    window.addEventListener("blur", onEnd);
    return () => {
      window.removeEventListener("keyup", onEnd, true);
      window.removeEventListener("blur", onEnd);
    };
  }, [by]);
  const onPointerEnd = () => {
    letGo();
    window.setTimeout(() => {
      isClickToCome.current = false;
      setBy(undefined);
    }, CLICK_MS);
  };
  return {
    by,
    /** Called as the keys go down. */
    byKey: () => {
      hold("key");
    },
    button: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button === 0 && canBegin) {
          event.currentTarget.setPointerCapture(event.pointerId);
          isClickToCome.current = true;
          hold("pointer");
          onBegin();
        }
      },
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      onContextMenu: (event: { readonly preventDefault: () => void }) => {
        if (by === "pointer") {
          event.preventDefault();
        }
      },
      onClick: () => {
        if (!isClickToCome.current) {
          onPress();
        }
      },
    },
  };
}
