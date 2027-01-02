import { ContextMenu } from "@loft/ui/ContextMenu";
import type { TabLabel } from "@loft/plugin/web/Tab";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { XIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent, ReactNode } from "react";

import { StateDot } from "@loft/ui/StateDot";
import { isDockTab } from "#/dock/opening.ts";
import type { OfDock } from "#/components/dock/DockContext.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { useTabMark } from "#/dock/useArrangement.ts";
import { focusPanel } from "#/dock/panel.ts";
import { keepLink } from "#/dock/tabLinks.ts";

const TAB_MENU = "data-tab-menu";

/** Opens the menu of a tab, which is within the element that has the focus; `false` for what is no tab. */
export function openTabMenu(tab: EventTarget | null): boolean {
  if (!isDockTab(tab)) {
    return false;
  }
  const { left, bottom } = tab.getBoundingClientRect();
  tab
    .querySelector(`[${TAB_MENU}]`)
    ?.dispatchEvent(
      new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: left, clientY: bottom }),
    );
  return true;
}

const stripOf = (tab: Element | null): Element | undefined => tab?.closest(".dv-tabs-container") ?? undefined;
/**
 * Dockview scrolls to a tab as it is chosen. The one in front goes out of sight again as others get their titles, or the
 * strip another width.
 */
const showFront = (tab: Element | null) => {
  stripOf(tab)?.querySelector(".dv-active-tab")?.scrollIntoView({ block: "nearest", inline: "nearest" });
};

const preventMiddle = (event: MouseEvent<HTMLElement>) => {
  if (event.button === 1) {
    event.preventDefault();
  }
};

/**
 * How narrow a tab gets before the strip scrolls: some letters of a long name, and all of a short one, as dockview's own
 * element around it has only one width for all.
 */
const leastWidth = (title: string) =>
  `calc(var(--spacing) * var(--tab-room) + min(4.5rem, ${Math.ceil(title.length * 0.7)}ch))`;

export interface TabFrameProps extends Pick<IDockviewPanelHeaderProps, "api">, OfDock {
  readonly title: string;
  /** What a phone has over it instead. */
  readonly head?: TabLabel["head"] | undefined;
  /** What else is to know of it, such as where it is from; without it, its title where that is cut. */
  readonly says?: string;
  readonly icon: ReactNode;
  /** What goes on in it, if that is something to know of. */
  readonly dot?: ReactNode;
  readonly entries: () => ReadonlyArray<MenuEntry>;
  /** Those of them that a plugin has for it: on a phone, which has no menu of a tab, they are over it. */
  readonly own?: TabLabel["entries"];
  /** The address outside of Loft of what it shows. */
  readonly link?: string | undefined;
  readonly onClose: () => void;
}

const stopPropagation = (event: PointerEvent<HTMLElement>) => {
  event.stopPropagation();
};

/** What a tab looks like where it stands in no strip. */
export const TabLook = createContext<((tab: TabFrameProps) => ReactNode) | undefined>(undefined);

export function TabFrame(props: TabFrameProps) {
  const look = useContext(TabLook);
  return look === undefined ? <InStrip {...props} /> : look(props);
}

function InStrip({ api, dock, title, says, icon, dot, entries, link, onClose }: TabFrameProps) {
  const mark = useTabMark(dock, api.id);
  const frame = useRef<HTMLDivElement>(null);
  const isMaximized = () => {
    const panel = dock.api.getPanel(api.id);
    return panel !== undefined && api.isVisible && dock.maximizedIn(panel.group) === true;
  };
  /** How it was before each of the last two presses: the first of them may maximize it by itself, or bring all back. */
  const pressed = useRef<ReadonlyArray<boolean>>([]);
  useEffect(() => {
    // Dockview names the tab by it for screen readers.
    if (api.title !== title) {
      api.setTitle(title);
    }
    frame.current?.closest<HTMLElement>(".dv-tab")?.style.setProperty("min-width", leastWidth(title));
    showFront(frame.current);
  }, [api, title]);
  useEffect(() => (link === undefined ? undefined : keepLink(api, link)), [api, link]);
  useEffect(() => {
    const strip = stripOf(frame.current);
    const observer = new ResizeObserver(() => {
      showFront(frame.current);
    });
    if (strip !== undefined) {
      observer.observe(strip);
    }
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <ContextMenu
      entries={entries}
      render={
        <div
          ref={(element) => {
            frame.current = element;
            const unmark = api.component === "files" ? SPOTS.filesTab.ref(element) : undefined;
            return () => {
              frame.current = null;
              unmark?.();
            };
          }}
          // The tab itself is dockview's element around it, which handles the keyboard.
          role="presentation"
          {...{ [TAB_MENU]: "" }}
          className="group/tab relative flex h-full max-w-68 min-w-0 items-center gap-2 ps-3 pe-1.5 closes-left:ps-1.5 closes-left:pe-3 closes-on-icon:ps-3"
          onClick={() => {
            focusPanel(api);
          }}
          // Before dockview hears of it, and goes to the tab.
          onPointerDownCapture={() => {
            pressed.current = [...pressed.current.slice(-1), isMaximized()];
          }}
          onDoubleClick={() => {
            dock.keep(api.id);
            const panel = dock.api.getPanel(api.id);
            const [wasMaximized = isMaximized()] = pressed.current;
            if (panel !== undefined && dock.maximizedIn(panel.group) !== undefined && isMaximized() === wasMaximized) {
              dock.maximize(panel);
            }
          }}
          // Pressed, the middle button begins to scroll on Windows, and no click follows; released, it pastes on Linux.
          onMouseDown={preventMiddle}
          onMouseUp={preventMiddle}
          onAuxClick={(event) => {
            if (event.button === 1) {
              event.preventDefault();
              onClose();
            }
          }}
        />
      }
    >
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center [&_img]:size-4 [&_svg]:size-4",
          // Wherever the button is seen in its place, and nowhere else.
          "closes-on-icon:group-hover/tab:opacity-0 closes-on-icon:group-has-[button:focus-visible]/tab:opacity-0 closes-on-icon:[@media(hover:none)]:in-[.dv-active-tab]:opacity-0",
        )}
      >
        {icon}
      </span>
      {dot}
      {mark === "marked" && <StateDot state="unread" />}
      <Tip whenCut={says === undefined} says={says ?? title} side="bottom">
        <span className={cn("min-w-0 truncate", mark === "preview" && "pe-0.5 italic")}>{title}</span>
      </Tip>
      <button
        type="button"
        aria-label={`Close ${title}`}
        // It keeps its room where it is not seen, so nothing moves under the pointer. A finger would press it unseen.
        className={cn(
          "ms-auto grid size-6 shrink-0 cursor-pointer place-items-center rounded-sm opacity-0 outline-none group-hover/tab:opacity-100 hover:bg-foreground/10 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:not-in-[.dv-active-tab]:pointer-events-none",
          "closes-left:order-first closes-left:ms-0 closes-left:-me-1",
          "closes-on-icon:absolute closes-on-icon:inset-y-0 closes-on-icon:start-2 closes-on-icon:my-auto",
          // In the place of the icon it is there at rest only for a finger.
          "in-[:root:not([data-closes-on-icon])_.dv-active-tab]:opacity-100 [@media(hover:none)]:in-[.dv-active-tab]:opacity-100",
        )}
        // Pressing it is not the start of a drag.
        onPointerDown={stopPropagation}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        // Who closes one tab after another presses twice in the same place.
        onDoubleClick={(event) => {
          event.stopPropagation();
        }}
      >
        <XIcon aria-hidden className="size-3.5" />
      </button>
    </ContextMenu>
  );
}
