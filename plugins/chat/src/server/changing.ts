import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Work } from "@loft/plugin/server/Work";
import type { MessageCreated } from "effect/chat/ChatEvent";
import { dedupeKey } from "effect/chat/ChatEvent";
import { NotAccepted } from "effect/chat/ChatHandler";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { ChatChanges, ChatConnection } from "../contract/Connections.ts";
import { ChatStore } from "./ChatStore.ts";
import { saidIn } from "./earlier.ts";
import { keyOf, sentAsOf } from "./sentAs.ts";
import { againKey } from "./store/messages.ts";
import type { Tie } from "./store/ties.ts";

interface ChangingOptions {
  /** Has what was kept given to its thread. */
  readonly stir: Effect.Effect<void>;
}

/** Whether nothing came from there since, and the agent is at it still, whatever it said meanwhile, or never answered it. */
const isOpen = ({ awaited, reached, paid }: Tie, sentAs: string): boolean =>
  awaited === null ? reached === sentAs && paid !== sentAs : awaited === sentAs;

/** Fails if it could not be done, so that the service sends it again. */
const accepted = <E>(change: Effect.Effect<void, E>) =>
  change.pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("A message was changed, and Loft did not take that", { error: cause }),
    ),
    // BOUNDARY: The chat service must retry any edit whose transaction did not finish, including a store defect.
    Effect.catchCause(() => Effect.fail(new NotAccepted({}))),
  );

/**
 * What becomes of a message that its writer has changed or deleted. Until its agent has it, only the new one was ever
 * there. After that the agent cannot forget what it read: it hears the new words as another message if it is at that
 * one still or never answered it, and else with whatever comes next.
 */
export const makeChanging = Effect.fn("makeChanging")(function* ({ stir }: ChangingOptions) {
  const store = yield* ChatStore;
  const work = yield* Work;
  const atomically = yield* makeAtomically();

  const placed = (connection: ChatConnection, { message }: MessageCreated) =>
    Effect.gen(function* () {
      const said = yield* ask(store.marks.saidIn(connection.id, ChatThread.toString(message.thread), message.id));
      const tie = said === undefined ? undefined : yield* ask(store.ties.get(said.tieId));
      return said === undefined || tie === undefined ? undefined : { tie, heardId: said.heardId };
    });

  const changed = Effect.fnUntraced(function* (connection: ChatConnection, event: MessageCreated, at: string) {
    const key = dedupeKey(event);
    if (yield* ask(store.messages.reword(connection.id, key, event))) {
      return;
    }
    // Of any other, nothing was for an agent. What a channel says is read there once its time has come.
    const its = yield* placed(connection, event);
    if (its === undefined) {
      return;
    }
    const { tie, heardId } = its;
    // Its words are what was spoken, which nobody can change, and not what may stand below that.
    if ((connection.spokenIn?.(event.message) ?? []).length > 0) {
      return;
    }
    const { text } = yield* saidIn(connection, event.message);
    if (text === "" || (yield* work.reword(tie.threadId, keyOf(tie.id, heardId), text))) {
      return;
    }
    if (isOpen(tie, sentAsOf(tie.id, heardId))) {
      yield* ask(store.messages.keep(connection.id, againKey(key, at), event, tie.id));
      yield* stir;
      return;
    }
    yield* ask(store.marks.changed(tie.id, heardId, text));
  });

  const deleted = Effect.fnUntraced(function* (connection: ChatConnection, event: MessageCreated) {
    const its = (yield* ask(store.messages.drop(connection.id, dedupeKey(event))))
      ? undefined
      : yield* placed(connection, event);
    if (its === undefined) {
      return;
    }
    const { tie, heardId } = its;
    // Together: a message that is awaited and not on its way any more counts as lost.
    yield* Effect.gen(function* () {
      if (yield* work.withdraw(tie.threadId, keyOf(tie.id, heardId))) {
        yield* store.ties.withdrawn(tie.id, sentAsOf(tie.id, heardId));
      }
    }).pipe(atomically, orDieAway);
  });

  return (connection: ChatConnection): Pick<ChatChanges["Service"], "changed" | "deleted"> => ({
    changed: (event, at) => accepted(changed(connection, event, at)),
    deleted: (event) => accepted(deleted(connection, event)),
  });
});
