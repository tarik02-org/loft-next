import { writerOf } from "@loft/domain/Speaker";
import { isGoingOn, isStatusAsked } from "@loft/domain/Thread";
import type { MessageItem } from "@loft/domain/Thread";

import type { Mark } from "./Mark.ts";

export const canWake = (message: MessageItem | null): boolean => message?._tag !== "User" || message.wake !== false;

/** Notes come before the message that woke the thread, in the harness and in history alike. */
export const aroundMessage = <A extends { readonly message: MessageItem }>(others: ReadonlyArray<A>) => {
  const { before = [], after = [] } = Object.groupBy(others, ({ message }) => (canWake(message) ? "after" : "before"));
  return { before, after };
};

export const isFromOutside = (message: MessageItem): boolean =>
  message._tag === "User" && writerOf(message) === "outside";

/**
 * Whether a message comes from what goes on beside the thread, without a person who wrote it or was asked: something that
 * happened, what the agent of another thread wrote or answered, or what a program outside wrote. Two could wake each
 * other without end, so such messages begin a turn only as often as the settings allow. What a plugin tells an agent of its
 * work is so too: it is for whom that work was, and would hold a turn of anybody else to what they may. What a subagent answers or a call came to is what the agent waits for.
 */
export const isThrottled = (message: MessageItem): boolean =>
  message._tag === "Wake" ||
  isFromOutside(message) ||
  (message._tag === "User" && !isStatusAsked(message) && (message.by !== undefined || message.note !== undefined)) ||
  (message._tag === "Report" && message.isThread === true);

/**
 * Whether somebody says something new with it. All else goes on with what an agent was at: what it waited for, what a
 * plugin tells it of its work, and what an automation wakes it for. `MarkStoreLive.ts` asks the same of what waits.
 */
export const isNewWord = (message: MessageItem): boolean =>
  message._tag === "User" &&
  message.note === undefined &&
  (message.from !== "automation" || message.writer !== undefined);

/**
 * Whether a turn that begins with it is from where the one before was: nobody gives other work with it, and it does not
 * say itself where it is from. `MarkStoreLive.ts` asks the same of what waits.
 */
export const staysInPlace = ({ message, ceiling }: { readonly message: MessageItem; readonly ceiling: Mark | null }) =>
  ceiling === null && (isGoingOn(message) || (message._tag === "User" && message.note !== undefined));
