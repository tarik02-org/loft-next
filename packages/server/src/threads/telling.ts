import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Option from "effect/Option";

import { canJoin, goingOnFrom } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { reportKey, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";

/** What comes to a thread that is there, and what of its answer goes back to the agent or the script that asked. */
export const makeTelling = Effect.fn("makeTelling")(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
  const inbox = yield* ThreadInbox;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { meta, turn } = yield* makeOneThread();
  const { checkThread } = yield* makeModelChoice();
  const { post, hasCome, reportFor, answered, isForOutside } = yield* makePosting();

  const compatible = Effect.fnUntraced(function* (asker: ThreadId, script: CallId, mark: Mark | null) {
    if (mark === null) {
      return true;
    }
    const current = yield* ask(marks.of({ threadId: asker, callId: script }));
    return canJoin(current, goingOnFrom(current, mark), undefined);
  });

  return {
    enqueue: Effect.fn("Threads.enqueue")(function* (id, message) {
      const thread = yield* meta(id);
      if (["user", "automation", "outside", "report", "agent"].includes(message.source)) {
        yield* checkThread(thread, yield* isForOutside(message));
      }
      const { source, key } = message;
      const isThere =
        source === "user" && key !== undefined ? Effect.andThen(turn(id), hasCome(id, key)) : Effect.succeed(false);
      // Before anything else, as a message may bring credentials with it, which would be there twice.
      return yield* transaction(Effect.flatMap(isThere, (is) => (is ? Effect.succeed(false) : post(thread, message))));
    }),
    tell: Effect.fn("Threads.tell")(function* (id, { by, text, handed, script, wake = true, ...key }) {
      yield* turn(id);
      const letter = { text, ...key, ...(wake ? {} : { wake: false as const }) };
      const thread = yield* meta(id);
      const signal = wake || thread.state === "running";
      if ("access" in by) {
        yield* checkThread(thread, true);
        yield* post(thread, { source: "outside", access: by.access, ...letter });
        return signal;
      }
      const { threadId, isAwaited } = by;
      const { title } = yield* meta(threadId);
      const teller = { threadId, title, isAwaited };
      const message = { source: "agent" as const, handed, by: teller, sender: by, script, ...letter };
      yield* checkThread(thread, yield* isForOutside(message));
      yield* post(thread, message);
      return signal;
    }, transaction),
    report: Effect.fn("Threads.report")(
      function* (asker, messageId, report) {
        // A script of it may just be about to wait for this, or be over.
        yield* turn(asker);
        const thread = Option.getOrUndefined(yield* Effect.option(meta(asker)));
        if (thread === undefined) {
          return undefined;
        }
        const key = reportKey(messageId);
        const script = yield* ask(inbox.scriptFor(messageId, asker));
        const ceiling = script === undefined ? null : yield* answered(report.threadId);
        if (script === undefined || !(yield* compatible(asker, script, ceiling))) {
          return { isNew: yield* post(thread, { source: "subagent", report, key }), isForScript: false };
        }
        const isNew = yield* ask(inbox.keepFor(asker, yield* reportFor(thread, report), key, script, ceiling));
        yield* ask(store.touch(asker));
        return { isNew, isForScript: true };
      },
      transaction,
      Effect.orDie,
    ),
    answerFor: Effect.fn("Threads.answerFor")(function* (script, asker, { id, parent, startedBy, state }, mode) {
      yield* turn(asker);
      const isTasked = (parent ?? startedBy)?.threadId === asker;
      const asked = yield* ask(
        inbox.lastAsked(id, asker, isTasked && (parent !== null || startedBy?.isAwaited === true)),
      );
      if (asked === undefined || (asked.report === null && !asked.isOpen)) {
        return mode === "take" && state !== "running" && !(yield* compatible(asker, script, yield* answered(id)))
          ? "restricted"
          : undefined;
      }
      if (asked.report !== null) {
        if (asked.report.threadId !== id || !(yield* compatible(asker, script, asked.ceiling))) {
          return "restricted";
        }
        if (mode === "take") {
          yield* ask(inbox.takeKept(asker, reportKey(asked.id)));
        }
        return asked.report;
      }
      yield* ask(inbox.answerTo(asked.id, script));
      return "open";
    }, transaction),
  } satisfies Pick<Threads["Service"], "enqueue" | "tell" | "report" | "answerFor">;
});
