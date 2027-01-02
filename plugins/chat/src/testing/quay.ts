import type { ZoneId } from "@loft/domain/Zone";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { Forwarded } from "@loft/domain/Who";
import { Registry } from "effect/chat/ChatAdapter";
import type { ChatAdapter, File } from "effect/chat/ChatAdapter";
import { ChatError, InvalidRequest, PlatformUnavailable } from "effect/chat/ChatError";
import type { ChatHandler, NotAccepted } from "effect/chat/ChatHandler";
import type { Handler } from "effect/chat/ChatInteraction";
import type { ChatEvent, MessageCreated } from "effect/chat/ChatEvent";
import * as ChatTest from "effect/chat/ChatTest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { ConnectionId } from "../contract/Chat.ts";
import { ChatChanges } from "../contract/Connections.ts";
import type { ChatConnection, ChatGroup } from "../contract/Connections.ts";
import { keepSaying } from "../contract/WorkSign.ts";
import type { AtWork } from "../contract/WorkSign.ts";

/** The account of the person who uses Loft, once it is linked. */
export const ME = "u-me";
export const ANNA = "u-anna";
/** Let in to some places only. */
export const GUEST = "u-guest";
/** A program with an account of its own. */
export const CI = "u-ci";
export const ROBIN = "u-robin";
const NAMES: Readonly<Record<string, string>> = {
  [ME]: "Mira",
  [ANNA]: "Anna",
  [GUEST]: "Gil",
  [ROBIN]: "Robin",
  [CI]: "Pier CI",
};
/** A file that somebody has said, and not only sent. */
export const SPOKEN = "voice.ogg";
export const QUAY = ConnectionId.make("quay:harbour");

/** What the service shows of an agent is there so long after it was sent. */
const LANDS_AFTER = "50 millis";
type Came =
  | (AtWork & { readonly _tag: "Sign"; readonly canStop: boolean })
  | { readonly _tag: "Message"; readonly text: string };
/** As it numbers all that is said there. */
const nthOf = ({ id }: { readonly id: string }) => Number(id.replace(/\D/g, ""));
/** What a message is called from the time before its group got another ID. */
export const beforeNow = (id: string) => `before-${id}`;
/** All that can be put on a message there. */
const KINDS = ["👍", "🎉"];
const CONNECTED: ConnectionStatus = { state: { _tag: "Well" }, facts: [] };

export interface QuayOptions {
  /** Whether others can bring the bot into groups there. */
  readonly hasGroups?: boolean;
  /** Whether a message can be a reply to another one. */
  readonly hasReplies?: boolean;
  /** Another one beside `quay`. */
  readonly platform?: string;
  /** How long it takes to make the place below a message. */
  readonly opensWithin?: Duration.Input;
}

/**
 * A service that nobody has, with one workspace: the chat of `effect/chat` for tests, as a connection of a real service
 * would be. It outlives the servers that hear it.
 */
export const makeQuay = Effect.fn("makeQuay")(function* ({
  hasGroups = false,
  hasReplies = false,
  platform = "quay",
  opensWithin = "10 millis",
}: QuayOptions = {}) {
  const services = yield* Layer.build(
    ChatTest.layer({
      platform,
      // As a service has it that shows no answer while it is written, but by editing it.
      capabilities: [
        "edit",
        "delete",
        "fetchMessage",
        "history",
        "download",
        "files",
        "startThread",
        "getThread",
        "opener",
        "getUser",
        "buttons",
        ...(hasReplies ? (["replyTo"] as const) : []),
      ],
    }),
  );
  const chat = Context.get(services, ChatTest.ChatTest);
  const whole = yield* Effect.orDie(Context.get(services, Registry).get(platform));
  let isAway = false;
  /** How many edits did not get there. */
  let missed = 0;
  /** Whether it takes nothing that is new, now or later, as for a bot that was thrown out. */
  let isClosed = false;
  /** It is away as soon as a message with these words is there. */
  let leavesAfter: string | undefined;
  /** Whether that one is never answered: whoever sent it does not know that it is there. */
  let isUnanswered = false;
  /** The next message with these words is on its way for so long. */
  let slow: { readonly words: string; readonly takes: Duration.Input; hasBegun: boolean } | undefined;
  const travels = (words: string) =>
    Effect.suspend(() => {
      if (slow === undefined || slow.hasBegun || !words.includes(slow.words)) {
        return Effect.void;
      }
      slow.hasBegun = true;
      return Effect.void.pipe(Effect.delay(slow.takes));
    });
  /** Nothing gets to the service while it is away. */
  const reached =
    <Args extends ReadonlyArray<unknown>, A>(op: string, act: (...args: Args) => Effect.Effect<A, ChatError>) =>
    (...args: Args) =>
      Effect.suspend(() =>
        isAway ? new ChatError({ platform, op, reason: new PlatformUnavailable({ retry: "retry" }) }) : act(...args),
      );
  const posted: ChatAdapter["post"] = (thread, content) =>
    isClosed
      ? Effect.fail(new ChatError({ platform, op: "post", reason: new InvalidRequest({ detail: "not_in_channel" }) }))
      : whole.post(thread, content);
  const names = new Map<string, string>();
  /** Messages that whoever sent them had not written. */
  const passedOn = new Map<string, Forwarded>();
  /** The places below messages of a channel. */
  const chains = new Map<string, ReadonlyArray<ChatThread.ChatThread>>();
  const opens = (channel: ChatThread.ChatThread, messageId: string) =>
    Effect.tap(whole.startThread(channel, messageId), (chain) =>
      Effect.sync(() => {
        const others = (chains.get(channel.id) ?? []).filter(({ id }) => id !== chain.id);
        chains.set(channel.id, [...others, chain]);
      }),
    );
  /** What whoever wrote it has deleted. */
  const deleted = new Set<string>();
  const adapter: ChatAdapter = {
    ...whole,
    history: (thread, options) => Stream.filter(whole.history(thread, options), ({ id }) => !deleted.has(id)),
    getThread: (thread) => Effect.map(whole.getThread(thread), (info) => ({ ...info, name: names.get(thread.id) })),
    post: (thread, content) =>
      Effect.tap(Effect.andThen(travels(content.markdown), reached("post", posted)(thread, content)), () =>
        Effect.suspend(() => {
          comes(thread.id, { _tag: "Message", text: content.markdown });
          const isLast = leavesAfter !== undefined && content.markdown.includes(leavesAfter);
          isAway ||= isLast;
          return isLast && isUnanswered ? Effect.never : Effect.void;
        }),
      ),
    edit: (thread, id, content) =>
      Effect.tap(reached("edit", whole.edit)(thread, id, content), () => Effect.sync(() => edited.add(id))).pipe(
        Effect.tapError(() => Effect.sync(() => (missed += 1))),
      ),
    delete: reached("delete", whole.delete),
    // Two servers can be at it at the same time.
    startThread: (thread, messageId) => Effect.delay(opens(thread, messageId), opensWithin),
  };
  const state = yield* SubscriptionRef.make(CONNECTED);
  /** Whoever alone sees a place beside the bot. */
  const alone = new Map<string, string>();
  const joined = yield* SubscriptionRef.make<ReadonlyArray<ChatGroup>>([]);
  /** The groups of which Loft has said last that they are allowed. */
  const allowed = new Set<string>();
  const hearing = new Set<Context.Context<ChatHandler | ChatChanges | Handler>>();
  /** What the service shows of an agent at work, by the place. */
  const signs = new Map<string, AtWork & { readonly canStop: boolean }>();
  /** What was shown and sent in each place, in that order: what is there for a moment only is missed by who looks. */
  const came = new Map<string, ReadonlyArray<Came>>();
  const comes = (place: string, what: Came) => came.set(place, [...(came.get(place) ?? []), what]);
  /** Messages that are not as they were sent. */
  const edited = new Set<string>();
  /** Whom writes may call, one after the other. */
  const notified: Array<string> = [];
  /** What the bot has put on messages. */
  const put = new Map<string, ReadonlySet<string>>();

  const connection = (inZone: ZoneId): ChatConnection => ({
    id: ConnectionId.make(`${platform}:harbour`),
    name: "harbour",
    serviceName: "Quay",
    zoneId: inZone,
    adapter,
    who: (id) =>
      Effect.succeed({
        known: {
          service: platform,
          place: "harbour",
          id,
          name: NAMES[id] ?? id,
          ...(id === CI ? { isBot: true } : {}),
        },
        kind: id === GUEST ? "guest" : id === CI ? "bot" : "member",
      }),
    // Also in a thread below one of the messages there.
    aloneWith: ({ id }) => Effect.sync(() => alone.get(id) ?? alone.get(id.split("/")[0] ?? "") ?? null),
    readable: ({ text }) => Effect.succeed(text.replaceAll("<@bot>", "").trim()),
    spokenIn: ({ attachments }) =>
      attachments.filter(({ name }) => name === SPOKEN).map(({ id }) => ({ fileId: id, seconds: 2 })),
    forwarded: ({ id, text }) => {
      const facts = passedOn.get(id);
      return Effect.succeed(facts === undefined ? undefined : { facts, text });
    },
    channels: Effect.sync(() => [...names].map(([id, name]) => ({ thread: ChatThread.make(platform, id), name }))),
    mention: ({ id }) => `<@${id}>`,
    notifying: (users) => (write) =>
      Effect.andThen(
        Effect.sync(() => void notified.push(...users)),
        write,
      ),
    people: {
      at: { service: platform, key: "harbour" },
      calledIn: (text) => Array.from(text.matchAll(/<@(u-[a-z]+)>/g), ([, id = ""]) => id),
    },
    reacting: Effect.succeed({
      kinds: KINDS.join(" "),
      set: reached("react", (_: ChatThread.ChatThread, id: string, { emoji, isBack }) =>
        Effect.suspend(() => {
          if (!KINDS.includes(emoji)) {
            return new ChatError({ platform, op: "react", reason: new InvalidRequest({ detail: "no_such_emoji" }) });
          }
          const others = [...(put.get(id) ?? [])].filter((one) => one !== emoji);
          put.set(id, new Set(isBack ? others : [...others, emoji]));
          return Effect.void;
        }),
      ),
    }),
    atWork: ({ id }) => ({
      hasAnswer: alone.has(id),
      show: (at, { canStop }) =>
        keepSaying({
          now: at,
          // As with a request, it gets there a moment later, also if whoever sent it waits no more.
          say: (what) =>
            Effect.sync(() => {
              comes(id, { _tag: "Sign", ...what, canStop });
              signs.set(id, { ...what, canStop });
            }).pipe(Effect.delay(LANDS_AFTER), Effect.forkDetach, Effect.flatMap(Fiber.join)),
          pace: "20 millis",
          lasts: "1 minute",
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => signs.delete(id)))),
    }),
    linkTo: ({ id }, messageId = "") => `https://quay.example/${id}/${messageId}`,
    listen: Effect.gen(function* () {
      const handlers = yield* Effect.context<ChatHandler | ChatChanges | Handler>();
      yield* Effect.acquireRelease(
        Effect.sync(() => hearing.add(handlers)),
        () => Effect.sync(() => hearing.delete(handlers)),
      );
      return yield* Effect.never;
    }),
    ...(hasGroups
      ? {
          groups: {
            joined: SubscriptionRef.changes(joined),
            allow: (thread, isAllowed) =>
              Effect.sync(() => (isAllowed ? allowed.add(thread.id) : allowed.delete(thread.id))),
            isChain: ({ id }) => id.includes("/"),
            talk: (group) =>
              Stream.unwrap(
                Effect.map(
                  Effect.forEach([group, ...(chains.get(group.id) ?? [])], chat.messages),
                  // The message that a chain begins with stands in the group too.
                  (all) =>
                    Stream.fromIterable(
                      new Map(
                        all
                          .toReversed()
                          .flat()
                          .map((one) => [one.id, one]),
                      ).values(),
                    ),
                ),
              ).pipe(
                Stream.filter(({ id }) => !deleted.has(id)),
                Stream.runCollect,
                Effect.map((all) => all.toSorted((one, other) => nthOf(other) - nthOf(one))),
                Stream.fromEffect,
                Stream.flatMap(Stream.fromIterable),
              ),
          },
        }
      : {}),
    status: SubscriptionRef.changes(state),
  });

  /** All servers that listen get it, as a service may send it to several. */
  const deliver = (event: ChatEvent) =>
    Effect.forEach([...hearing], (handlers) => Effect.provideContext(chat.deliver(event), handlers), {
      concurrency: "unbounded",
      discard: true,
    });

  const changing = (act: (changes: ChatChanges["Service"]) => Effect.Effect<void, NotAccepted>) =>
    Effect.forEach([...hearing], (handlers) => act(Context.get(handlers, ChatChanges)), { discard: true });

  return {
    chat,
    deliver,
    /** Whoever wrote a message gives it other words, and the service says so. */
    rewords: (event: ChatEvent, text: string, at = "1") =>
      event._tag === "MessageCreated"
        ? changing(({ changed }) =>
            changed({ ...event, message: { ...event.message, text } } satisfies MessageCreated, at),
          )
        : Effect.void,
    /** They delete it, and the service says so. */
    deletes: (event: ChatEvent) =>
      event._tag === "MessageCreated" ? changing(({ deleted: gone }) => gone(event)) : Effect.void,
    /** Somebody puts something on a message, or takes it back. */
    reacts: (
      thread: ChatThread.ChatThread,
      messageId: string,
      emoji: string,
      { by = ME, isBack = false }: { readonly by?: string; readonly isBack?: boolean } = {},
    ) =>
      deliver({ _tag: isBack ? "ReactionRemoved" : "ReactionAdded", thread, messageId, userId: by, emoji, raw: null }),
    notified: Effect.sync(() => [...notified]),
    /** What the bot has put on a message. */
    putOn: (messageId: string) => Effect.sync(() => [...(put.get(messageId) ?? [])]),
    /** What stands for it in a zone. */
    connection,
    isHeard: Effect.sync(() => hearing.size > 0),
    channel: chat.makeThread("channel"),
    /** One that has a name. */
    channelNamed: (name: string) =>
      Effect.tap(chat.makeThread("channel"), ({ id }) => Effect.sync(() => names.set(id, name))),
    direct: Effect.fnUntraced(function* (userId: string) {
      const thread = yield* chat.makeThread("direct");
      alone.set(thread.id, userId);
      return thread;
    }),
    /** Somebody brings the bot into a group, or takes it out. */
    joins: (thread: ChatThread.ChatThread, name: string) =>
      SubscriptionRef.update(joined, (all) => [...all, { thread, name }]),
    leaves: (thread: ChatThread.ChatThread) =>
      SubscriptionRef.update(joined, (all) => all.filter((one) => !ChatThread.equals(one.thread, thread))),
    /** The service gives a group another ID. Whoever hears that twice is told so twice. */
    movesTo: (from: ChatThread.ChatThread, to: ChatThread.ChatThread) =>
      Effect.andThen(
        changing(({ moved }) =>
          moved({
            from,
            to,
            placeNow: (place) => {
              const [channel, message] = place.id.split("/");
              return channel !== from.id
                ? place
                : message === undefined
                  ? to
                  : ChatThread.make(platform, `${to.id}/${beforeNow(message)}`);
            },
            below: (message) => ChatThread.make(platform, `${to.id}/${message}`),
            messageNow: beforeNow,
          }),
        ),
        SubscriptionRef.update(joined, (all) =>
          all.map((one) => (ChatThread.equals(one.thread, from) ? { ...one, thread: to } : one)),
        ),
      ),
    isAllowed: (thread: ChatThread.ChatThread) => Effect.sync(() => allowed.has(thread.id)),
    startThread: (channel: ChatThread.ChatThread, messageId: string) => Effect.orDie(opens(channel, messageId)),
    /** Whoever wrote a message deletes it. */
    takesBack: (messageId: string) => Effect.sync(() => deleted.add(messageId)),
    /** Somebody writes, and nobody hears it. */
    writes: (thread: ChatThread.ChatThread, text: string, authorId = ME) => chat.userPosts(thread, { text, authorId }),
    says: Effect.fnUntraced(function* (
      thread: ChatThread.ChatThread,
      text: string,
      {
        by = ME,
        answers,
        ...more
      }: {
        readonly by?: string;
        readonly mentionsSelf?: boolean;
        readonly isBot?: boolean;
        /** The message that this one is a reply to. */
        readonly answers?: string;
      } = {},
    ) {
      const event = yield* chat.userPosts(thread, {
        text,
        authorId: by,
        ...more,
        ...(answers === undefined ? {} : { replyTo: { messageId: answers } }),
      });
      yield* deliver(event);
      return event;
    }),
    /** Somebody sends files, with words of theirs. */
    sends: Effect.fnUntraced(function* (
      thread: ChatThread.ChatThread,
      text: string,
      files: string | ReadonlyArray<string>,
      by = ME,
    ) {
      const event = yield* chat.userPosts(thread, {
        text,
        authorId: by,
        files: [files].flat().map((name) => ({
          name,
          contentType: name.endsWith(".ogg") ? "audio/ogg" : name.endsWith(".png") ? "image/png" : "text/plain",
          content: new TextEncoder().encode("it"),
        })),
      });
      yield* deliver(event);
    }),
    /** The person passes on what somebody else wrote. */
    passesOn: Effect.fnUntraced(function* (
      thread: ChatThread.ChatThread,
      text: string,
      facts: Forwarded,
      files: ReadonlyArray<File> = [],
    ) {
      const event = yield* chat.userPosts(thread, { text, authorId: ME, files });
      if (event._tag === "MessageCreated") {
        passedOn.set(event.message.id, facts);
      }
      yield* deliver(event);
    }),
    press: Effect.fnUntraced(function* (messageId: string, id: string, userId = ME) {
      const click = yield* chat.click(messageId, id, { userId });
      yield* Effect.forEach([...hearing], (handlers) => Effect.provideContext(chat.interact(click), handlers), {
        discard: true,
      });
    }),
    /** What the service shows there of an agent at work; nothing if none is. */
    signIn: (thread: ChatThread.ChatThread) => Effect.sync(() => signs.get(thread.id)),
    /** A service may not take away a sign that comes after the message, so the order counts. */
    cameIn: (thread: ChatThread.ChatThread) => Effect.sync(() => came.get(thread.id) ?? []),
    /** Whether a message was changed after it was sent. */
    isEdited: (messageId: string) => Effect.sync(() => edited.has(messageId)),
    /** How many changes of a message were tried while it was away. */
    missedEdits: Effect.sync(() => missed),
    /** What stands in a place now, by whom, without what was deleted. */
    read: Effect.fnUntraced(function* (thread: ChatThread.ChatThread) {
      return (yield* chat.messages(thread)).map(({ id, author, text }) => ({ id, by: author.id, text }));
    }),
    /** Has the next message with these words take its time to get there. Answers with whether it is on its way. */
    slows: (words: string, takes: Duration.Input = "1 second") =>
      Effect.sync(() => {
        const mine = { words, takes, hasBegun: false };
        slow = mine;
        return Effect.sync(() => mine.hasBegun);
      }),
    away: (now: boolean) =>
      Effect.sync(() => {
        isAway = now;
        leavesAfter = undefined;
      }),
    closes: Effect.sync(() => {
      isClosed = true;
    }),
    leavesAfter: (words: string, { answers = true }: { readonly answers?: boolean } = {}) =>
      Effect.sync(() => {
        leavesAfter = words;
        isUnanswered = !answers;
      }),
    /** The connection is lost, and is there again. */
    reconnect: Effect.andThen(
      SubscriptionRef.set(state, { state: { _tag: "Busy", says: "Connecting" }, facts: [] }),
      SubscriptionRef.set(state, CONNECTED),
    ),
  };
});
export type Quay = Effect.Success<ReturnType<typeof makeQuay>>;
