import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { Forwarded, Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { Opening } from "@loft/plugin/Opening";
import type { PeoplePlace } from "@loft/plugin/server/People";
import type { ChatAdapter, File } from "effect/chat/ChatAdapter";
import type { ChatError } from "effect/chat/ChatError";
import type { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatHandler, NotAccepted } from "effect/chat/ChatHandler";
import type { Handler } from "effect/chat/ChatInteraction";
import type { ChatMessage } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { ChatPerson, ConnectionId } from "./Chat.ts";
import type { WorkSign } from "./WorkSign.ts";

export interface ChatGroup {
  readonly thread: ChatThread;
  /** For people: `Family`. */
  readonly name: string;
}

/** Groups that anybody can bring the bot into. It is silent in each until the person has said whom it listens to there. */
export interface ChatGroups {
  /** Those that it is in now, and whenever that changes. */
  readonly joined: Stream.Stream<ReadonlyArray<ChatGroup>>;
  /** Whether the person has said that. Nothing of what is said in a group may be kept before. */
  readonly allow: (thread: ChatThread, isAllowed: boolean) => Effect.Effect<void>;
  /** Whether a place is only a chain of answers, which people there see as a part of the group. A topic is none. */
  readonly isChain: (thread: ChatThread) => boolean;
  /** All that was said in a group and in its chains, the last one first, each with the thread that it stands in. */
  readonly talk: (group: ChatThread) => Stream.Stream<ChatMessage, ChatError>;
}

/** A message within another one, which somebody passes on with that. */
export interface PassedOn {
  readonly facts: Forwarded;
  /** Its words alone, as Markdown for an agent. */
  readonly text: string;
  /** Its files, where the service does not count them among those of the message that it is in. */
  readonly files?: ChatMessage["attachments"];
}

/** By which a bot puts reactions on messages. */
export interface Reacting {
  /** Which there are, for an agent: `Any emoji`. */
  readonly kinds: string;
  /**
   * Puts one there, or takes the bot's own away. It is done too where that was so already, and refused for good where the
   * service does not have such a one, or not there.
   */
  readonly set: (
    thread: ChatThread,
    messageId: string,
    reaction: { readonly emoji: string; readonly isBack: boolean },
  ) => Effect.Effect<void, ChatError>;
}

/** A channel that has another ID in its service, with all that was in it. */
export interface MovedChannel {
  readonly from: ChatThread;
  readonly to: ChatThread;
  /** Where a place in the old one is now. Any other stays where it is. */
  readonly placeNow: (place: ChatThread) => ChatThread;
  /** The place below a message of the new one. */
  readonly below: (messageId: string) => ChatThread;
  /** What a message from before is called from now on: as none is that is still to come. */
  readonly messageNow: (id: string) => string;
}

/**
 * What `effect/chat` has no events for: what becomes of messages and of channels later on. They are heard as all else is.
 */
export class ChatChanges extends Context.Service<
  ChatChanges,
  {
    /** With its new words, and when that was, by the service: another time is another change. */
    readonly changed: (event: MessageCreated, at: string) => Effect.Effect<void, NotAccepted>;
    /** As it was. */
    readonly deleted: (event: MessageCreated) => Effect.Effect<void, NotAccepted>;
    /** The channels that something is known of: a rule, a name or a thread. */
    readonly channels: Effect.Effect<ReadonlyArray<ChatThread>, NotAccepted>;
    /** It goes on by its new ID with the rules, the thread and all else that it had. It may come again. */
    readonly moved: (channel: MovedChannel) => Effect.Effect<void, NotAccepted>;
  }
>()("chat/ChatChanges") {}

/** A bot in one workspace of a service, as the plugin of that service has it. */
export interface ChatConnection {
  readonly id: ConnectionId;
  /** The workspace, for people: `acme`. */
  readonly name: string;
  /** For people: `Slack`. */
  readonly serviceName: string;
  /** What is begun from there is in this zone. */
  readonly zoneId: ZoneId;
  /** Loft gives each connection a `Registry` of its own, as that has only one adapter for all workspaces of a service. */
  readonly adapter: ChatAdapter;
  /**
   * Who somebody is there now. It is asked for each message and each press, so what does not change with every one is
   * kept for a while. It fails if the service does not say it: then nobody does anything for them.
   */
  readonly who: (userId: string) => Effect.Effect<ChatPerson, ChatError>;
  /** The person who alone sees a place beside the bot; `null` where anybody else does, as in a direct chat of several. */
  readonly aloneWith: (thread: ChatThread) => Effect.Effect<string | null, ChatError>;
  /**
   * What a message says, as Markdown for an agent: signs of the service undone, people called by their names, and without
   * the mention of the bot itself.
   */
  readonly readable: (message: ChatMessage) => Effect.Effect<string, ChatError>;
  /** What somebody has said into the service with a message, by the IDs of its files, and no songs or such. */
  readonly spokenIn?: (message: ChatMessage) => ReadonlyArray<{ readonly fileId: string; readonly seconds: number }>;
  /** What whoever sent a message had only passed on; nothing of any other message. */
  readonly forwarded?: (message: ChatMessage) => Effect.Effect<PassedOn | undefined, ChatError>;
  /**
   * How a text there calls somebody, in Markdown for `adapter`: `<@U1>`. It is asked only for whoever may be called, and
   * notifies them once `notifying` lets it. Nothing for somebody who cannot be called.
   */
  readonly mention: (person: Known) => string | undefined;
  /**
   * Lets a write notify these people, and nobody else: without it, an adapter notifies nobody, whoever is named in the
   * text. In a direct chat a message notifies anyway.
   */
  readonly notifying: (
    userIds: ReadonlyArray<string>,
  ) => <A, E, R>(write: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** Has a write that answers a message show these words of it, where the service has that. It goes without if they are not in it. */
  readonly quoting?: (words: string) => <A, E, R>(write: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /**
   * Forwards a message to another place of the same connection, as that of who wrote it, and answers with the IDs of what
   * is there then: none if the service does not let this one be forwarded. Without it, Loft quotes the message there.
   */
  readonly forward?: (message: ChatMessage, to: ChatThread) => Effect.Effect<ReadonlyArray<string>, ChatError>;
  /** Which of these files go in one message, and in which order. Without it, as many as the service takes in one. */
  readonly together?: (files: ReadonlyArray<File>) => ReadonlyArray<ReadonlyArray<File>>;
  /** Where a person opens a place there, or a message in it; nothing if that has no address. */
  readonly linkTo: (thread: ChatThread, messageId?: string) => string | null;
  /** Opens a chat with the bot alone in which a person only has to send this code, where the service has such an address. */
  readonly linkWith?: (code: string) => string;
  /**
   * Hears the service, and hands on all that it hears, until it is interrupted. It connects again by itself, and says how
   * it does in `status`. For a service that comes by a webhook, it puts the two handlers where the webhook finds them, and
   * takes them away at the end.
   *
   * - An event may come twice, and to two servers: Loft knows it again. One that `ChatHandler` does not accept is not to
   *   be acknowledged, so that the service sends it again. It is accepted once it is stored, and not when it is done.
   * - It runs on every server that uses the database. Where the service lets only one hear, the others wait here to take
   *   over.
   * - A press goes to `ChatInteraction.handle`, which keeps the time that the service gives.
   */
  readonly listen: Effect.Effect<never, ChatError, ChatHandler | ChatChanges | Handler | Scope.Scope>;
  /** The channels that the bot is in, where the service says that; those of `groups` are known without it. */
  readonly channels?: Effect.Effect<ReadonlyArray<ChatGroup>, ChatError>;
  /** Only of a service where others can bring the bot into a group. */
  readonly groups?: ChatGroups;
  /** Where the service is a source of `People`, for links to them: what that knows it by, and whom a text calls. */
  readonly people?: {
    readonly at: Pick<PeoplePlace, "service" | "key">;
    readonly calledIn: (text: string) => ReadonlyArray<string>;
  };
  /** Nothing where the bot cannot do it now. */
  readonly reacting?: Effect.Effect<Reacting | undefined>;
  /** How the service itself shows in a place that the agent is at work; nothing where it has no way. */
  readonly atWork?: (thread: ChatThread) => WorkSign | undefined;
  /** How it does now, and whenever that changes. */
  readonly status: Stream.Stream<ConnectionStatus>;
}

/**
 * Where the plugins of services add their connections. They come and go as a person sets them up, so with `put`:
 *
 *     yield* Connections.put(connection); // until the scope closes
 */
export class Connections extends Opening<Connections, ChatConnection>()("chat/Connections") {}
