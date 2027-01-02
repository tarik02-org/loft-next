import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { DialogBackdrop } from "@loft/ui/dialog";
import { UnsavedAsked, useDialogPresence } from "@loft/ui/dialogs";
import { UnsavedContext } from "@loft/ui/unsaved";
import type { useUnsavedWithin } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import type { ReactNode, RefObject } from "react";

import { ROOM, WINDOW } from "#/components/settings/frame.ts";
import { leaveField } from "#/components/settings/leaveField.ts";

interface SettingsFrameProps {
  readonly label: string;
  readonly className?: string | undefined;
  readonly popup: RefObject<HTMLDivElement | null>;
  /** What takes the focus first; the frame itself without it. */
  readonly initialFocus?: () => HTMLElement | null;
  /** What is typed in it, which is asked for before it closes. */
  readonly own: ReturnType<typeof useUnsavedWithin>;
  /** Whether Escape had something else to close. */
  readonly onEscape?: () => boolean;
  readonly onClose: () => void;
  /** Within the frame, for who leaves the page under it and not only what is typed here. */
  readonly beside?: ReactNode;
  readonly children: ReactNode;
}

/** The dialog of whatever is set up by rows of settings and has an address. To be shown in a `DialogPresence`. */
export function SettingsFrame({
  label,
  className,
  popup,
  initialFocus,
  own,
  onEscape,
  onClose,
  beside,
  children,
}: SettingsFrameProps) {
  const { open, onClosed } = useDialogPresence();
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(_open, { reason }) => {
        if (reason === "escape-key" && onEscape?.() === true) {
          return;
        }
        leaveField();
        if (own === undefined) {
          onClose();
        } else {
          own.leave({ go: onClose });
        }
      }}
      onOpenChangeComplete={(isShown) => {
        if (!isShown) {
          onClosed();
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport data-slot="dialog-viewport" className={ROOM}>
          <DialogPrimitive.Popup
            ref={popup}
            initialFocus={initialFocus ?? popup}
            aria-label={label}
            data-slot="dialog-popup"
            data-by-address=""
            className={cn(
              WINDOW,
              "turns-with-page text-foreground outline-none transition-[opacity,scale] duration-150 ease-out data-ending-style:scale-[0.985] data-ending-style:opacity-0 data-starting-style:scale-[0.985] data-starting-style:opacity-0",
              className,
            )}
          >
            <UnsavedContext value={own}>
              {children}
              <UnsavedAsked />
            </UnsavedContext>
            {beside}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
