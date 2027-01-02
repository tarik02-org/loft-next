import type { ThreadId } from "@loft/domain/Thread";
import { createStore } from "zustand";

// Drafts of threads whose thread is being started now, by their IDs.

export interface Starting {
  readonly title: string;
  /** Whether the thread is there: it has the row then. */
  readonly isStarted: boolean;
}

export const startingHere = createStore<ReadonlyMap<string, Starting>>(() => new Map());

interface Started {
  readonly draft: string;
  readonly threadId: ThreadId;
}
/** The last one that was started from a draft in this window. */
export const startedHere = createStore<{ readonly last: Started | undefined }>(() => ({ last: undefined }));

export const setStarting = (id: string, now: Starting | undefined) => {
  const others = [...startingHere.getState()].filter(([other]) => other !== id);
  startingHere.setState(new Map(now === undefined ? others : [...others, [id, now]]), true);
};
