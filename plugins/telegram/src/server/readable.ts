import { serialiseWith } from "@telegraf/entity";
import { namesOf } from "@loft/domain/Who";
import type { Forwarded, Known } from "@loft/domain/Who";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Bot.ts";

// What somebody wrote in Telegram, as Markdown for an agent. Telegram sends the text without signs, and beside it from
// where to where something is bold, a link, or a name.

type MessageEntity = NonNullable<
  Extract<Parameters<ReturnType<typeof serialiseWith>>[0], { readonly text: string }>["entities"]
>[number];

const Text = Schema.optionalKey(Schema.String);
const Person = Schema.Struct({
  id: Schema.Int,
  first_name: Schema.String,
  last_name: Text,
  username: Text,
  is_bot: Schema.optionalKey(Schema.Boolean),
});
type TelegramPerson = typeof Person.Type;
const Entities = Schema.optionalKey(
  Schema.Array(
    Schema.Struct({
      type: Schema.String,
      offset: Schema.Int,
      length: Schema.Int,
      url: Text,
      language: Text,
      user: Schema.optionalKey(Person),
    }),
  ),
);
const Said = { text: Text, entities: Entities, caption: Text, caption_entities: Entities };
const Chat = Schema.Struct({ id: Schema.Int, title: Text, username: Text });
/** Of a user, of one who hides who they are, of a group in whose name somebody wrote, or of a channel. */
const Origin = Schema.Struct({
  date: Schema.optionalKey(Schema.Int),
  sender_user: Schema.optionalKey(Person),
  sender_user_name: Text,
  sender_chat: Schema.optionalKey(Chat),
  chat: Schema.optionalKey(Chat),
  /** Within a channel. */
  message_id: Schema.optionalKey(Schema.Int),
  author_signature: Text,
});
/** Of a message of the Bot API, only what is read here. */
const TelegramMessage = Schema.Struct({
  ...Said,
  from: Schema.optionalKey(Person),
  sender_chat: Schema.optionalKey(Chat),
  chat: Schema.optionalKey(Chat),
  forward_origin: Schema.optionalKey(Origin),
  quote: Schema.optionalKey(Schema.Struct({ text: Schema.String, entities: Entities })),
  reply_to_message: Schema.optionalKey(Schema.Struct({ ...Said, from: Schema.optionalKey(Person) })),
  voice: Schema.optionalKey(Schema.Struct({ file_id: Schema.String, duration: Schema.Finite })),
  rich_message: Schema.optionalKey(Schema.Unknown),
});
type TelegramMessage = typeof TelegramMessage.Type;
const decode = Schema.decodeUnknownOption(TelegramMessage);
/** Nothing of what Loft has made itself, which is Markdown already. */
export const rawOf = (raw: unknown): TelegramMessage | undefined => Option.getOrUndefined(decode(raw));

const nameOf = ({ first_name: first, last_name: last }: TelegramPerson) =>
  [first, last].filter((part) => part !== undefined && part !== "").join(" ");
const quoted = (text: string) => text.replaceAll(/^/gm, "> ");
/** Markdown has no bold text that begins or ends with a space. */
const around = (sign: string, text: string) =>
  text.trim() === "" ? text : text.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${sign}$2${sign}$3`);
const fenced = (text: string, language = "") => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `\n${fence}${language}\n${text.replace(/\n$/, "")}\n${fence}\n`;
};

/** The bot itself, whose mention is left out: that a message is for it, it knows. */
interface Self {
  readonly accountId: string;
  readonly username: string;
}

const markdownOf = (text: string, entities: (typeof Entities)["Type"] | undefined, self: Self) => {
  const write = serialiseWith(
    (match, node) => {
      switch (node?.type) {
        case "bold":
          return around("**", match);
        case "italic":
          return around("*", match);
        case "strikethrough":
          return around("~~", match);
        case "code":
          return `\`${match}\``;
        case "pre":
          return fenced(match, node.language);
        case "blockquote":
        case "expandable_blockquote":
          return `${quoted(match)}\n`;
        case "text_link":
          return `[${match}](${node.url})`;
        case "text_mention":
          return String(node.user.id) === self.accountId ? "" : `@${match.replace(/^@/, "")}`;
        case "mention":
          return match.toLowerCase() === `@${self.username.toLowerCase()}` ? "" : match;
        // An agent has no use for these, and what is newer than this is no more than its text.
        case undefined:
        case "bot_command":
        case "cashtag":
        case "custom_emoji":
        case "email":
        case "hashtag":
        case "phone_number":
        case "spoiler":
        case "underline":
        case "url":
        default:
          return match;
      }
    },
    (match) => match,
  );
  // SAFETY: Telegram sends with each kind of an entity what the library reads of it. It sorts them, so it has its own list.
  return write({ text, entities: [...(entities ?? [])] as Array<MessageEntity> }).trim();
};

/** What was said, without anything around it. */
const saidIn = (
  {
    text,
    entities,
    caption,
    caption_entities: ofCaption,
  }: Pick<TelegramMessage, "text" | "entities" | "caption" | "caption_entities">,
  self: Self,
) => (text === undefined ? markdownOf(caption ?? "", ofCaption, self) : markdownOf(text, entities, self));

const originOf = ({ sender_user: user, sender_user_name: name, sender_chat: group, chat }: typeof Origin.Type) =>
  user === undefined ? (name ?? group?.title ?? chat?.title ?? "somebody") : nameOf(user);

/** What there is to read of it. */
const wordsOf = (message: TelegramMessage, self: Self): string => {
  const own = saidIn(message, self);
  return own === "" && message.rich_message !== undefined ? "(A message with a layout that Loft cannot read.)" : own;
};

/** Accounts of Telegram are the same everywhere in it. */
const PLACE = "telegram.org";
export const knownOf = (id: number | string, names: Parameters<typeof namesOf>[0], isBot?: boolean): Known => ({
  service: PLUGIN,
  place: PLACE,
  placeName: "Telegram",
  id: String(id),
  ...namesOf(names),
  ...(isBot === undefined ? {} : { isBot }),
});

/** Whose message it was before it was forwarded, and its words; nothing of one that whoever sent it has written. */
export const forwardedIn = (message: TelegramMessage, self: Self) => {
  const { forward_origin: origin } = message;
  if (origin === undefined) {
    return undefined;
  }
  const {
    date,
    sender_user: user,
    sender_user_name: hidden,
    sender_chat: group,
    chat: channel,
    message_id: id,
  } = origin;
  const { name } = namesOf({ name: hidden ?? origin.author_signature });
  const from = channel ?? group;
  const { name: title } = namesOf({ name: from?.title });
  // Only what has a name of its own opens for everybody.
  const page = from?.username === undefined ? undefined : UrlPath.make`https://t.me/${from.username}`;
  const url = page === undefined || channel === undefined || id === undefined ? page : `${page}/${id}`;
  const facts: Forwarded = {
    ...(user === undefined
      ? {}
      : { writer: knownOf(user.id, { handle: user.username, name: nameOf(user) }, user.is_bot) }),
    ...(name === undefined ? {} : { name }),
    ...(title === undefined ? {} : { from: { name: title, ...(url === undefined ? {} : { url }) } }),
    ...(date === undefined ? {} : { at: date * 1000 }),
  };
  return { facts, text: wordsOf(message, self) };
};

/**
 * A message for an agent. What is not the word of whoever sent it stands there as a quotation: what they forward, and
 * what they answer to, where the agent has not got that by itself.
 */
export const readText = (message: TelegramMessage, self: Self, isAnswerKnown: boolean): string => {
  const { forward_origin: origin, quote, reply_to_message: target } = message;
  const text = wordsOf(message, self);
  if (origin !== undefined) {
    return `Forwarded from ${originOf(origin)}${text === "" ? "." : `:\n\n${quoted(text)}`}`;
  }
  const answered =
    quote === undefined || quote.text === ""
      ? isAnswerKnown || target === undefined
        ? ""
        : saidIn(target, self)
      : markdownOf(quote.text, quote.entities, self);
  return answered === "" ? text : `${quoted(answered)}\n\n${text}`;
};

/** Who wrote it, as Telegram calls them: a person, or a group or a channel in whose name somebody wrote. */
export const writerOf = ({ from, sender_chat: group }: TelegramMessage) =>
  group === undefined
    ? { handle: from?.username, name: from === undefined ? undefined : nameOf(from) }
    : { name: group.title };
