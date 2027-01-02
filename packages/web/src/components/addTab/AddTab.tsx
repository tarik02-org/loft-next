import { Button } from "@loft/ui/button";
import { Menu, MenuFilter, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useCommands } from "@loft/client/commands/offers";
import { FILES, SETTLED } from "#/components/addTab/kinds.ts";
import { MENU_REM, WIDTH } from "#/components/addTab/looks.ts";
import { Openable } from "#/components/addTab/Openable.tsx";
import type { Opening } from "#/components/addTab/useSources.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { useBranch } from "@loft/client/queries/together";
import { useNow } from "@loft/ui/useNow";

/** Whether a menu that opens at `trigger` has room for another one beside it, and a pointer that can rest there. */
function hasRoomBeside(trigger: Element | null): boolean {
  if (trigger === null || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    return false;
  }
  const width = MENU_REM * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const left = Math.min(trigger.getBoundingClientRect().left, window.innerWidth - width);
  return Math.max(left, window.innerWidth - left - width) >= width;
}

/** "+" after a group's tabs: all that can be opened, by kinds, and a search in all of them. */
export function AddTab(props: Opening) {
  const { dock, group } = props;
  const [shown, setShown] = useState(false);
  /** The page it opens with, for who wants one kind of things only. */
  const [page, setPage] = useState<string>();
  const [query, setQuery] = useState("");
  const [isRoomy, setIsRoomy] = useState(false);
  const wasChosen = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const show = (isShown: boolean, first?: string) => {
    wasChosen.current = false;
    if (isShown) {
      setPage(first);
      setIsRoomy(hasRoomBeside(trigger.current));
    }
    setShown(isShown);
  };
  const settled = useBranch(props.project.id, useNow())?.settled ?? [];
  useCommands(
    {
      "tab.new": () => {
        show(true);
      },
      "files.open": () => {
        show(true, FILES);
      },
      "thread.openClosed":
        settled.length === 0
          ? undefined
          : () => {
              show(true, settled.length === 1 ? undefined : SETTLED);
            },
    },
    {
      when: () =>
        dock.api.activeGroup === group || (dock.api.activeGroup === undefined && dock.api.groups[0] === group),
    },
  );
  return (
    <div className="flex h-full items-center px-1">
      <MenuFilter filter={null} autoHighlight="always" value={query} onValueChange={setQuery}>
        <Menu
          open={shown}
          onOpenChange={(isShown) => {
            show(isShown);
          }}
        >
          <MenuTrigger
            ref={(element) => {
              trigger.current = element;
              const unmark = SPOTS.newTab.ref(element);
              return () => {
                trigger.current = null;
                unmark?.();
              };
            }}
            render={<Button size="icon-sm" variant="ghost-muted" aria-label="New tab" />}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup
            align="start"
            className={WIDTH}
            // What was opened takes the focus itself.
            finalFocus={() => !wasChosen.current}
          >
            <Openable
              {...props}
              page={page}
              query={query}
              isRoomy={isRoomy}
              onPage={(id) => {
                setPage(id);
                setQuery("");
              }}
              onDone={() => {
                wasChosen.current = true;
                setShown(false);
              }}
            />
          </MenuPopup>
        </Menu>
      </MenuFilter>
    </div>
  );
}
