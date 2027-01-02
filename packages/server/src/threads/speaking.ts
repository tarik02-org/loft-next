import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import { citedBelow, withCitations } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { flow } from "effect/Function";

import { History } from "../history/History.ts";
import { SpokenStore } from "../history/SpokenStore.ts";
import type { SpokenState } from "../history/SpokenStore.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";
import { titleOf } from "./threadTitles.ts";

/** With the words behind what was typed, and above what it quotes. */
const withWords = (text: string, words: string): string => {
  const { body, citations } = citedBelow(text);
  return withCitations([body.trim(), words].filter((part) => part !== "").join("\n\n"), citations);
};

const unwrittenOf = (state: SpokenState): Thread.Unwritten => (state._tag === "Failed" ? state : { _tag: "Writing" });

/** Messages that somebody spoke: each is on the page at once, and comes to the agent with its words. */
export const makeSpeaking = Effect.fn("makeSpeaking")(function* (retitle: Threads["Service"]["retitle"]) {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const spoken = yield* SpokenStore;
  const history = yield* History;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { meta, turn } = yield* makeOneThread();
  const { put } = yield* makePosting();

  const find = (id: Thread.ThreadId, messageId: string) =>
    Effect.map(ask(spoken.of(id)), (all) => all.find((one) => one.id === messageId));

  /** Hands over all that are written down, in the order in which they were said. One that failed is not waited for. */
  const handOver = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const all = yield* ask(spoken.of(id));
    const first = all.findIndex(({ state }) => state._tag === "Writing");
    let isAny = false;
    for (const { id: messageId, key, message, ceiling, state } of first === -1 ? all : all.slice(0, first)) {
      if (state._tag === "Written") {
        const item = { ...message, text: withWords(message.text, state.text) };
        const thread = yield* meta(id);
        yield* ask(spoken.remove(messageId));
        if ((yield* history.lastTurn(id)) === undefined) {
          // It was called so while nobody knew what it is about.
          const files = message.attachments ?? [];
          yield* retitle(id, { was: titleOf(message, files), is: titleOf(item, files) });
        }
        if (state.isHeld === true && thread.state !== "running") {
          yield* ask(inbox.addHeld(id, item, key ?? `spoken:${messageId}`, ceiling));
        } else {
          isAny = true;
          yield* put(thread, item, { source: "user", ceiling, ...(key === null ? {} : { key }) });
        }
      }
    }
    return isAny;
  });

  const unwritten = Effect.fn("Threads.unwritten")(function* (id: Thread.ThreadId) {
    return (yield* ask(spoken.of(id))).map(({ id: messageId, at, message, state }): Thread.WaitingMessage => ({
      id: messageId,
      at,
      content: message,
      unwritten: unwrittenOf(state),
    }));
  });

  const wrote: Threads["Service"]["wrote"] = Effect.fn("Threads.wrote")(function* (id, messageId, end, model) {
    yield* turn(id);
    const found = yield* find(id, messageId);
    if (found === undefined) {
      return yield* new NotFound({ entity: "Message", id: messageId });
    }
    const { state } = found;
    // Two servers may have tried it, and the person another model meanwhile: words count, and no failure but of this try.
    if (end._tag === "Failed" && (state._tag !== "Writing" || !Equal.equals(state.model, model))) {
      return false;
    }
    const isHeld = state._tag !== "Failed" && state.isHeld === true;
    yield* ask(spoken.set(messageId, end._tag === "Written" && isHeld ? { ...end, isHeld } : end));
    const isAny = yield* handOver(id);
    yield* ask(store.touch(id));
    return isAny;
  }, transaction);

  const writeAgain: Threads["Service"]["writeAgain"] = Effect.fn("Threads.writeAgain")(function* (
    id,
    messageId,
    model,
  ) {
    yield* turn(id);
    const found = yield* find(id, messageId);
    if (found === undefined) {
      return yield* new NotFound({ entity: "Message", id: messageId });
    }
    // Asked for twice, nobody pays for what the first one brings.
    if (found.state._tag === "Failed") {
      yield* ask(spoken.set(messageId, { _tag: "Writing", ...(model === undefined ? {} : { model }) }));
      yield* ask(store.touch(id));
    }
    return undefined;
  }, transaction);

  const holdSpoken: Threads["Service"]["holdSpoken"] = Effect.fn("Threads.holdSpoken")(function* (id) {
    yield* turn(id);
    for (const { id: messageId, state } of yield* ask(spoken.of(id))) {
      if (state._tag !== "Failed") {
        yield* ask(spoken.set(messageId, { ...state, isHeld: true }));
      }
    }
  }, transaction);

  const handOverSpoken: Threads["Service"]["handOverSpoken"] = Effect.fn("Threads.handOverSpoken")(
    (id) => Effect.andThen(turn(id), handOver(id)),
    transaction,
    // A thread that is gone has none.
    Effect.orElseSucceed(() => false),
  );

  /** Answers whether it was there. */
  const takeOutSpoken = Effect.fnUntraced(function* (id: Thread.ThreadId, messageId: string) {
    const found = yield* find(id, messageId);
    if (found === undefined) {
      return false;
    }
    yield* ask(spoken.remove(messageId));
    if (found.key !== null) {
      // Whoever sent it may not have heard that it came, and sends it again.
      yield* ask(inbox.withhold(id, found.key));
    }
    return true;
  });

  return { unwritten, wrote, writeAgain, holdSpoken, handOverSpoken, takeOutSpoken };
});
