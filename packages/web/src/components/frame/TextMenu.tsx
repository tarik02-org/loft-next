import type { ShellEdit, ShellMenu } from "@loft/domain/Shell";
import { useShortcuts } from "@loft/client/commands/context";
import { offerOf } from "@loft/client/commands/offers";
import { MenuAt } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import {
  BookPlusIcon,
  ClipboardPasteIcon,
  ClipboardTypeIcon,
  CopyIcon,
  QuoteIcon,
  ScissorsIcon,
  SpellCheckIcon,
  TextSelectIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { besideText } from "#/components/frame/besideText.ts";
import { host } from "#/host/here.ts";
import type { TextMenus } from "#/host/Host.ts";

interface Edit {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly key: HotkeyChord;
  /** Where the system has another one for it. */
  readonly keyOnMac?: HotkeyChord;
}
const EDITS: Readonly<Record<ShellEdit, Edit>> = {
  cut: { label: "Cut", icon: ScissorsIcon, key: "Mod+X" },
  copy: { label: "Copy", icon: CopyIcon, key: "Mod+C" },
  paste: { label: "Paste", icon: ClipboardPasteIcon, key: "Mod+V" },
  pastePlain: {
    label: "Paste as plain text",
    icon: ClipboardTypeIcon,
    key: "Mod+Shift+V",
    keyOnMac: "Mod+Alt+Shift+V",
  },
  selectAll: { label: "Select all", icon: TextSelectIcon, key: "Mod+A" },
};
/** Of what is only read. The rest is of fields. */
const READ: ReadonlyArray<ShellEdit> = ["copy"];
const WRITTEN: ReadonlyArray<ShellEdit> = ["cut", "copy", "paste", "pastePlain", "selectAll"];

interface Shown {
  readonly entries: ReadonlyArray<MenuEntry>;
  readonly at: { readonly x: number; readonly y: number };
}
/** Where the page was asked for a menu last. The shell tells of it only after that. */
interface Asked {
  readonly at: Shown["at"];
  readonly isForSystem: boolean;
}

function Drawn({ menus }: { readonly menus: TextMenus }) {
  const { platform, partsOf } = useShortcuts();
  const [shown, setShown] = useState<Shown>();
  const [isOpen, setIsOpen] = useState(false);
  const asked = useRef<Asked>(undefined);

  const entriesFor = ({ isField, can, misspelled, suggestions }: ShellMenu): ReadonlyArray<MenuEntry> => {
    const field = isField && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const choose = (chosen: Parameters<TextMenus["choose"]>[0]) => () => {
      // The menu has had the focus, and what is done is done where that is.
      field?.focus({ preventScroll: true });
      menus.choose(chosen);
    };
    const edit = (what: ShellEdit): MenuEntry => {
      const { label, icon, key, keyOnMac = key } = EDITS[what];
      const isMac = platform === "mac";
      return {
        label,
        icon,
        keys: partsOf(isMac ? keyOnMac : key).join(isMac ? "" : "+"),
        disabled: !can.includes(what),
        onSelect: choose({ _tag: "Edit", edit: what }),
      };
    };
    const cite = isField ? undefined : offerOf("message.cite", false);
    return [
      ...suggestions.map((word) => ({
        label: word,
        icon: SpellCheckIcon,
        onSelect: choose({ _tag: "Respell", word }),
      })),
      misspelled !== "" && { label: "Add to dictionary", icon: BookPlusIcon, onSelect: choose({ _tag: "Learn" }) },
      "separator",
      ...(isField ? WRITTEN : READ).map(edit),
      cite !== undefined && {
        label: "Cite",
        icon: QuoteIcon,
        onSelect: () => {
          cite.run();
        },
      },
      "separator",
      ...besideText(field),
    ];
  };
  const heed = useEffectEvent((menu: ShellMenu) => {
    const { current: last } = asked;
    if (last === undefined || last.isForSystem) {
      menus.choose({ _tag: "System" });
      return;
    }
    setShown({ at: last.at, entries: entriesFor(menu) });
    setIsOpen(true);
  });
  useEffect(() => {
    const onContextMenu = ({ clientX: x, clientY: y, shiftKey }: MouseEvent) => {
      asked.current = { at: { x, y }, isForSystem: shiftKey };
    };
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    const unheed = menus.heed((menu) => {
      heed(menu);
    });
    return () => {
      window.removeEventListener("contextmenu", onContextMenu, { capture: true });
      unheed();
    };
  }, [menus]);
  return shown !== undefined && <MenuAt {...shown} open={isOpen} onOpenChange={setIsOpen} />;
}

/** The menu of the right button for fields, and for what is selected where nothing else has one. It is once on the page. */
export const TextMenu = () => host.textMenus !== undefined && <Drawn menus={host.textMenus} />;
