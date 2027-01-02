import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { CheckIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { ComponentProps, ComponentType, ReactElement, ReactNode } from "react";

import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "#/base/menu.tsx";

type MenuIcon = ComponentType<{ readonly className?: string }>;

export interface MenuAction {
  readonly label: string;
  readonly icon?: MenuIcon;
  /** At its end, such as the time it means. */
  readonly detail?: string;
  /** The keys that do the same. */
  readonly keys?: string | undefined;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  /** For one that is on or off. */
  readonly isChecked?: boolean;
  /** Hears of what was pressed, for what opens beside that. */
  readonly onSelect: (pressed?: { readonly currentTarget: Element }) => void;
}
interface Submenu {
  readonly label: string;
  readonly icon?: MenuIcon;
  readonly items: ReadonlyArray<MenuAction>;
}
/** What is `false` is not there: so an item can be written with its condition. */
export type MenuEntry = MenuAction | Submenu | "separator" | false;

/** Without separators that would part nothing. */
export const tidied = (entries: ReadonlyArray<MenuEntry>): ReadonlyArray<MenuAction | Submenu | "separator"> =>
  entries
    .filter((entry) => entry !== false)
    // Of several the last one stays, unless nothing comes after it.
    .filter((entry, index, all) => entry !== "separator" || (all[index + 1] ?? "separator") !== "separator")
    .filter((entry, index) => entry !== "separator" || index > 0);

function Action({ action }: { readonly action: MenuAction }) {
  const { label, icon: Icon, detail, keys, destructive = false, disabled = false, isChecked, onSelect } = action;
  return (
    <MenuItem
      variant={destructive ? "destructive" : "default"}
      disabled={disabled}
      {...(isChecked === undefined ? {} : { role: "menuitemcheckbox", "aria-checked": isChecked })}
      onClick={onSelect}
    >
      {Icon !== undefined && <Icon />}
      <MenuItemLabel>{label}</MenuItemLabel>
      {detail !== undefined && <MenuItemDetail>{detail}</MenuItemDetail>}
      {keys !== undefined && <MenuShortcut className="ps-4">{keys}</MenuShortcut>}
      {isChecked === true && (
        <MenuItemDetail>
          <CheckIcon aria-hidden className="size-4.5 sm:size-4" />
        </MenuItemDetail>
      )}
    </MenuItem>
  );
}

/** Two things may have one name, such as two tabs: the second one of it says so. */
const keyOf = (all: ReadonlyArray<MenuAction | Submenu | "separator">, index: number, label: string): string => {
  const before = all.slice(0, index).filter((one) => one !== "separator" && one.label === label).length;
  return `${label} ${before}`;
};

const Entries = ({ entries }: { readonly entries: ReadonlyArray<MenuEntry> }) =>
  tidied(entries).map((entry, index, all) => {
    if (entry === "separator") {
      return <MenuSeparator key={`separator ${all.length - index}`} />;
    }
    if (!("items" in entry)) {
      return <Action key={keyOf(all, index, entry.label)} action={entry} />;
    }
    const { label, icon: Icon, items } = entry;
    return (
      <MenuSub key={keyOf(all, index, label)}>
        <MenuSubTrigger>
          {Icon !== undefined && <Icon />}
          <MenuItemLabel>{label}</MenuItemLabel>
        </MenuSubTrigger>
        <MenuSubPopup>
          {items.map((item, at) => (
            <Action key={keyOf(items, at, item.label)} action={item} />
          ))}
        </MenuSubPopup>
      </MenuSub>
    );
  });

interface ContextMenuProps {
  /** Asked when the menu opens, so it can tell of what is selected then. */
  readonly entries: () => ReadonlyArray<MenuEntry>;
  /** What a finger does that stays on it, in place of bringing the menu. */
  readonly onHold?: () => void;
  /** The element that has the menu. */
  readonly render: ReactElement<ComponentProps<"div">>;
  readonly children?: ReactNode;
}

/**
 * Whether it can be selected what is there, as `selecting.css` says: then it is there to be read, and else to be pressed.
 * The nearest element that says something counts. Safari has two names for it, and knows only by its own what an element
 * has from those around it.
 */
function isToRead(event: Event): boolean {
  // Not by `parentElement`: the names in a tree of files are within a shadow.
  for (const at of event.composedPath()) {
    if (at instanceof Element) {
      const style = getComputedStyle(at);
      const said = new Set([style.getPropertyValue("-webkit-user-select"), style.getPropertyValue("user-select")]);
      if (said.has("none")) {
        return false;
      }
      if (said.has("text") || said.has("all")) {
        return true;
      }
    }
  }
  return true;
}

/** Whether the system's menu is to come and not ours: with Shift, or by a finger that selects something to read. */
export const isForSystem = (event: MouseEvent): boolean =>
  event.shiftKey || (event instanceof PointerEvent && event.pointerType === "touch" && isToRead(event));

const isByFinger = (event: Event): boolean =>
  event.type.startsWith("touch") || (event instanceof PointerEvent && event.pointerType === "touch");

/**
 * Our menu in place of the browser's, which Shift still brings. A finger that stays brings it on what is pressed, such as
 * a row. On what is read it selects, as anywhere on a phone, so what the menu has must be somewhere else too.
 */
export function ContextMenu({ entries, onHold, render, children }: ContextMenuProps) {
  const [shown, setShown] = useState<ReadonlyArray<MenuEntry>>([]);
  const isHeld = useRef(false);
  return (
    <ContextMenuPrimitive.Root
      onOpenChange={(open, details) => {
        if (open && onHold !== undefined && isByFinger(details.event)) {
          details.cancel();
          isHeld.current = true;
          onHold();
          return;
        }
        // What closes keeps its items until it is out of sight.
        if (open) {
          setShown(entries());
        }
      }}
    >
      <ContextMenuPrimitive.Trigger
        render={render}
        // The library takes the system's bubble from all that is within, also from what is read.
        className="[-webkit-touch-callout:var(--touch-callout)]!"
        onTouchStart={(event) => {
          isHeld.current = false;
          if (isToRead(event.nativeEvent)) {
            event.preventBaseUIHandler();
          }
        }}
        onTouchEnd={(event) => {
          // The finger that is lifted would press what it was held on.
          if (isHeld.current) {
            event.preventDefault();
          }
        }}
        onContextMenu={(event) => {
          if (isForSystem(event.nativeEvent)) {
            event.preventBaseUIHandler();
            // The library also listens on the document, and holds back there whatever comes from within.
            event.stopPropagation();
          }
        }}
      >
        {children}
      </ContextMenuPrimitive.Trigger>
      <MenuPopup align="start" sideOffset={2}>
        <Entries entries={shown} />
      </MenuPopup>
    </ContextMenuPrimitive.Root>
  );
}

/** The same at a point of the page, for who listens to the right button in another way. */
export function MenuAt({
  entries,
  at: { x, y },
  open,
  onOpenChange,
}: {
  readonly entries: ReadonlyArray<MenuEntry>;
  readonly at: { readonly x: number; readonly y: number };
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const anchor = useMemo(() => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }), [x, y]);
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuPopup align="start" sideOffset={2} anchor={anchor}>
        <Entries entries={entries} />
      </MenuPopup>
    </Menu>
  );
}

/** Given together where something else opens it too. */
export type Opening =
  | { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }
  | { readonly open?: never; readonly onOpenChange?: never };

/** The same items under a button, for who does not look for them behind the right one. */
export const MenuButton = ({
  entries,
  heading,
  align = "end",
  side = "bottom",
  isStepped = false,
  render,
  children,
  ...opening
}: Opening & {
  readonly entries: ReadonlyArray<MenuEntry>;
  /** What is said above them. */
  readonly heading?: ReactNode;
  readonly align?: "start" | "end";
  readonly side?: "top" | "bottom";
  /** Whether the arrows go on from it to what is beside it, as with `stepAlong`, and do not open it. */
  readonly isStepped?: boolean;
  readonly render: ReactElement;
  readonly children: ReactNode;
}) => (
  <Menu {...opening}>
    <MenuTrigger
      render={render}
      onKeyDown={(event) => {
        if (isStepped && event.key.startsWith("Arrow")) {
          event.preventBaseUIHandler();
        }
      }}
    >
      {children}
    </MenuTrigger>
    <MenuPopup align={align} side={side}>
      {heading !== undefined && (
        // As wide as the entries make the menu, and it is not asked how wide it would be: a sentence is as long as its line.
        <div className="mb-1 grid gap-1 border-b px-2 pt-1 pb-2 text-xs wrap-anywhere text-muted-foreground contain-inline-size select-text">
          {heading}
        </div>
      )}
      <Entries entries={entries} />
    </MenuPopup>
  </Menu>
);

/** What is selected within an element now. */
export function selectionIn(element: Element | null): string {
  const selection = window.getSelection();
  return element !== null && selection !== null && selection.rangeCount > 0 && selection.containsNode(element, true)
    ? selection.toString()
    : "";
}
