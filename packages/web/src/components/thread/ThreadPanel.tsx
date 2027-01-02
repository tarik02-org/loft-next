import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { cn } from "@loft/ui/utils";
import { useRef } from "react";
import type { ReactNode } from "react";

import { InTabHeader } from "#/components/dock/tabHeader.tsx";

interface ThreadPanelProps {
  readonly label: string;
  readonly buttonLabel?: string;
  readonly title?: string;
  readonly icon: ReactNode;
  readonly menu?: () => ReadonlyArray<MenuEntry>;
  readonly isOpen: boolean;
  readonly isBeside: boolean;
  readonly isBelowBar: boolean;
  readonly inFront: boolean;
  readonly onToggle: () => void;
  readonly className: string;
  readonly children: ReactNode;
  readonly [attribute: `data-${string}`]: string | undefined;
}

/** Beside a thread when there is room, otherwise over it. */
export function ThreadPanel(props: ThreadPanelProps) {
  const { label, buttonLabel = label, title = label, icon, menu, ...panel } = props;
  const { isOpen, isBeside, isBelowBar, inFront, onToggle, className, children, ...attributes } = panel;
  const top = useRef<HTMLDivElement>(null);
  const cardElement = useRef<HTMLDivElement>(null);

  const trigger = (
    <PopoverTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={buttonLabel}
          title={title}
          aria-expanded={isOpen}
          className={cn(isOpen && "bg-accent text-foreground")}
        />
      }
    >
      {icon}
    </PopoverTrigger>
  );

  const card = (
    <div
      ref={cardElement}
      tabIndex={-1}
      className={cn(
        "isolate overflow-hidden rounded-xl outline-none contain-paint",
        isBeside
          ? "max-h-full border border-border/60 bg-background"
          : "glass-popup max-h-[min(calc(100dvh-6.5rem),calc(var(--available-height,100dvh)-1rem))]",
        className,
      )}
      {...attributes}
    >
      {children}
    </div>
  );

  return (
    <>
      <div ref={top} className="absolute inset-x-0 top-0" />
      <Popover
        open={inFront && isOpen && !isBeside}
        onOpenChange={(open) => {
          if (open || !isBeside) {
            onToggle();
          }
        }}
      >
        <InTabHeader>
          {menu === undefined ? (
            trigger
          ) : (
            <ContextMenu render={<div className="contents" />} entries={menu}>
              {trigger}
            </ContextMenu>
          )}
        </InTabHeader>
        {isBeside && (
          <Fold
            lies
            open={isOpen}
            className={cn(
              "pointer-events-none absolute end-3 bottom-3 z-20 flex w-(--glance-width) flex-col *:pointer-events-auto",
              isBelowBar ? "top-16" : "top-3",
            )}
          >
            <aside aria-label={label} data-thread-side="" className="flex min-h-0 flex-col">
              {card}
            </aside>
          </Fold>
        )}
        <PopoverPopup
          aria-label={label}
          // It takes nothing from the page beside it, so tooltips go on there.
          data-slot="glance"
          // Not on its first button: that would look like something one is asked for.
          initialFocus={cardElement}
          anchor={top}
          align="end"
          alignOffset={4}
          side="bottom"
          sideOffset={0}
          collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
          variant="panel"
          padding="none"
        >
          {!isBeside && card}
        </PopoverPopup>
      </Popover>
    </>
  );
}
