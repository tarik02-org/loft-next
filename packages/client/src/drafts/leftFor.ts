import type { ThreadId } from "@loft/domain/Thread";
import { createStore, useStore } from "zustand";

import type { Sent } from "#/message/sent.ts";

/** How a page was left for the thread that was started from it. */
interface Left {
  /** The first message. */
  readonly sent: Sent;
  /** Whether somebody was in the field, where they may write on. */
  readonly hasFocus: boolean;
  /** Whether they come from a page without the head and the side of a thread. */
  readonly isFromPage: boolean;
}

const store = createStore<ReadonlyMap<ThreadId, Left>>(() => new Map());

const without = (threadId: ThreadId) => [...store.getState()].filter(([id]) => id !== threadId);

export const leftFor = {
  leave: (threadId: ThreadId, how: Left): void => {
    store.setState(new Map([...without(threadId), [threadId, how]]), true);
  },
  /** The thread has gone on from there. */
  arrive: (threadId: ThreadId): void => {
    store.setState(new Map(without(threadId)), true);
  },
};

export const useLeftFor = (threadId: ThreadId): Left | undefined => useStore(store, (all) => all.get(threadId));
