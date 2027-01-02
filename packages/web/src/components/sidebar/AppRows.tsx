import { rowDropped, SHOW_MORE } from "@loft/client/finding/sidebarRows";
import { usePreference } from "@loft/plugin/client/view";
import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { OutlineBar } from "@loft/ui/Outline";
import { SortableList, useFoundAgain, useSorted } from "@loft/ui/dragging";
import { useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useState } from "react";
import type { RefObject } from "react";

import { isPage, isThere, useAppRows } from "#/components/frame/appRows.ts";
import type { AppRow, RowToCome } from "#/components/frame/appRows.ts";
import { useRowMenu } from "#/components/frame/rowMenu.ts";
import { Indicators } from "#/components/frame/PageIndicators.tsx";
import { RowLink } from "#/components/frame/RowLink.tsx";
import { LABEL, NAV_ROW } from "#/components/sidebar/rowLook.ts";
import { useHeld } from "#/components/sidebar/useHeld.ts";

const SMALL_ROW =
  "flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:bg-sidebar-row-active focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

interface Shown {
  readonly id: string;
  /** None for "Show more" itself. */
  readonly row?: AppRow | RowToCome;
}

interface AppRowsProps {
  /** What scrolls, with the rows. */
  readonly within: RefObject<Element | null>;
}

/**
 * What people go to: a few rows that are always there, and the others behind a button that unfolds them in place. Each is
 * dragged to where the person wants it, also over the button.
 */
export function AppRows({ within }: AppRowsProps) {
  const { all, arrangement, arrange, shown, more, hidden, behind } = useAppRows();
  const [isKeptOpen, setIsKeptOpen] = usePreference("sidebar/more", Schema.Boolean, false);
  /** Whether it has unfolded only for what is dragged. */
  const [isHeldOpen, setIsHeldOpen] = useState(false);
  const isOpen = isKeptOpen || isHeldOpen;
  const { said, ofAll, ofRow } = useRowMenu();
  /** The page that one is on, if its row would be out of sight. */
  const here = useRouterState({
    select: ({ location: { pathname, search } }) => {
      const at = search.settings === undefined ? pathname : `/settings/${search.settings}`;
      return behind.find(
        (row) => row.id === at || (isPage(row) && row.hasPagesBelow === true && at.startsWith(`${row.id}/`)),
      )?.id;
    },
  });
  const items: ReadonlyArray<Shown> = [
    ...shown.map((row) => ({ id: row.id, row })),
    ...(more.length > 0 ? [{ id: SHOW_MORE }] : []),
    ...behind.map((row) => ({ id: row.id, row })),
  ];
  return (
    <nav aria-label="Pages">
      <SortableList
        items={items}
        idOf={({ id }) => id}
        isByFinger={false}
        within={within}
        onMove={(id, target) => {
          arrange(rowDropped(all, arrangement, id, target));
        }}
        onEnd={() => {
          setIsHeldOpen(false);
        }}
      >
        {(drawn) => (
          <div className="space-y-0.5">
            {drawn.map(({ id, row }) => {
              if (row === undefined) {
                return (
                  <ShowMore
                    key={id}
                    isOpen={isOpen}
                    more={more}
                    here={here}
                    entries={ofAll}
                    onHeld={() => {
                      setIsHeldOpen(true);
                    }}
                    onToggle={() => {
                      setIsKeptOpen(!isOpen);
                    }}
                  />
                );
              }
              const isHidden = hidden.includes(row);
              const among = [shown, more].find((own) => own.includes(row)) ?? [];
              return (
                <Row
                  // One that is hidden goes at once, and not by way of where it would unfold.
                  key={isHidden ? `hidden ${id}` : id}
                  row={row}
                  isOpen={id === here || shown.includes(row) || (isOpen && !isHidden)}
                  entries={() =>
                    isThere(row)
                      ? ofRow(
                          row,
                          among.filter(isThere).map((one) => one.id),
                        )
                      : []
                  }
                />
              );
            })}
          </div>
        )}
      </SortableList>
      <p role="status" className="sr-only">
        {said}
      </p>
    </nav>
  );
}

interface ShowMoreProps {
  readonly isOpen: boolean;
  readonly here: string | undefined;
  readonly more: ReadonlyArray<AppRow | RowToCome>;
  readonly entries: () => ReadonlyArray<MenuEntry>;
  /** Hears that a row is held over it for a while. */
  readonly onHeld: () => void;
  readonly onToggle: () => void;
}

function ShowMore({ isOpen, more, here, entries, onHeld, onToggle }: ShowMoreProps) {
  const { setItem, style, isOver } = useSorted(SHOW_MORE);
  useHeld(isOver, isOpen ? undefined : onHeld);
  useFoundAgain(
    more.map(({ id }) => id),
    isOpen ? "open" : "folded",
  );
  return (
    <div ref={setItem} style={style}>
      <ContextMenu entries={entries} render={<div />}>
        <button type="button" aria-expanded={isOpen} className={SMALL_ROW} onClick={onToggle}>
          <span className="flex w-4.5 shrink-0 justify-center">
            <FoldChevron isOpen={isOpen} className="size-3.5" />
          </span>
          <span className={LABEL}>{isOpen ? "Show less" : "Show more"}</span>
          {!isOpen && <Indicators rows={more.filter(isThere).filter((one) => one.id !== here)} />}
        </button>
      </ContextMenu>
    </div>
  );
}

interface RowProps {
  readonly row: AppRow | RowToCome;
  /** Whether it is in sight. */
  readonly isOpen: boolean;
  readonly entries: () => ReadonlyArray<MenuEntry>;
}

function Row({ row, isOpen, entries }: RowProps) {
  const { setItem, style, listeners } = useSorted(row.id);
  return (
    <div ref={setItem} style={style} className="empty:hidden">
      <Fold open={isOpen}>
        {isThere(row) ? (
          <ContextMenu entries={entries} render={<div {...listeners} />}>
            <RowLink row={row} className={NAV_ROW}>
              <row.icon className="size-4.5 shrink-0" />
              <span className={LABEL}>{row.title}</span>
              <Indicators rows={[row]} />
            </RowLink>
          </ContextMenu>
        ) : (
          <div data-coming="" className="flex h-8 items-center px-(--sidebar-row-content-inset) text-sm">
            <OutlineBar letters={18} className="breathes" />
          </div>
        )}
      </Fold>
    </div>
  );
}
