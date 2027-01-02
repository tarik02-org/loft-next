import { useFork } from "@loft/plugin/client/effects";
import type { Request } from "@loft/domain/Request";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";

import { rowOf, sentHere, takenOf, useSent } from "#/message/sent.ts";
import { useUnsent } from "#/message/unsent.ts";
import { instructionsRevision, usePendingInstructions } from "#/queries/context.ts";
import { useHandoverPreview } from "#/queries/handover.ts";
import { useWaits, useWaitsOf, useMcpServers, useModels } from "#/queries/lists.ts";
import { useThreadId } from "#/thread/longParts.ts";
import { useThreadView } from "#/thread/openThread.ts";
import type { OpenThread } from "#/thread/openThread.ts";
import { isReadAfter } from "#/thread/threadView.ts";
import { makeJoined } from "#/timeline/gapRooms.ts";
import { makeTimeline } from "#/timeline/makeTimeline.ts";
import { makeNames, makePlaces, makeStored, renamed } from "#/timeline/names.ts";
import { pendingHandover } from "#/timeline/pendingHandover.ts";
import { makePendingNote } from "#/timeline/pendingInstructions.ts";
import { makeAbove } from "#/timeline/pendingPlace.ts";
import { usePluginCalls } from "#/timeline/pluginCalls.ts";
import { usePluginNews } from "#/timeline/pluginNews.ts";
import * as RowId from "#/timeline/rowId.ts";
import { askedRows, eachReasonOnce, waitingRows, withAsked, withPending, withWait } from "#/timeline/rows.ts";

/** How long a message is shown that no agent takes. */
const LONGEST_WAIT = "10 seconds";

export interface RowsOptions {
  readonly thread: OpenThread;
  readonly turns: ReadonlyArray<Thread.Turn>;
  readonly running: boolean;
  /** What calls came to that the agent went on without, and has not heard of yet. */
  readonly ended: Thread.Thread["endedCalls"];
  /** The threads this one's agent started. */
  readonly subagents: ReadonlyArray<Thread.Thread>;
  /** What the agent and those asked of the person. */
  readonly requests: ReadonlyArray<Request>;
  readonly expanded: ReadonlySet<string>;
  readonly look: ThreadLook;
  /** The row whose words are above the message field now. It is there only for who looks for them. */
  readonly saidBelow: string | undefined;
}

/** The rows of a thread with all that is on its way to it, and by which names they go. */
export function useRows(
  { thread, turns, running, ended, subagents, requests, expanded, look, saidBelow }: RowsOptions,
  /** Of what is open. */
  toggle: (name: string) => void,
  /** Whether somebody may see what comes now. */
  isInSight: () => boolean,
) {
  const live = useThreadView(thread, (view) => view.live);
  const gaps = useThreadView(thread, (view) => view.gaps);
  const later = useThreadView(thread, (view) => view.later);
  // It keeps the rows that it has made, and these have words of plugins and titles of servers in them, and go by what plugins tell of.
  const calls = usePluginCalls();
  const servers = useMcpServers();
  const models = useModels();
  const news = usePluginNews();
  const { rowsOf } = useMemo(() => ({ calls, servers, news, rowsOf: makeTimeline() }), [calls, servers, news]);
  const [namesOf] = useState(makeNames);
  const [placesOf] = useState(makePlaces);
  const [storedOf] = useState(makeStored);
  const [joinedOf] = useState(makeJoined);
  const [instructionsOf] = useState(makePendingNote);
  const [aboveOf] = useState(makeAbove);
  const threadId = useThreadId();
  const sent = useSent(threadId);
  const told = useThreadView(thread, (view) => view.waiting);
  const isAtWork = turns.at(-1)?.state === "running";
  // All by hand: effects go by them, and one of those waits for some seconds, which would begin again with each word.
  const taken = useMemo(
    () => takenOf([...sent.map(({ id }) => id), ...told.flatMap(({ content }) => content.sentAs ?? [])], turns),
    [sent, told, turns],
  );
  const kept = useMemo(() => waitingRows(told, isAtWork).filter(({ id }) => !taken.has(id)), [told, isAtWork, taken]);
  /** Those that the server has told of, in either way: it says what becomes of them, and this page keeps them no more. */
  const known = useMemo(() => new Set([...taken, ...kept.map(({ id }) => id)]), [taken, kept]);
  const unsent = useUnsent();
  const waiting = useMemo(
    () =>
      sent
        // What the server took in a part of the thread that is not read is there, and does not wait.
        .filter(({ id, after }) => !known.has(id) && (unsent.has(id) || isReadAfter({ gaps }, after)))
        .map(rowOf),
    [sent, known, unsent, gaps],
  );
  /** What the server took and does not tell of. */
  const left = waiting.findLast(({ id }) => !unsent.has(id));
  const isLeft = left !== undefined;
  const notTaken = [...kept, ...waiting];
  const preview = useHandoverPreview(threadId);
  // By hand: a row that is another one is measured again.
  const handover = useMemo(() => pendingHandover(preview, live, turns), [preview, live, turns]);
  const handoverAbove = aboveOf(preview?.carrier, handover === undefined ? [] : notTaken);
  const hasTurn = turns.some(({ ordinal }) => ordinal > 0);
  const said = usePendingInstructions(threadId, hasTurn ? [instructionsRevision(turns), String(running)] : undefined);
  const instructions = instructionsOf(said, {
    turns,
    sent: notTaken,
    expanded: expanded.has(RowId.PENDING_INSTRUCTIONS),
  });
  const coming = [
    ...(handover === undefined ? [] : [{ row: handover, above: handoverAbove }]),
    ...(instructions === undefined ? [] : [instructions]),
  ];
  const waits = useWaits().map(({ threadId: id }) => id);
  const ownWaits = useWaitsOf(threadId);
  const asked = useMemo(() => askedRows(requests, subagents), [requests, subagents]);
  const rowsWith = (open: ReadonlySet<string>) => {
    const all = rowsOf({
      turns,
      models,
      gaps,
      later,
      live,
      running,
      ended,
      children: subagents,
      waiting: waits,
      waits: ownWaits,
      requests,
      look,
      expanded: open,
    });
    const stored = eachReasonOnce(all, saidBelow, open);
    const pending = withPending(stored, { sent: notTaken, coming, live, running });
    return withAsked(withWait(pending, isAtWork ? undefined : (left ?? (running ? kept.at(-1) : undefined))), asked);
  };
  const found = rowsWith(expanded);
  // What was there when it was opened does not come any more, unless it was started a moment ago.
  const [isNews] = useState(() => {
    let isStarted = sentHere.to(threadId).length > 0;
    return () => {
      const isUpToDate = thread.isUpToDate();
      isStarted &&= !isUpToDate;
      return isUpToDate || isStarted;
    };
  });
  const names = namesOf(found, () => isNews() && isInSight());
  const gone = placesOf(names.gone);
  // What somebody opened while it was live is open when it is stored.
  const moved = renamed(expanded, storedOf.withThose(names.stored)).filter(([, to]) => !expanded.has(to));
  // What somebody reads of a turn stays open when the rest of it is here too.
  const joined = joinedOf(turns)
    .map(RowId.fold)
    .filter((name) => look.view.folds && !expanded.has(name));
  const isOther = moved.length + joined.length > 0;
  const open = isOther ? new Set([...expanded, ...moved.map(([, to]) => to), ...joined]) : expanded;
  const rows = isOther ? rowsWith(open) : found;
  useLayoutEffect(() => {
    for (const name of [...moved.flat(), ...joined]) {
      toggle(name);
    }
    storedOf.onShown();
  });
  useEffect(() => {
    sentHere.forget(threadId, known);
  }, [threadId, known]);
  useFork(
    () =>
      running || !isLeft
        ? undefined
        : // Nobody works on it, so it waits for the next one, as after a stop.
          Effect.sync(() => {
            sentHere.forget(threadId, new Set(waiting.map(({ id }) => id).filter((id) => !unsent.has(id))));
          }).pipe(Effect.delay(LONGEST_WAIT)),
    [threadId, running, waiting, isLeft, unsent],
  );
  return {
    rows,
    /** What is open in them. */
    open,
    /** The name that a row goes by: it stays when the row gets another ID, as it is stored. */
    nameOf: (id: string) => names.of.get(id) ?? id,
    /** The names of those that are new, and to be seen to come. */
    arriving: names.arriving,
    /** Those that are gone, by the name of the row that each stood after. */
    gone,
  };
}
