import * as TelegramChat from "@effect/chat-telegram/TelegramChat";
import { recordingEnding, recordingTypeIn } from "@loft/domain/speech";
import type { MessageCreated, ReactionAdded, ReactionRemoved, StopRequested } from "effect/chat/ChatEvent";
import { mentionsSelf, repliesToSelf } from "effect/chat/ChatMessage";
import type { ChatMessage } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Schema from "effect/Schema";

import { chainAt, isOfOne, placeOf } from "./places.ts";
import { withAlbum } from "./forwarding.ts";
import { rawOf } from "./readable.ts";

const Group = Schema.Struct({
  id: Schema.Int,
  type: Schema.Literals(["private", "group", "supergroup", "channel"]),
  title: Schema.optionalKey(Schema.String),
});
const Put = Schema.Struct({ type: Schema.String, emoji: Schema.optionalKey(Schema.String) });
/** What Telegram tells a bot of, only what is read here. All else is read by the library. */
export const Update = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(
    Schema.Struct({
      chat: Group,
      media_group_id: Schema.optionalKey(Schema.String),
      /** A group that got another ID, and is gone by this one. */
      migrate_to_chat_id: Schema.optionalKey(Schema.Int),
      /** The same, as the group says it by its new ID. */
      migrate_from_chat_id: Schema.optionalKey(Schema.Int),
    }),
  ),
  /** With its new words. Of one that was deleted Telegram tells nobody. */
  edited_message: Schema.optionalKey(Schema.Struct({ chat: Group, edit_date: Schema.optionalKey(Schema.Int) })),
  /** In a group only if the bot is an administrator there. */
  message_reaction: Schema.optionalKey(
    Schema.Struct({
      chat: Group,
      message_id: Schema.Int,
      /** None of somebody who is hidden behind the group. */
      user: Schema.optionalKey(Schema.Struct({ id: Schema.Int })),
      old_reaction: Schema.Array(Put),
      new_reaction: Schema.Array(Put),
    }),
  ),
  callback_query: Schema.optionalKey(Schema.Unknown),
  /** Somebody has pressed Telegram's own button at a draft, which only a chat with one person has. */
  stopped_message_generation: Schema.optionalKey(
    Schema.Struct({ chat: Group, message_thread_id: Schema.optionalKey(Schema.Int) }),
  ),
  /** What became of the bot itself in a chat. */
  my_chat_member: Schema.optionalKey(
    Schema.Struct({
      chat: Group,
      new_chat_member: Schema.Struct({ status: Schema.String, is_member: Schema.optionalKey(Schema.Boolean) }),
    }),
  ),
});
export type Update = typeof Update.Type;
export const HEARD = [
  "message",
  "edited_message",
  "message_reaction",
  "callback_query",
  "my_chat_member",
  "stopped_message_generation",
];

/** Of a group whose name Telegram does not say, which it should not do. */
const UNNAMED = "A group";

/** In which group the bot is now, or is not any more; nothing of an update that does not say it. */
export const groupIn = ({ message, my_chat_member: own }: Update) => {
  const chat = message?.chat ?? own?.chat;
  if (chat === undefined || chat.type === "private" || chat.type === "channel") {
    return undefined;
  }
  const { status = "member", is_member: isMember = true } = own?.new_chat_member ?? {};
  const isThere = message?.migrate_to_chat_id === undefined && !["left", "kicked"].includes(status) && isMember;
  return { chatId: String(chat.id), name: chat.title ?? UNNAMED, isThere };
};

/** That a group has another ID now. Telegram says it twice, by either ID. */
export const movedIn = ({ message }: Update): { readonly from: string; readonly to: string } | undefined => {
  const { chat, migrate_from_chat_id: from, migrate_to_chat_id: to } = message ?? {};
  const [before, now] = [from ?? chat?.id, to ?? chat?.id];
  return before === undefined || now === undefined || before === now
    ? undefined
    : { from: String(before), to: String(now) };
};

/** That whoever writes with the bot alone wants it to stop. */
export const stopIn = ({ update_id: id, stopped_message_generation: stopped }: Update): StopRequested | undefined =>
  stopped === undefined
    ? undefined
    : {
        _tag: "StopRequested",
        id: String(id),
        thread: TelegramChat.thread(stopped.chat.id, stopped.message_thread_id),
        // Telegram gives the chat with somebody their own ID.
        userId: String(stopped.chat.id),
        messageIds: [],
        raw: null,
      };

const signs = (all: ReadonlyArray<typeof Put.Type>) => new Set(all.flatMap(({ emoji }) => emoji ?? []));
/** What somebody has put on a message, or has taken back there. Only those that have a sign of their own. */
export const reactionsIn = ({ message_reaction: told }: Update): ReadonlyArray<ReactionAdded | ReactionRemoved> => {
  if (told?.user === undefined) {
    return [];
  }
  const [before, now] = [signs(told.old_reaction), signs(told.new_reaction)];
  const what = {
    thread: TelegramChat.thread(told.chat.id),
    messageId: String(told.message_id),
    userId: String(told.user.id),
    raw: null,
  };
  return [
    ...[...now].flatMap((emoji) => (before.has(emoji) ? [] : [{ _tag: "ReactionAdded" as const, ...what, emoji }])),
    ...[...before].flatMap((emoji) => (now.has(emoji) ? [] : [{ _tag: "ReactionRemoved" as const, ...what, emoji }])),
  ];
};

/** An album is several messages for Telegram, of which only one has the words. */
export interface Taken {
  readonly updates: ReadonlyArray<Update>;
  readonly raw: ReadonlyArray<unknown>;
}

/** What came together, with an album as one. */
export const albumsIn = (
  all: ReadonlyArray<{ readonly update: Update; readonly raw: unknown }>,
): ReadonlyArray<Taken> => {
  const taken: Array<{ updates: Array<Update>; raw: Array<unknown> }> = [];
  for (const { update, raw } of all) {
    const album = update.message?.media_group_id;
    const last = taken.at(-1);
    const before = last?.updates.at(-1)?.message;
    if (
      last !== undefined &&
      album !== undefined &&
      before?.media_group_id === album &&
      before.chat.id === update.message?.chat.id
    ) {
      last.updates.push(update);
      last.raw.push(raw);
    } else {
      taken.push({ updates: [update], raw: [raw] });
    }
  }
  return taken;
};

const isObject = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
/** One that was changed as if it had been sent so, for what reads only those. */
export const asSent = (raw: unknown): unknown => (isObject(raw) ? { ...raw, message: raw["edited_message"] } : raw);

const isPhoto = Schema.is(Schema.Struct({ photo: Schema.Array(Schema.Struct({ file_id: Schema.String })) }));
/** Programs may send MP3 and M4A as spoken too. */
const endingOf = ({ contentType = "" }: ChatMessage["attachments"][number]) =>
  recordingEnding(recordingTypeIn(contentType) ?? "audio/ogg");
/** Telegram makes a JPEG of each photo, and says neither that nor a name. What is spoken has none either. */
const withName = ({ id, raw }: ChatMessage, file: ChatMessage["attachments"][number]) =>
  isPhoto(raw) && raw.photo.some((one) => one.file_id === file.id)
    ? { ...file, name: `picture-${id}.jpg`, contentType: "image/jpeg" }
    : rawOf(raw)?.voice?.file_id === file.id
      ? { contentType: "audio/ogg", ...file, name: `voice-${id}.${endingOf(file)}` }
      : file;

const START = /^\/start(?:@\w+)?(?:\s+|$)/;

/** The message of it, as `effect/chat` has it; nothing if there is none, or it says nothing. */
export const messageIn = (
  { raw }: Taken,
  bot: { readonly accountId: string; readonly username: string },
): MessageCreated | undefined => {
  const all = raw
    .flatMap((one) => TelegramChat.normalize(one, { botId: bot.accountId, botUsername: bot.username }))
    .filter((event) => event._tag === "MessageCreated");
  const [first] = all;
  if (first === undefined) {
    return undefined;
  }
  const worded = all.find(({ message }) => message.text !== "") ?? first;
  const attachments = all.flatMap(({ message }) => message.attachments.map((file) => withName(message, file)));
  // The link with the code opens the chat, and Telegram writes the code behind this command.
  const text = first.kind === "direct" ? worded.message.text.replace(START, "") : worded.message.text;
  const hasLayout = rawOf(first.message.raw)?.rich_message !== undefined;
  return text === "" && attachments.length === 0 && !hasLayout
    ? undefined
    : {
        ...first,
        message: {
          ...worded.message,
          id: first.message.id,
          text,
          attachments,
          raw:
            all.length === 1
              ? worded.message.raw
              : withAlbum(
                  worded.message.raw,
                  all.map(({ message }) => message.id),
                ),
        },
      };
};

/** The message that one answers, which Telegram sends along with it. */
export const answeredIn = (
  { raw, replyTo }: ChatMessage,
  bot: { readonly accountId: string; readonly username: string },
): ChatMessage | undefined =>
  replyTo === undefined || !isObject(raw)
    ? undefined
    : messageIn({ updates: [], raw: [{ message: raw["reply_to_message"] }] }, bot)?.message;

/**
 * Where a message belongs. In a group, whoever answers within a chain goes on in it. An answer to what stands in the group
 * itself begins one only if it is for the bot: people there answer each other all the time. With one person all is one
 * conversation, but for the chains that Loft has begun there.
 */
export const placed = (
  { kind, message, ...event }: MessageCreated,
  /** Where the message is that it answers, if Loft knows that one. */
  answered: ChatThread | undefined,
): MessageCreated => {
  const place = placeOf(message.thread);
  const { replyTo } = message;
  const isAlone = place !== undefined && isOfOne(place);
  if ((kind !== "channel" && !isAlone) || place === undefined || replyTo === undefined) {
    return { ...event, kind, message };
  }
  const isOfChain = answered !== undefined && placeOf(answered)?.rootId !== undefined;
  if (!isOfChain && isAlone) {
    return { ...event, kind, message };
  }
  if (!isOfChain && !mentionsSelf(message) && !repliesToSelf(message)) {
    return { ...event, kind, message };
  }
  const thread = isOfChain ? answered : chainAt(place.chatId, replyTo.messageId);
  return { ...event, kind: "thread", thread, message: { ...message, thread } };
};
