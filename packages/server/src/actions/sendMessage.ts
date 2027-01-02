import { ask } from "@loft/database/Store";
import { withLineComments } from "@loft/domain/LineComment";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../agent/AgentRunner.ts";
import type { Party } from "../history/Mark.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { VoiceMessages } from "./VoiceMessages.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { withServerSkills } from "./serverSkills.ts";
import { readBefore } from "./readBefore.ts";

/** By which a thread knows a message that it was sent, however often. */
export const keyOfSent = (newId: string): string => `sent:${newId}`;

/** Has its agent go on with a message that is stored, or with what was said in it once that is written down. */
export const goesOn = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  { recording }: Pick<Thread.SendMessage, "recording">,
) {
  yield* recording === undefined ? (yield* AgentRunner).wake(id) : (yield* VoiceMessages).write(id);
});

/** Sends a person's message, or one that came `through` a token, and has the agent answer it. */
export const sendMessage = Effect.fn("sendMessage")(function* (
  id: Thread.ThreadId,
  message: Thread.SendMessage,
  { newId, through }: { readonly newId?: string | undefined; readonly through?: Party | undefined } = {},
) {
  const key = newId === undefined ? undefined : keyOfSent(newId);
  // One from outside waits for a turn of its own.
  const wake = Effect.andThen(
    goesOn(id, message),
    through === undefined ? Effect.void : (yield* ThreadEvents).publish({ _tag: "Wakes" }),
  );
  if (key !== undefined && (yield* ask((yield* ThreadInbox).has(id, key)))) {
    // Whoever sent it may have been gone before its agent was woken.
    return yield* wake;
  }
  const sent = yield* readBefore(message, { threadId: id, through });
  const keep = yield* withServerSkills(id, withLineComments(message.text, message.lineComments));
  const own = { source: "user" as const, ...sent, ...(key === undefined ? {} : { key }) };
  const stored = keep((yield* Threads).enqueue(id, own));
  // Also if it failed: it may be stored without the database having said so.
  return yield* Effect.asVoid(Effect.ensuring(stored, wake));
});
