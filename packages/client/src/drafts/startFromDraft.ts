import type { StartThread, Thread } from "@loft/domain/Thread";
import { placeOf } from "@loft/plugin/client/drafts";
import type { ListedStore } from "@loft/plugin/client/view";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";

import { asOne } from "#/connection/asOne.ts";
import { setStarting, startedHere } from "#/drafts/starting.ts";
import { THREAD } from "#/drafts/threadDrafts.ts";
import { whileUnstarted } from "#/drafts/unstarted.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { firstWords } from "#/message/firstWords.ts";
import { sentHere, sentOf } from "#/message/sent.ts";
import type { Sent } from "#/message/sent.ts";

interface Starts {
  /** What the field had, of which `wanted` has the message. */
  readonly left: MessageDraft;
  readonly wanted: StartThread;
  readonly start: (thread: StartThread & { readonly newId: string }) => Effect.Effect<Thread, Reason>;
  /** As the message leaves its field, before the server is asked. */
  readonly onLeave: (sent: Sent) => void;
  /** Shows the thread in place of the draft. */
  readonly handOver: (sent: Sent, thread: Thread) => Effect.Effect<void>;
}

/**
 * Starts the thread of a draft. The draft has its row until somebody has been shown the thread, and stays if there is
 * none. Sent again as it was, when nobody knows whether it arrived, it cannot become two.
 */
export const startFromDraft = (store: ListedStore, id: string, { left, wanted, start, onLeave, handOver }: Starts) =>
  Effect.gen(function* () {
    const title = firstWords(left);
    setStarting(id, { title, isStarted: false });
    const { sent, thread } = yield* asOne(`start ${id}`, wanted, (newId) => {
      const leaves = sentOf(wanted.message, left, { newId, after: 0, isSteer: false });
      onLeave(leaves);
      return start({ ...wanted, newId }).pipe(
        whileUnstarted({ id, newId, wanted, left }),
        Effect.map((started) => ({ sent: leaves, thread: started })),
      );
    });
    setStarting(id, { title, isStarted: true });
    startedHere.setState({ last: { draft: id, threadId: thread.id } });
    sentHere.put(thread.id, sent);
    yield* Effect.ensuring(
      handOver(sent, thread),
      Effect.sync(() => {
        // What was written of it elsewhere takes its place.
        store.set(placeOf(THREAD, id), undefined);
      }),
    );
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        setStarting(id, undefined);
      }),
    ),
  );
