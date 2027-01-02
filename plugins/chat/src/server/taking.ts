import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import type { ThreadId } from "@loft/domain/Thread";
import { Rejected } from "@loft/domain/error";
import { keepLooking } from "@loft/utils/keepLooking";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import type { ConnectionId } from "../contract/Chat.ts";
import { makeTellingAway } from "./away.ts";
import { ChatStore } from "./ChatStore.ts";
import type { HeardMessage } from "./store/messages.ts";
import type { StoredOwner } from "./store/owners.ts";
import type { TieId } from "./store/ties.ts";
import type { Decided, Deciding } from "./deciding.ts";
import { saidIn } from "./earlier.ts";
import { makeBringing } from "./bringing.ts";
import { makeOpenTies } from "./openTies.ts";
import { makeTellingOthers } from "./others.ts";
import { lineAnswered, noteLine, ofLoft } from "./ownLines.ts";
import { makePlacing } from "./placing.ts";
import { isPointing, MOST_IN_CHANNEL, pointedAt } from "./pointing.ts";
import { sentAsOf } from "./sentAs.ts";
import { IN_ROW_WITHIN, makeTurnedAway, MOST_IN_ROW } from "./turnedAway.ts";
import { makeWaited } from "./waited.ts";
import type { ChatConnection } from "../contract/Connections.ts";

const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";
const MOST_TRIES = 6;

const GONE = "The thread that a rule names for it is gone: see “Chats” in its settings.";

interface TakingOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly deciding: Deciding;
  /** Has answers told, once there is something to answer. */
  readonly tell: Effect.Effect<void>;
}

/** Gives messages that were heard to their threads: each once, in the order in which they were written. */
export const makeTaking = Effect.fn("makeTaking")(function* ({ connections, deciding, tell }: TakingOptions) {
  const store = yield* ChatStore;
  const atomically = yield* makeAtomically();
  const { contentOf, quotesOf, above, endOf, bring } = yield* makeBringing();
  const placing = yield* makePlacing();
  const { isThere, openTieAt, wholeTieAt, openedAt, threadOf } = yield* makeOpenTies();
  const { waitedIn } = yield* makeWaited();
  const tellOwner = yield* makeTurnedAway();
  const tellOthers = yield* makeTellingOthers();
  const tellAway = yield* makeTellingAway();
  const stirred = yield* Queue.sliding<void>(1);

  /** What waits in the channel for its time, if that goes to the same thread. It goes in with the message then. */
  const waitingWith = Effect.fnUntraced(
    function* (
      connection: ChatConnection,
      message: ChatMessage,
      { isDirect, channel, settled }: Decided,
      { into, place }: { readonly into: ThreadId | null; readonly place: string },
    ) {
      const { id, adapter } = connection;
      if (isDirect || settled.goesTo.value === "inbox" || !adapter.descriptor.capabilities.has("history")) {
        return undefined;
      }
      const at = ChatThread.toString(channel);
      const bundle = yield* ask(store.bundles.at(id, at));
      if (bundle === undefined) {
        return undefined;
      }
      const { hears, goesTo } = (yield* deciding.channelRules(connection, channel)).settled;
      if (typeof hears.value !== "object") {
        return undefined;
      }
      const its = yield* threadOf(id, at, goesTo.value);
      // Neither has one yet where the message begins that of the channel.
      if (its !== into || (into === null && place !== at)) {
        return undefined;
      }
      return { bundle, minutes: hears.value.minutes, ...(yield* waitedIn(connection, bundle, message)) };
    },
    Effect.catchTag("ChatError", (error) =>
      Effect.as(Effect.logWarning("What waited in a channel did not go in with a message", { error }), undefined),
    ),
  );

  /** What is to be known before it is given to a thread. It asks the service, so it is no part of the transaction. */
  const lookAt = Effect.fnUntraced(function* (
    connection: ChatConnection,
    event: HeardMessage["event"],
    decided: Decided,
  ) {
    const { isDirect, isOwner, channel, settled } = decided;
    const { message, kind } = event;
    const goesTo = settled.goesTo.value;
    const ruled = typeof goesTo === "object" ? goesTo.threadId : null;
    // What was said in a channel is answered below it, and what is said there goes on with the same thread.
    // The channel itself may be tied too, for what is heard there in bundles.
    const isBegun = kind === "channel" && (goesTo === "newThread" || ruled !== null);
    const [here, channelAt] = [ChatThread.toString(message.thread), ChatThread.toString(channel)];
    const isChain = connection.groups?.isChain(message.thread);
    const isPart = here !== channelAt && isChain !== false;
    // A topic is a conversation of its own, as a channel is.
    const isTopic = here !== channelAt && !isPart;
    const own = isBegun
      ? undefined
      : isPart || goesTo === "newThread"
        ? yield* openTieAt(connection.id, here)
        : yield* wholeTieAt(connection.id, here, goesTo);
    // An answer to what a thread wrote there first is for that one, whatever the rules say of all else.
    const opened = kind === "channel" || own !== undefined ? undefined : yield* openedAt(connection.id, here);
    // Where all of a channel is one conversation, an answer is a part of that, unless another thread has what it answers.
    const isOfOne = own === undefined && opened === undefined && goesTo === "placeThread";
    // In a group it is answered in the group itself, and else below what it answers.
    const isOfGroup = isOfOne && isChain === true;
    const isOfChannel = isOfOne && !isOfGroup && !isDirect && !isTopic;
    const tied = isOfGroup ? yield* wholeTieAt(connection.id, channelAt, goesTo) : own;
    const itsThread = isOfChannel
      ? ((yield* threadOf(connection.id, channelAt, goesTo)) ??
        (yield* wholeTieAt(connection.id, here, goesTo))?.threadId)
      : undefined;
    const chosen = opened ?? ruled ?? itsThread ?? null;
    const into = tied?.threadId ?? chosen;
    const projectId = settled.project.value ?? (yield* ask(placing.ownProject(connection)));
    const to: SpeechPlace =
      into !== null
        ? { _tag: "Thread", threadId: into }
        : projectId === undefined
          ? { _tag: "Zone", zoneId: connection.zoneId }
          : { _tag: "Project", projectId };
    const content = yield* contentOf(connection, message, to);
    // Before a message is brought down there.
    const from =
      tied === undefined && chosen !== null
        ? yield* endOf(chosen).pipe(
            Effect.catchTag("NotFound", () => new Rejected({ reason: { _tag: "Invalid" }, detail: GONE })),
          )
        : null;
    const thread = isBegun
      ? yield* connection.adapter.startThread(message.thread, message.id)
      : isOfGroup
        ? channel
        : message.thread;
    const line =
      isDirect && isOwner
        ? yield* lineAnswered(
            store,
            connection,
            message,
            kind === "thread" && tied === undefined && opened === undefined,
          )
        : undefined;
    const isBare = isPointing(message, content, isDirect);
    const place = ChatThread.toString(thread);
    const waited = yield* waitingWith(connection, message, decided, { into, place });
    const { messages: stood, isCut } =
      line === undefined && ((kind === "thread" && !isDirect) || isBare)
        ? yield* above(
            connection,
            message,
            tied?.lastId,
            undefined,
            kind === "thread" ? undefined : MOST_IN_CHANNEL,
          ).pipe(
            Effect.tapError((error) => Effect.logWarning("What stood above a message was not read", { error })),
            Effect.orElseSucceed(() => ({ messages: [], isCut: false })),
          )
        : { messages: [], isCut: false };
    const all = new Map([...stood, ...(waited?.said ?? [])].map((one) => [one.id, one]));
    const told =
      into === null || all.size === 0
        ? new Set<string>()
        : yield* ask(
            store.marks.toldIn({ connectionId: connection.id, channel: ChatThread.toString(channel), threadId: into }, [
              ...all.keys(),
            ]),
          );
    // What it answers is quoted once more, or nobody would know which one that is.
    const fresh = [...all.values()]
      .filter(({ id }) => !told.has(id) || id === message.replyTo?.messageId)
      .toSorted((one, other) => DateTime.toEpochMillis(other.timestamp) - DateTime.toEpochMillis(one.timestamp));
    const before =
      line === undefined
        ? yield* quotesOf(connection, fresh, {
            others: message.attachments,
            isCut: isCut || waited?.isCut === true,
          })
        : [{ writer: ofLoft(connection), text: line.words, messageId: line.messageId }];
    const isTaken = waited?.said.some(({ id }) => !told.has(id)) === true;
    return {
      ...(isBare
        ? yield* pointedAt(connection, message, before, (its, target) => contentOf(its, target, to))
        : { content, before, title: undefined }),
      chosen,
      isOpened: opened !== undefined,
      /** All of the channel is to go on where this message goes. */
      isOfChannel,
      isOfLine: line !== undefined,
      tied,
      from,
      place,
      /** The bundle whose messages are among those above it. */
      waited: isTaken ? waited : undefined,
    };
  });
  /** One that its thread had goes there again, with its words alone: all else of it is there. Nothing if the thread is gone or put aside. */
  const lookAgain = Effect.fnUntraced(function* (connection: ChatConnection, { event }: HeardMessage, id: TieId) {
    const tie = yield* ask(store.ties.get(id));
    const tied = tie === undefined ? undefined : yield* openTieAt(connection.id, tie.place);
    if (tied?.id !== id) {
      return undefined;
    }
    const { text, forwarded } = yield* saidIn(connection, event.message);
    const content = { text, attachmentIds: [], ...forwarded };
    return {
      content,
      chosen: null,
      isOpened: false,
      isOfChannel: false,
      isOfLine: false,
      tied,
      from: null,
      place: tied.place,
      before: [],
      title: undefined,
      waited: undefined,
    };
  });
  type Looked = Effect.Success<ReturnType<typeof lookAt>>;

  /** Answers whether there is something to answer now, or that it has to be looked at anew. */
  const give = Effect.fnUntraced(
    function* (
      connection: ChatConnection,
      heard: HeardMessage,
      owner: StoredOwner,
      decided: Decided,
      { content, title, chosen, isOpened, isOfChannel, isOfLine, tied, from, place, before, waited }: Looked,
    ) {
      const {
        id,
        event: { message },
      } = heard;
      if (content.text === "" && content.attachmentIds.length === 0) {
        yield* store.messages.done(id);
        return false;
      }
      if (!(yield* store.messages.lock(heard))) {
        return false;
      }
      // It is another one by now, or none: what was decided does not hold, and is decided again with the next look.
      if ((yield* store.owners.of(connection.id))?.userId !== owner.userId) {
        return false;
      }
      // Its time has come meanwhile, or another message has taken it.
      if (waited !== undefined && !(yield* store.bundles.goesWith(waited.bundle, message, waited.minutes))) {
        return "again" as const;
      }
      yield* store.messages.done(id);
      const { isDirect, isOwner, channel, settled } = decided;
      const { inboxId: kept } = yield* store.workspaces.lock(connection.id);
      const inboxId = kept !== null && (yield* isThere(kept)) ? kept : null;
      const isForInbox = !isOpened && settled.goesTo.value === "inbox";
      // Whoever was the owner before does not go on in the thread that is the owner's own.
      const mayStay = isOwner || !isDirect || tied?.threadId !== inboxId;
      const spot = yield* placing.spotFor(connection, place, {
        tied: mayStay ? tied : undefined,
        threadId: isForInbox ? inboxId : chosen,
        decided,
      });
      const threadId = yield* bring({
        connection,
        decided,
        message,
        content,
        title,
        before,
        id,
        tie: spot,
        isEdited: heard.again !== null,
        to: { projectId: spot.projectId, ...(spot.threadId === null ? {} : { threadId: spot.threadId }) },
        from,
      });
      // Below what a thread has sent there, it is known what is meant.
      if (isOwner && place === owner.direct) {
        yield* tellOthers(connection, place, threadId, id);
      }
      // What another thread has sent there is not about them.
      if (isOwner && !isOpened && (place === owner.direct || isOfLine)) {
        yield* tellAway(connection, threadId, id);
      }
      if (spot.threadId === null && isForInbox) {
        yield* store.workspaces.setInbox(connection.id, threadId);
      }
      yield* placing.tie(spot, { threadId, channel: ChatThread.toString(channel) }, message);
      if (isOfChannel && place !== ChatThread.toString(channel)) {
        yield* store.openings.add(connection.id, ChatThread.toString(channel), threadId);
      }
      yield* store.ties.awaits(spot.id, sentAsOf(spot.id, id), message);
      return true;
    },
    atomically,
    orDieAway,
  );

  const takeAsItIs = Effect.fnUntraced(function* (connection: ChatConnection, heard: HeardMessage) {
    const { id, event } = heard;
    const owner = yield* ask(store.owners.of(connection.id));
    if (owner === undefined) {
      yield* ask(store.messages.done(id));
      return false;
    }
    const decided = yield* deciding.decide(connection, event, owner);
    yield* deciding.remember(connection, decided);
    if (decided.settled.may.value === "nothing") {
      yield* decided.isOwner ? Effect.void : tellOwner(connection, owner, decided.somebody, event, decided.called.name);
      yield* ask(store.messages.done(id));
      return false;
    }
    const { isOwner, somebody, channel, called } = decided;
    if (!isOwner && somebody.known.isBot === true) {
      const since = (yield* Clock.currentTimeMillis) - IN_ROW_WITHIN;
      if (yield* ask(store.marks.areOfBots(connection.id, ChatThread.toString(channel), MOST_IN_ROW, since))) {
        yield* tellOwner(connection, owner, somebody, event, called.name, true);
        yield* ask(store.messages.done(id));
        return false;
      }
    }
    const looked = yield* heard.again === null
      ? lookAt(connection, event, decided)
      : lookAgain(connection, heard, heard.again);
    if (looked === undefined) {
      yield* ask(store.messages.done(id));
      return false;
    }
    return yield* give(connection, heard, owner, decided, looked);
  });
  const take = (connection: ChatConnection, heard: HeardMessage) =>
    takeAsItIs(connection, heard).pipe(
      Effect.repeat({ while: (came) => came === "again" }),
      Effect.flatMap((isToTell) => (isToTell ? tell : Effect.void)),
    );

  /** Says why it was not taken where the answer would be, as the person waits for one. */
  const refuse = Effect.fnUntraced(function* (connection: ChatConnection, { id, event }: HeardMessage, why: string) {
    const { adapter } = connection;
    const markdown = `Loft did not take this message. ${why}`;
    yield* ask(store.messages.done(id));
    const { message, kind } = event;
    const below =
      kind === "channel"
        ? Effect.orElseSucceed(adapter.startThread(message.thread, message.id), () => message.thread)
        : Effect.succeed(message.thread);
    yield* Effect.ignore(
      Effect.flatMap(below, (thread) =>
        Effect.tap(adapter.post(thread, { markdown }), (posted) =>
          noteLine(store, connection, ChatThread.toString(thread), { messageId: posted.id, words: markdown }),
        ),
      ),
    );
  });
  const again = (message: HeardMessage) => ask(store.messages.later(message.id, 5 * 2 ** message.tries));

  const takeOne = (connection: ChatConnection, message: HeardMessage) =>
    take(connection, message).pipe(
      Effect.catchTags({
        Rejected: ({ detail }) => refuse(connection, message, detail),
        NotFound: () => refuse(connection, message, "Its thread is gone. Write it again to begin a new one."),
        ChatError: (error) =>
          Effect.andThen(
            Effect.logWarning("A message from a chat was not taken yet", { error }),
            message.tries < MOST_TRIES
              ? again(message)
              : refuse(connection, message, "The chat did not say what is in it."),
          ),
      }),
      Effect.catchDefect((defect) =>
        Effect.andThen(
          Effect.logError("A message from a chat was not taken", { table: "messages", row: message.id, defect }),
          message.tries < MOST_TRIES
            ? again(message)
            : refuse(connection, message, "Something broke. The log of the server says what."),
        ),
      ),
    );

  const round = Effect.gen(function* () {
    const there = new Map<ConnectionId, ChatConnection>((yield* connections).map((one) => [one.id, one]));
    const waiting = yield* ask(store.messages.waiting);
    yield* Effect.forEach(
      there.values(),
      (connection) =>
        Effect.forEach(
          waiting.filter(({ connectionId }) => connectionId === connection.id),
          (message) => takeOne(connection, message),
          { discard: true },
        ),
      { concurrency: "unbounded", discard: true },
    );
    const next = (yield* ask(store.messages.nextAt)) ?? Infinity;
    return 1 + Math.min(LOOK_AGAIN, Math.max(0, next - (yield* Clock.currentTimeMillis)));
  });

  return {
    stir: Effect.asVoid(Queue.offer(stirred, undefined)),
    work: Effect.andThen(
      throughOutages(
        ask(
          Effect.all(
            [store.messages.forgetOld, store.written.forgetOld, store.marks.forgetOld, store.lines.forgetOld],
            { discard: true },
          ),
        ),
      ),
      keepLooking({
        round,
        news: Queue.take(stirred),
        broken: "Messages from chats were not looked for",
        afterBroken: AFTER_FAILURE,
      }),
    ),
  };
});
