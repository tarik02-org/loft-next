import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { Stored } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { Rejected } from "@loft/domain/error";
import { Threads } from "@loft/plugin/server/Threads";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as ChatEvent from "effect/chat/ChatEvent";
import type { ChatError } from "effect/chat/ChatError";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { ChatConnection } from "../contract/Connections.ts";
import { MOVED } from "../Moved.ts";
import type { Moved } from "../Moved.ts";
import { placeNamed } from "../names.ts";
import { makeBringing } from "./bringing.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Deciding } from "./deciding.ts";
import type { Quote } from "./earlier.ts";
import { makeHandable, refused } from "./handable.ts";
import type { Handed, HandedMessage, HandedPlace } from "./handable.ts";
import { sentAsOf } from "./sentAs.ts";
import { hasUnread, threadAt } from "./store/ties.ts";
import type { Tie, TieId } from "./store/ties.ts";

/** The tool that does it. */
export const HAND_ON_TOOL = "hand_on";

interface HandingOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly deciding: Deciding;
  /** Has answers told, once there is something to answer. */
  readonly tell: Effect.Effect<void>;
}

/** Where a place is to go on: in a thread that is begun for it, or in one that is there. */
export type Destination =
  | { readonly _tag: "New"; readonly projectId: ProjectId; readonly title: string }
  | { readonly _tag: "There"; readonly threadId: ThreadId };

/** What a call of an agent hands on: a place by its name there, or what the message with these words is about. */
export interface HandingCall {
  readonly threadId: ThreadId;
  readonly callId: CallId;
  readonly place: string;
  readonly message?: string | undefined;
}
/**
 * The ID of a call is the provider's, and some begin anew with each answer. So what is handed on belongs to it: that the
 * same was done says nothing of anything else.
 */
const keyOfCall = ({ threadId, callId, place, message }: HandingCall): string =>
  JsonText.of([threadId, callId, place, message ?? null]);

const FEW_BEFORE = 10;
const LONGEST_ABOUT = 80;

const meanwhile = ({ name }: Tie) => refused(`Something else has come from "${name}" meanwhile. Look at it first.`);

/** What goes to the other thread, and how: a place and one message of a channel differ in no more than this. */
interface Going {
  /** What the thread there begins with. */
  readonly event: ChatEvent.MessageCreated;
  readonly before: ReadonlyArray<Quote>;
  /** Where it goes on outside. */
  readonly place: Effect.Effect<string, ChatError>;
  /** Makes sure that it may still go, and says what Loft calls its tie and its message. Within a transaction. */
  readonly claim: (
    now: Tie,
    place: string,
  ) => Effect.Effect<{ readonly tieId: TieId; readonly last: string }, Rejected | SqlError>;
  readonly settle: (tieId: TieId, place: string, its: Pick<Tie, "threadId" | "name">) => Stored<void>;
}

/**
 * Gives places to other threads. The new thread gets the last message from there anew, as the word of who wrote it and by
 * their level, with what was said before it as quoted words. So nothing that the first agent knows from elsewhere goes
 * along, and nobody's message is more than it was.
 */
export const makeHanding = Effect.fn("makeHanding")(function* ({ connections, deciding, tell }: HandingOptions) {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  const atomically = yield* makeAtomically();
  const { contentOf, earlierThan, endOf, nameIn, bring } = yield* makeBringing();
  const handable = yield* makeHandable(connections);

  /** All of a place, with what stood above its last message and what the bot has said there. */
  const goingWithPlace = Effect.fnUntraced(function* ({ tie, connection, last }: HandedPlace) {
    const thread = threadAt(tie.place);
    const message = { ...(yield* connection.adapter.fetchMessage(thread, tie.lastId)), thread };
    const kind = (yield* connection.aloneWith(thread)) === null ? "thread" : "direct";
    return {
      event: { _tag: "MessageCreated", thread, kind, message, raw: null },
      before: yield* earlierThan(connection, message, undefined, (ids) =>
        ask(store.written.among(connection.id, tie.place, ids)),
      ),
      place: Effect.succeed(tie.place),
      claim: (now) => (now.lastId === tie.lastId ? Effect.succeed({ tieId: tie.id, last }) : meanwhile(tie)),
      settle: (tieId, _place, its) => store.ties.move(tieId, its),
    } satisfies Going;
  });

  /** What one message is about. All else there may be about something else. */
  const goingWithMessage = Effect.fnUntraced(function* ({ tie, connection, message, isDirect }: HandedMessage) {
    const { thread } = message;
    const kind = isDirect ? "direct" : "channel";
    const event: ChatEvent.MessageCreated = { _tag: "MessageCreated", thread, kind, message, raw: null };
    return {
      event,
      // What else the owner has written to the bot is for that alone.
      before: isDirect ? [] : yield* earlierThan(connection, message, undefined, undefined, FEW_BEFORE),
      place: Effect.map(connection.adapter.startThread(thread, message.id), ChatThread.toString),
      claim: Effect.fnUntraced(function* (_now, place) {
        if ((yield* store.ties.at(connection.id, place)) !== undefined) {
          return yield* refused("That message has a thread of its own already.");
        }
        return {
          tieId: yield* store.ties.newId,
          last: yield* store.messages.rowOf(connection.id, ChatEvent.dedupeKey(event), message),
        };
      }),
      settle: (tieId, place, its) =>
        store.ties.add(
          tieId,
          { connectionId: connection.id, place, channel: tie.channel, called: tie.called, ...its },
          message,
        ),
    } satisfies Going;
  });

  const goingWith = (handed: Handed): Effect.Effect<Going, ChatError> =>
    handed._tag === "Place" ? goingWithPlace(handed) : goingWithMessage(handed);

  /** A direct message starts a thread of its own by number, or answers one that wrote there. */
  const mayGo = Effect.fnUntraced(function* (
    handed: Handed,
    destination: Destination,
    { message }: Pick<HandingCall, "message">,
  ) {
    if (handed._tag === "Place" || !handed.isDirect) {
      return;
    }
    if (destination._tag === "New") {
      if (message === undefined) {
        return yield* refused(
          "Give the number of the person's direct message as `message` to start a new thread below it.",
        );
      }
      return;
    }

    const { connectionId, channel } = handed.tie;
    if (!(yield* ask(store.replies.hasSentTo(connectionId, channel, destination.threadId)))) {
      return yield* refused(
        "A direct message can only go to a conversation that has sent something there. To start a new thread, give `message` and `title` instead of `thread`.",
      );
    }
    if ((yield* threads.get(destination.threadId)).closedAt !== null) {
      return yield* refused("The person has settled that conversation, so nothing goes on there. Tell them so.");
    }
  });
  const show = (id: ThreadId, key: string, moved: Moved) =>
    threads.add(id, [{ key: `moved:${key}`, item: MOVED.make(moved) }], { wakes: false, remember: Effect.void });

  const handOn = Effect.fn("Chat.handOn")(function* (call: HandingCall, destination: Destination) {
    const { threadId: fromId } = call;
    const key = keyOfCall(call);
    const done = yield* ask(store.moves.by(key));
    if (done !== undefined) {
      return yield* threads.get(done.toId);
    }
    const handed = yield* handable(fromId, call.place, call.message);
    const { tie, connection, owner } = handed;
    if (destination._tag === "There" && destination.threadId === fromId) {
      return yield* refused("It goes to this conversation already.");
    }
    yield* mayGo(handed, destination, call);
    const { event, before, claim, settle, ...going } = yield* goingWith(handed);
    const { message } = event;
    const decided = yield* deciding.decide(connection, event, owner);
    const content = yield* contentOf(
      connection,
      message,
      destination._tag === "There"
        ? { _tag: "Thread", threadId: destination.threadId }
        : { _tag: "Project", projectId: destination.projectId },
    );
    if (decided.settled.may.value === "nothing") {
      return yield* refused("Whoever wrote there last may have nothing done now.");
    }
    const from = destination._tag === "There" ? yield* endOf(destination.threadId) : null;
    const old = yield* threads.get(fromId);
    const place = yield* going.place;
    const to = yield* Effect.gen(function* () {
      const now = yield* store.ties.lock(tie.id);
      if (now === undefined || now.threadId !== fromId) {
        return yield* meanwhile(tie);
      }
      const { tieId, last } = yield* claim(now, place);
      const there = destination._tag === "New" ? null : destination.threadId;
      const its = yield* nameIn(there, decided.called.wanted, tieId);
      const threadId = yield* bring({
        connection,
        decided,
        message,
        content,
        before,
        id: last,
        tie: { id: tieId, name: its, called: tie.called },
        ...(destination._tag === "New"
          ? { to: { projectId: destination.projectId }, title: destination.title }
          : {
              to: { projectId: (yield* threads.get(destination.threadId)).projectId, threadId: destination.threadId },
            }),
        from,
      });
      yield* settle(tieId, place, { threadId, name: its });
      yield* store.ties.awaits(tieId, sentAsOf(tieId, last), message);
      const move = yield* store.moves.add(key, {
        tieId,
        fromId,
        toId: threadId,
        name: tie.name,
        message: last,
        isWhole: handed._tag === "Place",
      });
      // It stands above the message, which its agent gets once all of this is stored.
      yield* show(threadId, move, {
        id: move,
        way: "came",
        called: tie.called,
        name: its,
        threadId: fromId,
        title: old.title,
      });
      const made = yield* threads.get(threadId);
      yield* show(fromId, move, {
        id: move,
        way: "handedOn",
        ...(handed._tag === "Place"
          ? {}
          : { about: Excerpt.start(Excerpt.line(content.text), LONGEST_ABOUT) || "A file" }),
        called: tie.called,
        name: tie.name,
        threadId,
        title: made.title,
      });
      return made;
    }).pipe(atomically, orDieAway);
    yield* tell;
    return to;
  });

  /** What was handed on last of a place comes back to where it was. */
  const takeBack = Effect.fn("Chat.takeBack")(function* (id: string) {
    const move = yield* ask(store.moves.get(id));
    if (move === undefined) {
      return yield* refused("The place or its thread is gone.");
    }
    if (!(yield* ask(store.moves.isLast(id)))) {
      return yield* refused("It has gone somewhere else since then.");
    }
    const { fromId, toId, tieId } = move;
    const [old, other] = [yield* threads.get(fromId), yield* threads.get(toId)];
    yield* Effect.gen(function* () {
      const now = yield* store.ties.lock(tieId);
      if (now === undefined || now.threadId !== toId) {
        return yield* refused("It has gone somewhere else since then.");
      }
      // What waits there is answered there: it would be lost on the way.
      if (hasUnread(now)) {
        return yield* refused(`A message from ${now.called} waits for the agent there. Take it back once it has that.`);
      }
      const { called } = now;
      const name = yield* nameIn(fromId, now.name, tieId);
      yield* store.ties.move(tieId, { threadId: fromId, name });
      yield* store.moves.setBack(id);
      yield* show(fromId, `${id}:back`, { id, way: "back", called, name, threadId: toId, title: other.title });
      yield* show(toId, `${id}:left`, { id, way: "left", called, name: now.name, threadId: fromId, title: old.title });
      return undefined;
    }).pipe(atomically, orDieAway);
    yield* tell;
  });

  return {
    handable,
    mayGo,
    /** Whether an agent speaks so of the chat that the owner has with the bot alone. */
    isOwners: Effect.fnUntraced(function* (threadId: ThreadId, name: string) {
      const tie = placeNamed(yield* ask(store.ties.ofThread(threadId)), name);
      return tie !== undefined && (yield* ask(store.owners.of(tie.connectionId)))?.direct === tie.place;
    }),
    handOn,
    /** Whether a call has handed on what it was to. */
    isDone: (call: HandingCall) => Effect.map(ask(store.moves.by(keyOfCall(call))), (move) => move !== undefined),
    takeBack,
  };
});
