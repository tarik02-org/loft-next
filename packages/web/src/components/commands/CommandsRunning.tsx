import { CommandsContext } from "@loft/plugin/host/clientContexts";
import { Commands } from "@loft/plugin/web/Commands";
import { DialogPresence } from "@loft/ui/dialogs";
import { detectPlatform } from "@tanstack/react-hotkeys";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";

import { ShortcutsContext } from "@loft/client/commands/context";
import { useKnownShortcuts } from "@loft/client/commands/known";
import { runByKey } from "#/commands/byKey.ts";
import { noteLeftAlone } from "#/commands/leftAlone.ts";
import { commandsFor } from "#/commands/pressed.ts";
import { OFFERS, offerOf, useCommands } from "@loft/client/commands/offers";
import { isDialogOpen, placeOf } from "#/commands/place.ts";
import { KeysDialog } from "#/components/commands/KeysDialog.tsx";
import { host } from "#/host/here.ts";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

const PLATFORM = detectPlatform();
const KEPT = host.keptKeys(PLATFORM);
/** Hears the keys of the whole app, and shows them. */
export function CommandsRunning({ children }: { readonly children: ReactNode }) {
  const { contributed } = usePlugins();
  const ofPlugins = addedTo(contributed, Commands).map(({ thing }) => thing.command);
  const shortcuts = useKnownShortcuts({ platform: PLATFORM, kept: KEPT, ofPlugins });
  const { bindings } = shortcuts;
  const press = useEffectEvent((event: KeyboardEvent) => {
    const isCovered = isDialogOpen();
    for (const command of commandsFor(event, placeOf(event.composedPath()), bindings, PLATFORM)) {
      const offer = offerOf(command.id, isCovered);
      if (offer !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        // A key that is held must not answer the next request too.
        if (!event.repeat || command.repeats === true) {
          runByKey(() => offer.run());
        }
        return;
      }
      if (isCovered && offerOf(command.id, false) !== undefined) {
        // It is ours, though not now: the browser would print the page, or go to its address bar.
        event.preventDefault();
      }
    }
    noteLeftAlone();
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => {
      press(event);
    };
    // Before the message field, which would make text bold with some of them.
    document.addEventListener("keydown", hear, true);
    return () => {
      document.removeEventListener("keydown", hear, true);
    };
  }, []);
  return (
    <CommandsContext value={OFFERS}>
      <ShortcutsContext value={shortcuts}>
        {children}
        <KeysShown />
      </ShortcutsContext>
    </CommandsContext>
  );
}

function KeysShown() {
  const [isShowingKeys, setIsShowingKeys] = useState(false);
  useCommands(
    {
      "keys.show": () => {
        setIsShowingKeys(!isShowingKeys);
      },
    },
    { isInDialog: isShowingKeys },
  );
  return (
    <DialogPresence>
      {isShowingKeys ? (
        <KeysDialog
          onClose={() => {
            setIsShowingKeys(false);
          }}
        />
      ) : undefined}
    </DialogPresence>
  );
}
