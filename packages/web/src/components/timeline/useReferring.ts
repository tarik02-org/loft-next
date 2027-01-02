import type { Reason } from "@loft/utils/Reason";
import type { Reference } from "@loft/domain/Reference";
import { answered } from "@loft/utils/answering";
import { notDone } from "@loft/plugin/client/NotDone";
import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { homeAddress } from "@loft/ui/homeAddress";
import { copyText } from "@loft/ui/copying";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { ForwardIcon, LinkIcon, QuoteIcon } from "lucide-react";
import { useContext } from "react";

import type { CitedPart } from "@loft/client/conversation/citing";
import { TimelineContext } from "#/components/timeline/context.ts";
import { usePassages } from "#/components/timeline/passages.ts";
import { useThreadId } from "@loft/client/thread/longParts";
import { linkTo } from "@loft/client/thread/references";
import { findReference } from "@loft/client/thread/showReference";

/** What can be done with something that was said, or with the words selected in it. It keeps where that is from. */
export function useReferring() {
  const threadId = useThreadId();
  const start = useStart();
  const { cite, forward, goOnWith } = useContext(TimelineContext);
  const passages = usePassages();
  return (
    parts: ReadonlyArray<CitedPart>,
  ): {
    readonly cite: MenuAction;
    readonly forward: MenuAction | false;
    readonly link: MenuAction | false;
    /** What plugins do with it. */
    readonly more: ReadonlyArray<MenuAction>;
  } => {
    // A link is of one place, and so is what plugins get. What is still being said has none.
    const [{ source, selected } = {}, ...others] = parts;
    const hasPlace = source !== undefined && others.length === 0;
    const found: Effect.Effect<Reference, Reason> =
      source === undefined ? notDone("It is still being said") : findReference({ threadId, ...source, ...selected });
    return {
      forward: parts.every((one) => one.source !== undefined) && {
        label: "Forward…",
        icon: ForwardIcon,
        onSelect: (pressed) => {
          const { currentTarget: element } = pressed ?? {};
          const menu = element?.closest('[role="menu"]');
          if (menu !== null && menu !== undefined) {
            forward(parts, { anchor: menu.getBoundingClientRect() });
          } else if (element instanceof HTMLElement) {
            forward(parts, { anchor: element });
          }
        },
      },
      cite: {
        label: "Cite",
        icon: QuoteIcon,
        onSelect: () => {
          cite(parts);
        },
      },
      link: hasPlace && {
        label: selected === undefined ? "Copy link" : "Copy link to selection",
        icon: LinkIcon,
        onSelect: () => {
          copyText(answered(Effect.map(found, (reference) => linkTo(reference, homeAddress()))));
        },
      },
      more: hasPlace
        ? passages.map((passage) => ({
            label: passage.thing.label,
            icon: passage.thing.icon,
            onSelect: () => {
              start(
                found.pipe(
                  Effect.map((from) => {
                    goOnWith(passage, from);
                  }),
                  orTell(`${passage.thing.label}: not possible`),
                ),
              );
            },
          }))
        : [],
    };
  };
}
