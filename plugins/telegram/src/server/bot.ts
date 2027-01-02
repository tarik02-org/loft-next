import type { ChatPerson } from "@loft/plugin-chat/contract/Chat";
import { ChatChanges } from "@loft/plugin-chat/contract/Connections";
import type { ChatConnection } from "@loft/plugin-chat/contract/Connections";
import * as UrlPath from "@loft/utils/UrlPath";
import { TelegramChatMigrated } from "@effect/chat-telegram/TelegramBotApi";
import * as TelegramChat from "@effect/chat-telegram/TelegramChat";
import { ChatHandler, NotAccepted } from "effect/chat/ChatHandler";
import * as ChatInteraction from "effect/chat/ChatInteraction";
import type { ChatThread } from "effect/chat/ChatThread";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { makeAdapter } from "./adapter.ts";
import { atWorkIn } from "./atWork.ts";
import type { StoredBot } from "./BotStore.ts";
import { albumsOf } from "./filing.ts";
import { forwardWith } from "./forwarding.ts";
import { makeGroups } from "./groups.ts";
import type { MovedGroup } from "./GroupStore.ts";
import { mentionOf } from "./mentions.ts";
import { MessageStore } from "./MessageStore.ts";
import { beforeId, chainAt, chatAt, isBasicGroup, isOfOne, linkTo, placeNow, placeOf } from "./places.ts";
import { Quote } from "./quoting.ts";
import { forwardedIn, knownOf, rawOf, readText, writerOf } from "./readable.ts";
import { makeTelegram, telegramWith } from "./telegram.ts";
import type { BotAccount } from "./telegram.ts";
import { reactingWith } from "./reacting.ts";
import { answeredIn, asSent, groupIn, messageIn, movedIn, placed, reactionsIn, stopIn } from "./updates.ts";
import type { Taken, Update } from "./updates.ts";

/** What became of a press that need not come again. */
const ACCEPTED = new Set(["accepted", "unhandled"]);
const isMigrated = Schema.is(TelegramChatMigrated);

/** Speaks as one bot of Telegram, until the scope closes. */
export const makeBot = Effect.fn("makeBot")(function* (bot: StoredBot) {
  const { accountId, username } = bot;
  const { current: telegram } = yield* makeTelegram(bot.token);
  const messages = (yield* MessageStore).of(bot);
  const groups = yield* makeGroups(bot.id);
  /** What the adapter can do does not depend on the token, which may not be there now. */
  const { adapter: shape } = yield* Effect.orDie(telegramWith(Redacted.make(`${accountId}:none`)));
  const isKept = (thread: ChatThread) => {
    const place = placeOf(thread);
    return place === undefined || isOfOne(place) ? Effect.succeed(true) : groups.isKept(place.chatId);
  };
  const adapter = makeAdapter({ shape: shape.descriptor, telegram, accountId, messages, isKept });
  /** As Telegram said it last. Whoever has the bot may give it another name. */
  let self = { accountId, username };

  const created = Effect.fnUntraced(function* (taken: Taken) {
    const { handle } = yield* ChatHandler;
    const event = messageIn(taken, self);
    if (event === undefined || event.message.author.isSelf) {
      return;
    }
    const { replyTo, thread } = event.message;
    const answered = replyTo === undefined ? undefined : yield* messages.placeOfMessage(thread, replyTo.messageId);
    const here = placed(event, answered);
    if (yield* isKept(thread)) {
      // Telegram may have told the bot nothing of the message that this one answers, and never will again.
      const target = answered === undefined ? answeredIn(event.message, self) : undefined;
      yield* target === undefined ? Effect.void : messages.keep(target);
      yield* messages.keep(here.message);
    }
    yield* handle(here);
  });

  /** Only one that Loft has kept was for it. The place of it does not change. */
  const edited = Effect.fnUntraced(function* (update: Update, raw: unknown) {
    const { edited_message: found } = update;
    const event = found === undefined ? undefined : messageIn({ updates: [update], raw: [asSent(raw)] }, self);
    if (event === undefined || event.message.author.isSelf) {
      return;
    }
    const thread = yield* messages.placeOfMessage(event.thread, event.message.id);
    if (thread === undefined) {
      return;
    }
    const kind = placeOf(thread)?.rootId === undefined ? event.kind : "thread";
    const { changed } = yield* ChatChanges;
    yield* messages.reword(thread, event.message.id, event.message.text);
    yield* changed({ ...event, kind, thread, message: { ...event.message, thread } }, String(found?.edit_date ?? 0));
  });

  /**
   * All of it may come again, and what was done is found nowhere by the old ID. The groups come last: chats of Loft forget
   * a group that is not among them any more.
   */
  const moved = Effect.fnUntraced(function* (group: MovedGroup) {
    const { moved: goesOn } = yield* ChatChanges;
    const { from, to } = group;
    yield* messages.move(group);
    yield* goesOn({
      from: chatAt(from),
      to: chatAt(to),
      placeNow: placeNow(from, to),
      below: (id) => chainAt(to, id),
      messageNow: beforeId,
    });
    yield* groups.hasMoved(group);
  });

  /** Nothing is written there. Telegram refuses to count who is in a group that has another ID, and says which. */
  const newIdOf = (chatId: string) =>
    Effect.flatMap(telegram, ({ api }) =>
      api.call("getChatMemberCount", { chat_id: Number(chatId) }, { retry: false }),
    ).pipe(
      Effect.as(undefined),
      Effect.catchTag("ChatError", ({ reason }) =>
        Effect.succeed(
          reason._tag === "NotFound" && isMigrated(reason.cause) ? placeOf(reason.cause.thread)?.chatId : undefined,
        ),
      ),
    );

  /** A press says in which chat it was, and not in which chain of it. */
  const pressed = Effect.fnUntraced(function* (raw: unknown) {
    const { chat } = yield* Effect.catchTag(telegram, "ChatError", () => new NotAccepted({}));
    const handler = yield* ChatInteraction.Handler;
    const outcome = yield* Effect.provideService(chat.receive(raw), ChatInteraction.Handler, {
      ...handler,
      click: (event) =>
        Effect.flatMap(messages.placeOfMessage(event.thread, event.messageId), (thread = event.thread) =>
          handler.click({ ...event, thread }),
        ),
    });
    return ACCEPTED.has(outcome) ? undefined : yield* new NotAccepted({});
  });

  const who = Effect.fnUntraced(function* (userId: string) {
    const raw = rawOf((yield* messages.lastBy(userId))?.raw);
    const { handle, name } = raw === undefined ? { name: undefined } : { handle: undefined, ...writerOf(raw) };
    // The ID of a group or a channel, in whose name several people may write.
    const isShared = userId.startsWith("-");
    const isBot = !isShared && raw?.from?.is_bot === true;
    // Nobody belongs to Telegram more than others, and a name there proves nothing.
    const person: ChatPerson = {
      known: { ...knownOf(userId, { handle, name }, isBot ? true : undefined), ...(isShared ? { isShared } : {}) },
      kind: isBot ? "bot" : "stranger",
    };
    return person;
  });

  const connection = {
    adapter,
    who,
    aloneWith: (thread) => {
      const place = placeOf(thread);
      return Effect.succeed(place !== undefined && isOfOne(place) ? place.chatId : null);
    },
    readable: ({ raw, text, thread }) => {
      const said = rawOf(raw);
      return Effect.succeed(said === undefined ? text : readText(said, self, placeOf(thread)?.rootId !== undefined));
    },
    spokenIn: ({ raw }) => {
      const voice = rawOf(raw)?.voice;
      return voice === undefined ? [] : [{ fileId: voice.file_id, seconds: voice.duration }];
    },
    forwarded: ({ raw }) => {
      const said = rawOf(raw);
      return Effect.succeed(said === undefined ? undefined : forwardedIn(said, self));
    },
    mention: mentionOf,
    together: albumsOf,
    notifying: (users) => TelegramChat.withPostOptions({ notify: { users } }),
    forward: Effect.fnUntraced(function* (message, to) {
      const ids = yield* Effect.flatMap(telegram, ({ api }) => forwardWith(api, message, to));
      const timestamp = yield* DateTime.now;
      const text = (yield* isKept(to)) ? message.text : "";
      // Else nobody would know what an answer to it is about.
      yield* Effect.forEach(
        ids,
        (id) =>
          messages.keep({
            id,
            thread: to,
            timestamp,
            author: { id: accountId, isBot: true, isSelf: true },
            text,
            mentions: [],
            attachments: [],
            raw: null,
          }),
        { discard: true },
      );
      return ids;
    }),
    quoting: (words) => Effect.provideService(Quote, words),
    linkTo,
    reacting: Effect.succeed(reactingWith(telegram)),
    atWork: (thread) => atWorkIn(telegram, thread),
    linkWith: (code) => UrlPath.make`https://t.me/${self.username}?start=${code}`,
    groups: {
      joined: groups.joined,
      isChain: (thread) => placeOf(thread)?.rootId !== undefined,
      talk: messages.talk,
      allow: (thread, isAllowed) => groups.allow(placeOf(thread)?.chatId ?? "", isAllowed),
    },
  } satisfies Partial<ChatConnection>;

  return {
    ...connection,
    /** Follows groups that have got another ID without Loft having taken it, as versions before this one did not. */
    findMoved: Effect.gen(function* () {
      const { channels } = yield* ChatChanges;
      const all = new Set([...(yield* channels).map(({ id }) => id), ...(yield* groups.ids)]);
      for (const from of [...all].filter(isBasicGroup)) {
        const to = yield* newIdOf(from);
        yield* to === undefined ? Effect.void : moved({ from, to });
      }
    }).pipe(Effect.catchTag("NotAccepted", () => Effect.void)),
    telegram,
    messages,
    isNow: (account: BotAccount) =>
      Effect.sync(() => {
        self = { accountId, username: account.username };
      }),
    /** Answers once it is taken for good. */
    take: Effect.fn("Telegram.take")(function* (taken: Taken) {
      for (const update of taken.updates) {
        const elsewhere = movedIn(update);
        yield* elsewhere === undefined ? Effect.void : moved(elsewhere);
        const group = groupIn(update);
        if (group !== undefined) {
          yield* group.isThere ? groups.isIn(group.chatId, group.name) : groups.hasLeft(group.chatId);
        }
      }
      const { handle } = yield* ChatHandler;
      yield* Effect.forEach(
        taken.updates.flatMap((update) => [...reactionsIn(update), stopIn(update) ?? []].flat()),
        handle,
        { discard: true },
      );
      yield* Effect.forEach(taken.updates, (update, index) => edited(update, taken.raw[index]), { discard: true });
      const isPress = taken.updates.some((update) => update.callback_query !== undefined);
      yield* isPress ? Effect.forEach(taken.raw, pressed, { discard: true }) : created(taken);
    }),
  };
});
