import { isImage } from "@loft/domain/Attachment";
import type { FileBefore } from "@loft/domain/Thread";
import type { Before } from "@loft/plugin/server/Work";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import type { ChatAdapter } from "effect/chat/ChatAdapter";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";

const MOST_MESSAGES = 50;
/** In characters, of all of them together, and of one. */
const LONGEST = 20_000;
const LONGEST_ONE = 4000;
/** So many pictures come with quoted words, the newest ones, and none that is larger. An agent fetches others if it needs them. */
const MOST_PICTURES = 10;
const LARGEST_PICTURE = 10 * 1024 * 1024;
export const LARGEST_FILE = 50 * 1024 * 1024;

/** Quoted words, with whose message in the service they are. */
export interface Quote extends Before {
  readonly messageId: string;
}

/** What a message says, with words that its writer has only passed on as a quotation. */
export const saidIn = Effect.fnUntraced(function* (
  { readable, forwarded }: Pick<ChatConnection, "readable" | "forwarded">,
  message: ChatMessage,
) {
  const passedOn = forwarded === undefined ? undefined : yield* forwarded(message);
  if (passedOn === undefined) {
    return { text: (yield* readable(message)).trim(), forwarded: {}, files: [] };
  }
  const { facts, text, files = [] } = passedOn;
  const words = text.trim();
  return {
    text: [facts.note ?? "", words === "" ? "" : words.replaceAll(/^/gm, "> ")]
      .filter((one) => one !== "")
      .join("\n\n"),
    forwarded: { forwarded: facts },
    files,
  };
});

export type File = ChatMessage["attachments"][number];
export const nameOf = ({ name = "file" }: File): string => name;
export const typeOf = ({ contentType = "application/octet-stream" }: File): string => contentType;

/** People send many files that are called the same, as `image.png`. */
const withOwnName = (file: File, taken: Set<string>): File => {
  const name = nameOf(file);
  const [stem = name, end = ""] = name.split(/(\.[^.]*)$/);
  let own = name;
  for (let count = 2; taken.has(own); count += 1) {
    own = `${stem}-${count}${end}`;
  }
  taken.add(own);
  return { ...file, name: own };
};

export const makeEarlier = Effect.fn("makeEarlier")(function* () {
  const { keep } = yield* Work;

  /** Takes a file of a message from the service, for a message to an agent. */
  const takeFile = Effect.fnUntraced(function* (
    { download }: ChatAdapter,
    message: ChatMessage,
    file: File,
    maxBytes = LARGEST_FILE,
  ) {
    const bytes = yield* Stream.mkUint8Array(download(message.thread, file, { maxBytes }));
    return { id: yield* keep({ name: nameOf(file), mimeType: typeOf(file), bytes }), bytes };
  });
  const keepFile = (...file: Parameters<typeof takeFile>) => Effect.map(takeFile(...file), ({ id }) => id);

  /**
   * These messages as quoted words, from the last one on, so that the first ones are left out if there are too many. The
   * last pictures come along, called as no other file of the message that they are for.
   */
  const quotesOf = Effect.fnUntraced(function* (
    connection: ChatConnection,
    messages: ReadonlyArray<ChatMessage>,
    { others = [], isCut = false }: { readonly others?: ReadonlyArray<File>; readonly isCut?: boolean } = {},
  ) {
    let left = LONGEST;
    let pictures = 0;
    const names = new Set(others.map(nameOf));
    const before: Array<Quote> = [];
    let looked = 0;
    for (const one of messages) {
      looked += 1;
      const said = yield* saidIn(connection, one);
      const files: Array<FileBefore> = [];
      for (const came of [...one.attachments, ...said.files]) {
        const file = withOwnName(came, names);
        const isWanted =
          isImage({ mimeType: typeOf(file) }) && pictures < MOST_PICTURES && (file.size ?? 0) <= LARGEST_PICTURE;
        const id = isWanted
          ? yield* keepFile(connection.adapter, one, file, LARGEST_PICTURE).pipe(
              Effect.tapError((error) => Effect.logWarning("A picture from a chat was not taken", { error })),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined;
        pictures += id === undefined ? 0 : 1;
        files.push({ name: nameOf(file), mimeType: typeOf(file), ...(id === undefined ? {} : { id }) });
      }
      const text = Excerpt.counted(said.text, Math.min(LONGEST_ONE, left));
      if (text !== "" || files.length > 0) {
        before.unshift({
          writer: (yield* connection.who(one.author.id)).known,
          text,
          messageId: one.id,
          at: DateTime.toEpochMillis(one.timestamp),
          ...said.forwarded,
          ...(files.length === 0 ? {} : { files }),
        });
        left -= text.length;
      }
      if (left <= 0) {
        break;
      }
    }
    const [first, ...rest] = before;
    return first !== undefined && (isCut || looked < messages.length)
      ? [{ ...first, isCutAbove: true as const }, ...rest]
      : before;
  });

  /** Messages of others in a thread outside before one, the last one first, after the last one that Loft has taken there. */
  const above = Effect.fnUntraced(function* (
    connection: ChatConnection,
    message: ChatMessage,
    after: string | undefined,
    /** Which of the bot's own messages belong to it. Without it none do: what the bot said there, the agent has said itself. */
    ownOf?: (ids: ReadonlyArray<string>) => Effect.Effect<ReadonlySet<string>>,
    most = MOST_MESSAGES,
  ) {
    const { adapter } = connection;
    if (!adapter.descriptor.capabilities.has("history")) {
      return { messages: [], isCut: false };
    }
    const all = yield* adapter.history(message.thread, { direction: "backward", from: message.id }).pipe(
      Stream.takeWhile(({ id }) => id !== after),
      Stream.take(most),
      Stream.runCollect,
    );
    const own = all.flatMap(({ id, author }) => (author.isSelf ? [id] : []));
    const kept = ownOf === undefined || own.length === 0 ? new Set<string>() : yield* ownOf(own);
    return {
      messages: all.filter(({ id, author }) => !author.isSelf || kept.has(id)),
      isCut: all.length >= MOST_MESSAGES,
    };
  });
  /** What these say, quoted. An agent cannot know what "this" is without it. It goes without if the service does not say it. */
  const earlierThan = Effect.fnUntraced(function* (...asked: Parameters<typeof above>) {
    const [connection, { attachments: others }] = asked;
    const { messages, isCut } = yield* above(...asked);
    return yield* quotesOf(connection, messages, { others, isCut });
  });

  return { takeFile, quotesOf, above, earlierThan };
});
