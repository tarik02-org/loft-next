import type { CallId } from "@loft/domain/CallId";
import type { Chosen } from "@loft/domain/Profile";
import type { Project } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { BranchId } from "@loft/domain/Thread";
import { orAway } from "@loft/plugin/client/ask";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";

import { asOne } from "#/connection/asOne.ts";
import { KEYS } from "#/connection/keys.ts";
import { connected, isLost, loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { changeEach } from "#/queries/each.ts";
import { keptFor } from "#/queries/keptFor.ts";
import { projectRow, threadRow } from "#/queries/rows.ts";

/** With the identity of what it makes: see `asOne.ts`. */
interface Named {
  readonly newId: string;
}

const ofNew = ({ id, projectId }: Thread.Thread) => [threadRow(id), projectRow(projectId)];

export const useStartThread = () =>
  useChange((thread: Thread.StartThread & Named) => loft["threads.start"](thread), { reads: ofNew });

export const useUpdateThread = (threadId: Thread.ThreadId) =>
  useChange((change: Thread.UpdateThread) => loft["threads.update"]({ threadId, ...change }), {
    reads: [threadRow(threadId)],
  });

/** Marks several as read. */
export const useReadThreads = () =>
  useChange(
    (threadIds: ReadonlyArray<Thread.ThreadId>) =>
      changeEach(threadIds, (threadId) => loft["threads.update"]({ threadId, unread: false })),
    { reads: (read) => (read.length === 0 ? [] : [{ topic: "threads", ids: read.map(({ id }) => id) }]) },
  );

const usePatchThread = <Patch extends Thread.UpdateThread>() =>
  useChange((change: Patch & { readonly threadId: Thread.ThreadId }) => loft["threads.update"](change), {
    reads: ({ id }) => [threadRow(id)],
  });

export const useSettleThread = usePatchThread<{ readonly settled: boolean }>;
export const useRenameThread = usePatchThread<{ readonly title: string }>;

interface NamedMessage extends Named {
  readonly message: Thread.SendMessage;
}

/** Whether a secret was entered for it, which is nowhere but on this page. */
export const hasValue = ({ credentials = [] }: Thread.SendMessage): boolean =>
  credentials.some(({ _tag }) => _tag === "New");

/** For each thread, so that what is said there arrives as it was said. */
const lines = new Map<Thread.ThreadId, Semaphore.Semaphore>();
const lineOf = (threadId: Thread.ThreadId) => {
  const line = lines.get(threadId) ?? Semaphore.makeUnsafe(1);
  lines.set(threadId, line);
  return line;
};

/**
 * Sends a message, once: without a connection it waits for one, however long that takes. One with a secret does not
 * wait: it comes back to where it was written.
 */
export const sendToThread = (threadId: Thread.ThreadId, sent: NamedMessage) => {
  const send = loft["threads.send"]({ threadId, ...sent });
  return orAway(
    hasValue(sent.message)
      ? send
      : Effect.andThen(connected.await, send).pipe(
          Effect.retry({ while: isLost, schedule: Schedule.spaced("1 second") }),
          (sending) => lineOf(threadId).withPermit(sending),
        ),
  );
};
export const useSend = (threadId: Thread.ThreadId) =>
  useChange((sent: NamedMessage) => sendToThread(threadId, sent), { reads: [threadRow(threadId)] });

/** Has the agent not get a message that it was stopped before. */
export const useTakeBack = (threadId: Thread.ThreadId) =>
  useChange(({ id }: Thread.WaitingMessage) => loft["threads.takeBack"]({ threadId, messageId: id }), {
    reads: [threadRow(threadId)],
  });

/** Has what was said in a message that waits written down once more. */
export const useWriteAgain = (threadId: Thread.ThreadId) =>
  useChange(
    ({ messageId, model }: { readonly messageId: string; readonly model: Chosen | undefined }) =>
      loft["threads.writeAgain"]({ threadId, messageId, ...(model === undefined ? {} : { model }) }),
    { reads: [threadRow(threadId)] },
  );

/** An edit makes another branch, and another version is one that there is: so they change only with the branch that is shown. */
export const useVersions = (threadId: Thread.ThreadId, branchId: BranchId | undefined) =>
  useQuery({
    queryKey: [...KEYS.threadVersions, threadId, branchId],
    queryFn: () => ask(loft["threads.versions"]({ threadId })),
    enabled: branchId !== undefined,
    // Those there were, until the new ones are here.
    placeholderData: keptFor(threadId),
    staleTime: Infinity,
    // When a branch is shown again, there may be more than when it was left.
    gcTime: 0,
  });

/** What is where in a thread, also in what is not read yet: asked again with each other `state`, and not without one. */
export const useOutline = (threadId: Thread.ThreadId, state: string | undefined) =>
  useQuery({
    queryKey: [...KEYS.threadOutline, threadId, state],
    queryFn: () => ask(loft["threads.outline"]({ threadId })),
    enabled: state !== undefined,
    placeholderData: keptFor(threadId),
    staleTime: Infinity,
    gcTime: 0,
  });

/** All pictures and videos of a thread, also of what this device has not read. */
export const mediaOf = (threadId: Thread.ThreadId) => orAway(loft["threads.media"]({ threadId }));

export const useEditMessage = (threadId: Thread.ThreadId) =>
  useChange(
    (edited: Thread.EditMessage) =>
      asOne(`edit ${threadId}`, edited, (newId) => loft["threads.edit"]({ threadId, ...edited, newId })),
    {
      reads: [threadRow(threadId)],
    },
  );

export const useChooseVersion = (threadId: Thread.ThreadId) =>
  useChange((branchId: BranchId) => loft["threads.choose"]({ threadId, branchId }), {
    reads: [threadRow(threadId)],
  });

/** Leaves the last summary, and has the agent know all that was said again. */
export const useGoOnFromWhole = (threadId: Thread.ThreadId) =>
  useChange<void, void>(() => loft["threads.goOnFromWhole"]({ threadId }), { reads: [threadRow(threadId)] });

export const useForkThread = () =>
  useChange(
    ({ threadId, position }: { readonly threadId: Thread.ThreadId; readonly position?: number | undefined }) =>
      loft["threads.fork"]({ threadId, ...(position === undefined ? {} : { position }) }),
    { reads: ofNew },
  );

export const useMakeProject = (threadId: Thread.ThreadId) =>
  useChange<void, Project>(() => loft["threads.makeProject"]({ threadId }), { reads: [KEYS.threads, KEYS.projects] });

export const useDecideFailover = (id: Thread.ThreadId, pendingId: string) =>
  useChange((decision: "switch" | "wait" | "stop") => loft["threads.decideFailover"]({ id, pendingId, decision }), {
    reads: [threadRow(id)],
  });

export const useRetryNow = (threadId: Thread.ThreadId) =>
  useChange((id: string) => loft["threads.retryNow"]({ threadId, id }), { reads: [] });

/** Why a thread waits to begin, and behind which others. */
export const useTurnLine = (threadId: Thread.ThreadId, isWaiting: boolean) =>
  useQuery({
    ...toldBy([...KEYS.waits, "line", threadId]),
    queryFn: () => ask(loft["threads.line"]({ threadId })),
    enabled: isWaiting,
  }).data ?? undefined;
/** Has it begin past the limit that it waits for. */
export const useStartNow = (threadId: Thread.ThreadId) =>
  useChange<void, void>(() => loft["threads.startNow"]({ threadId }), { reads: [threadRow(threadId)] });

export const useStop = (threadId: Thread.ThreadId) =>
  useChange<void, void>(() => loft["threads.stop"]({ threadId }), { reads: [threadRow(threadId)] });

/** Has the agent go on after a run that failed. */
export const useContinue = (threadId: Thread.ThreadId) =>
  useChange<void, void>(() => loft["threads.goOn"]({ threadId }), { reads: [threadRow(threadId)] });

/** Wakes the agent for what waits, though it was woken as often as it may be. */
export const useWakeNow = (threadId: Thread.ThreadId) =>
  useChange<void, void>(() => loft["threads.wakeNow"]({ threadId }), { reads: [threadRow(threadId)] });

/** Ends a call that the agent went on without. */
export const useEndCall = (threadId: Thread.ThreadId) =>
  useChange((callId: CallId) => loft["threads.endCall"]({ threadId, callId }), { reads: [threadRow(threadId)] });

/** Takes the limit of somebody else off the turn that goes on, or puts it back. */
export const useLift = (threadId: Thread.ThreadId) =>
  useChange(
    (lifted: { readonly askerId: Thread.Asker["id"]; readonly isLifted: boolean }) =>
      loft["threads.lift"]({ threadId, ...lifted }),
    { reads: [threadRow(threadId)] },
  );

/** Has it do so by itself once the limit is reset, or not any more. */
export const useResumeAtReset = (threadId: Thread.ThreadId) =>
  useChange((isOn: boolean) => loft["threads.resumeAtReset"]({ threadId, isOn }), {
    reads: [threadRow(threadId)],
  });

/** Has the conversation summed up, with what the person wants kept, if they have said so. */
export const useCompact = (threadId: Thread.ThreadId) =>
  useChange<string | undefined, boolean>(
    (keep) => loft["threads.compact"]({ threadId, ...(keep === undefined ? {} : { keep }) }),
    { reads: [threadRow(threadId)] },
  );
