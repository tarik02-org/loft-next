import { ask } from "@loft/database/Store";
import { withLineComments } from "@loft/domain/LineComment";
import type { BranchId } from "@loft/domain/Thread";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../agent/AgentRunner.ts";
import type { Party } from "../history/Mark.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Threads } from "../threads/Threads.ts";
import { keyOfSent } from "./sendMessage.ts";
import { withServerSkills } from "./serverSkills.ts";
import { readBefore } from "./readBefore.ts";

const isAtWork = (error: NotFound | Rejected) => error._tag === "Rejected" && error.reason._tag === "InUse";

/** Has a thread show another branch, once its agent rests, and stops the subagents that work on what is not shown. */
const turn = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  turned: Effect.Effect<ReadonlyArray<Thread.ThreadId>, NotFound | Rejected>,
) {
  const runner = yield* AgentRunner;
  const strays = yield* turned.pipe(
    // Only then, so that nothing is stopped for what cannot be. A message or an event may wake it again meanwhile.
    Effect.tapError((error) => (isAtWork(error) ? runner.rest(id) : Effect.void)),
    Effect.retry({ while: isAtWork, times: 3 }),
  );
  yield* runner.endStrays(id);
  yield* Effect.forEach(strays, runner.giveUp, { concurrency: "unbounded", discard: true });
});

/** Sends a message in the place of another, and has the agent answer it. */
export const editMessage = Effect.fn("editMessage")(function* (
  id: Thread.ThreadId,
  edited: Thread.EditMessage,
  { newId, through }: { readonly newId?: string | undefined; readonly through?: Party | undefined } = {},
) {
  const key = newId === undefined ? undefined : keyOfSent(newId);
  if (key !== undefined && (yield* ask((yield* ThreadInbox).has(id, key)))) {
    return yield* (yield* AgentRunner).wake(id);
  }
  const message = yield* readBefore(edited.message, { threadId: id, position: edited.position, through });
  const keep = yield* withServerSkills(id, withLineComments(message.text, message.lineComments));
  // Also if what comes after the message failed: that is stored by then.
  return yield* Effect.ensuring(
    turn(id, keep((yield* Threads).edit(id, { ...edited, message }, key))),
    (yield* AgentRunner).wake(id),
  );
});

/** Shows another version of a message, with all that came of it. */
export const chooseVersion = Effect.fn("chooseVersion")(function* (id: Thread.ThreadId, branchId: BranchId) {
  yield* turn(id, (yield* Threads).choose(id, branchId));
});
