import * as Effect from "effect/Effect";
import { ThreadId } from "@loft/domain/Thread";
import { useIsAway } from "@loft/plugin/client/known";
import { usePreference } from "@loft/plugin/client/view";
import { isCalm } from "@loft/ui/appearance";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { motionOf } from "@loft/ui/foldMotion";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { BESIDE_GLANCE, hasRoomForGlance } from "#/components/glance/useGlance.ts";
import { FIELD_ROOM } from "#/components/thread/fieldLook.ts";
import { UserMessage } from "#/components/timeline/Messages.tsx";
import { WaitingLine } from "#/components/timeline/WaitingLine.tsx";
import { carry, land, landed } from "@loft/ui/flight";
import type { Way } from "@loft/ui/flight";
import { rowOf } from "@loft/client/message/sent";
import type { Sent } from "@loft/client/message/sent";
import { ThreadIdContext } from "@loft/client/thread/longParts";

/** What stands for a thread that the server has not made yet. */
const NO_THREAD = ThreadId.make("");

/** So many times as long as what folds: it goes through all of the page. */
const FAR = 2.9;

/** The message goes up and the field down, out of one place. */
const wayOf = (element: Element): Required<Way> => ({
  duration: isCalm() ? 0 : motionOf(element).duration * FAR,
  easing: "cubic-bezier(0.3, 0.7, 0.1, 1)",
  across: "cubic-bezier(0.45, 0.2, 0.1, 1)",
});

/** The name of the message field, on its way from a page to a thread. */
export const fieldOf = ({ id }: Sent) => `${id} field`;

interface LeavingProps {
  readonly sent: Sent;
  /** What is started from: it goes to where the thread has its message field, and all else fades. */
  readonly field: RefObject<HTMLElement | null>;
  readonly title: RefObject<HTMLElement | null>;
  /** Where the message is drawn, for `handOverTo`. */
  readonly message: RefObject<HTMLDivElement | null>;
  /** Whether the thread opens where no tabs are yet. */
  readonly isWithoutTabs: boolean;
}

/**
 * The page of a thread that is started, as it will be: the first message is there from the press on, and the thread
 * takes over from it once there is one.
 */
export function Leaving({ sent, field, title, message, isWithoutTabs }: LeavingProps) {
  const [isShown] = usePreference("glance/open", Schema.Boolean, true);
  const [area] = useState(() => field.current?.closest("[data-start]")?.parentElement?.getBoundingClientRect());
  const page = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  const isAway = useIsAway();
  const height = field.current?.offsetHeight ?? 0;
  // A tab may be what something fixed in it is placed by, and not the window.
  useLayoutEffect(() => {
    if (page.current !== null && area !== undefined) {
      const { left, top } = page.current.getBoundingClientRect();
      page.current.style.translate = `${area.left - left}px ${area.top - top}px`;
    }
  }, [area]);
  useLayoutEffect(() => {
    const [from, to] = [field.current, slot.current];
    if (from === null || to === null) {
      return undefined;
    }
    const [now, then] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
    // It gets narrower around its middle.
    const middle = then.left + then.width / 2 - now.left - now.width / 2;
    const { duration, easing } = wayOf(from);
    const timing = { duration, easing, fill: "both" } as const;
    const moves = [
      isPhone
        ? // It was all of the page, and is at its place already.
          from.animate({ opacity: [0, 1] }, { ...timing, duration: duration * 0.4, delay: duration * 0.35 })
        : from.animate(
            {
              translate: ["0 0", `${middle}px ${then.bottom - now.bottom}px`],
              width: [`${now.width}px`, `${then.width}px`],
            },
            timing,
          ),
      ...(title.current === null
        ? []
        : [
            title.current.animate(
              { opacity: [1, 0], translate: ["0 0", "0 -0.875rem"] },
              { ...timing, duration: duration / 3 },
            ),
          ]),
    ];
    // With more lines it grows upwards, as in a thread.
    const endOf = () => from.offsetTop + from.offsetHeight;
    const end = endOf();
    const grows = new ResizeObserver(() => {
      from.style.transform = `translateY(${end - endOf()}px)`;
    });
    grows.observe(from);
    return () => {
      grows.disconnect();
      from.style.transform = "";
      // Taken back only if it is still here: the server did not take the message.
      for (const move of from.isConnected ? moves : []) {
        move.reverse();
        move.onfinish = () => {
          move.cancel();
        };
      }
    };
  }, [field, title, isPhone]);
  useLayoutEffect(() => {
    const row = message.current;
    return row === null ? undefined : land(sent.id, row, wayOf(row));
  }, [sent, message]);
  if (area === undefined) {
    return null;
  }
  return (
    <div
      ref={page}
      inert
      data-leaving=""
      style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      className={cn(
        "pointer-events-none fixed flex flex-col [container-type:size]",
        isWithoutTabs && "pt-(--strip-height)",
        isShown && hasRoomForGlance(area.width) && BESIDE_GLANCE,
      )}
    >
      <div className="min-h-0 flex-1 overflow-hidden ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))]">
        <div className="mx-auto max-w-(--chat-content-max-width) pt-4">
          <div ref={message} className="pb-4">
            <ThreadIdContext value={NO_THREAD}>
              <UserMessage row={rowOf(sent)} />
            </ThreadIdContext>
          </div>
          {!isAway && <WaitingLine since={sent.at} asked={sent.id} isNew />}
        </div>
      </div>
      <div className={FIELD_ROOM}>
        <div ref={slot} className="mx-auto max-w-(--chat-content-max-width)" style={{ height }} />
      </div>
    </div>
  );
}

/** Once the message and the field are where the thread has them. */
export const inPlace = Effect.fnUntraced(function* (sent: Sent, field: HTMLElement | null) {
  yield* Effect.promise(() => landed(sent.id));
  yield* Effect.forEach(
    field?.getAnimations() ?? [],
    // BOUNDARY: A cancelled animation rejects finished but no longer holds up the move.
    ({ finished }) => Effect.ignore(Effect.tryPromise(() => finished)),
    {
      concurrency: "unbounded",
    },
  );
});

/** Keeps the picture while the thread is opened, which takes it from there. */
export function carryAll(sent: Sent, message: HTMLElement | null, field: HTMLElement | null): void {
  carry(sent.id, message);
  const inner = field?.firstElementChild;
  // Around it, a phone has room that a thread has further out.
  carry(fieldOf(sent), inner instanceof HTMLElement ? inner : null);
}
