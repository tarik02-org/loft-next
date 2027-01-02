import type { CitedPart } from "@loft/client/conversation/citing";
import { useForwardTo } from "@loft/client/finding/useForwardTo";
import type { Where } from "@loft/client/projects/projectChoices";
import type { Thread } from "@loft/domain/Thread";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { PICKER_LIST, PICKER_ROWS, PickerSheet } from "@loft/ui/PickerField";
import { Popover, PopoverPopup } from "@loft/ui/popover";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useNavigate } from "@tanstack/react-router";
import { unheard } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { WhereList } from "#/components/projects/WhereList.tsx";
import type { ForwardFrom } from "#/components/timeline/context.ts";
import { threadTabId } from "#/dock/opening.ts";

interface Asked {
  readonly parts: ReadonlyArray<CitedPart>;
  readonly from: ForwardFrom;
}

/** Asks where to hand something on from a thread, right where that was pressed, and leads to it there. */
export function useForwardMenu(thread: Thread) {
  // All rows of a conversation are drawn again for new functions.
  "use memo";
  const [asked, setAsked] = useState<Asked>();
  const [isOpen, setIsOpen] = useState(false);
  return {
    forward: (parts: ReadonlyArray<CitedPart>, from: ForwardFrom) => {
      setAsked({ parts, from });
      setIsOpen(true);
    },
    menu: asked !== undefined && (
      <ForwardMenu
        thread={thread}
        {...asked}
        isOpen={isOpen}
        onClose={(isBack) => {
          setIsOpen(false);
          asked.from.onClosed?.(isBack);
        }}
      />
    ),
  };
}

interface ForwardMenuProps extends Asked {
  readonly thread: Thread;
  readonly isOpen: boolean;
  /** Hears whether the person took it back, and goes on where they were. */
  readonly onClose: (isBack: boolean) => void;
}

function ForwardMenu({ thread, parts, from: { anchor }, isOpen, onClose }: ForwardMenuProps) {
  const isPhone = useIsPhone();
  const start = useStart();
  const navigate = useNavigate();
  const { put, ...choices } = useForwardTo(thread);
  const button = useRef<HTMLElement>(null);
  const isBack = useRef(false);

  useLayoutEffect(() => {
    const element = anchor instanceof HTMLElement ? anchor : null;
    button.current = element;
    element?.toggleAttribute("data-popup-open", isOpen);
    return () => {
      element?.removeAttribute("data-popup-open");
    };
  }, [anchor, isOpen]);

  const close = (back: boolean) => {
    isBack.current = back;
    onClose(back);
  };
  const pick = (where: Where) => {
    close(false);
    start(
      put(parts, where, threadTabId).pipe(
        Effect.map((there) => {
          unheard(
            there._tag === "Thread"
              ? navigate({ to: "/threads/$threadId", params: { threadId: there.id }, search: { settings: undefined } })
              : navigate({
                  to: "/projects/$projectId",
                  params: { projectId: there.projectId },
                  search: { draft: there.draft, settings: undefined },
                }),
          );
        }),
        orTell("Couldn't forward this"),
      ),
    );
  };
  // A menu is gone by now: the list stands where that began.
  const place = useMemo(
    () =>
      anchor instanceof HTMLElement
        ? anchor
        : { getBoundingClientRect: () => new DOMRect(anchor.left, anchor.top, 0, 0) },
    [anchor],
  );
  const list = (
    <div className={PICKER_LIST}>
      <WhereList
        {...choices}
        value={undefined}
        headings={[
          ["thread", "Threads"],
          ["project", "New thread in"],
        ]}
        className={PICKER_ROWS}
        onPick={pick}
      />
    </div>
  );

  return isPhone ? (
    <PickerSheet
      label="Forward"
      open={isOpen}
      onOpenChange={() => {
        close(true);
      }}
      from={button}
    >
      {list}
    </PickerSheet>
  ) : (
    <Popover
      open={isOpen}
      onOpenChange={(_open, { reason }) => {
        close(reason === "escape-key");
      }}
    >
      <PopoverPopup
        aria-label="Forward"
        padding="none"
        width="lg"
        align="start"
        anchor={place}
        sideOffset={anchor instanceof HTMLElement ? 4 : 0}
        // Elsewhere somebody writes by then, or has pressed something else.
        finalFocus={() => isBack.current && (button.current ?? true)}
      >
        {list}
      </PopoverPopup>
    </Popover>
  );
}
