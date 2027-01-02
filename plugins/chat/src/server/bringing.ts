import type { AttachmentId } from "@loft/domain/Attachment";
import type { ProjectId } from "@loft/domain/Project";
import { NotWritten, recordingTypeIn } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import type { Cursor, FileBefore, ThreadId } from "@loft/domain/Thread";
import { calledOf } from "@loft/domain/Who";
import type { Forwarded } from "@loft/domain/Who";
import { Person } from "@loft/plugin/server/Person";
import type { PersonsMessage } from "@loft/plugin/server/Person";
import { Speech } from "@loft/plugin/server/Speech";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { settingsOf } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { freeName } from "../names.ts";
import { levelsOf } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";
import type { NewMark } from "./store/marks.ts";
import type { Tie, TieId } from "./store/ties.ts";
import type { Decided, Sender } from "./deciding.ts";
import { makeEarlier, nameOf as fileNameOf, saidIn, typeOf } from "./earlier.ts";
import type { File, Quote } from "./earlier.ts";
import { keyOf, sentAsOf } from "./sentAs.ts";

const LONGEST_TITLE = 80;
/** Of one message. */
const MOST_FILES = 10;
const MOST_HEARD = 100;

/** `#harbour in Quay`; a chat with the bot alone is called as the service. */
export const viaOf = (serviceName: string, called: string): string =>
  called.includes(serviceName) ? called : `${called} in ${serviceName}`;

export interface Content {
  readonly text: string;
  readonly attachmentIds: ReadonlyArray<AttachmentId>;
  /** What came with the message, for where it is quoted. */
  readonly files?: ReadonlyArray<FileBefore>;
  /** Set where whoever sent it had not written it. */
  readonly forwarded?: Forwarded;
}

/** By how it begins, without the signs of a quotation. */
export const titleOf = (text: string): string | undefined =>
  Excerpt.start(Excerpt.line(text.replaceAll(/^> ?/gm, "")), LONGEST_TITLE) || undefined;

export interface Bringing {
  readonly connection: ChatConnection;
  readonly decided: Sender & Pick<Decided, "settled">;
  readonly message: ChatMessage;
  readonly content: Content;
  readonly before: ReadonlyArray<Quote>;
  /** What Loft calls the message. */
  readonly id: string;
  readonly tie: Pick<Tie, "id" | "name" | "called">;
  /** Without a thread, one is begun. */
  readonly to: { readonly projectId: ProjectId; readonly threadId?: ThreadId };
  /** Whether the agent had it before, with other words. */
  readonly isEdited?: boolean;
  /** What a new one is called; by the message without it. */
  readonly title?: string | undefined;
  /** Up to where a thread is that had no places before. */
  readonly from: Cursor | null;
}

/** Brings messages from places to threads: each as the word of who wrote it, with no more rights than they have there. */
export const makeBringing = Effect.fn("makeBringing")(function* () {
  const store = yield* ChatStore;
  const person = yield* Person;
  const work = yield* Work;
  const speech = yield* Speech;
  const { takeFile, quotesOf, above, earlierThan } = yield* makeEarlier();
  /** What was written down of late: a message may be looked at several times before a thread has it, and is paid for once. */
  const heard = new Map<string, string>();

  /** What somebody has said, or in words of Loft why nobody knows it. */
  const wordsIn = Effect.fnUntraced(function* (
    key: string,
    file: File,
    bytes: Uint8Array,
    { isPassedOn, ...spoken }: { readonly seconds: number; readonly at: SpeechPlace; readonly isPassedOn: boolean },
  ) {
    const before = heard.get(key);
    if (before !== undefined) {
      return before;
    }
    const mimeType = recordingTypeIn(typeOf(file));
    const writing =
      mimeType === undefined
        ? Effect.fail(new NotWritten({ reason: "Failed", detail: "Its format is not known" }))
        : speech.write({ recording: { mimeType, bytes }, ...spoken });
    return yield* writing.pipe(
      // What they only pass on is not their word.
      Effect.map((words) => (isPassedOn ? words.replaceAll(/^/gm, "> ") : words)),
      Effect.tap((words) =>
        Effect.sync(() => {
          heard.set(key, words);
          for (const oldest of [...heard.keys()].slice(0, -MOST_HEARD)) {
            heard.delete(oldest);
          }
        }),
      ),
      Effect.catchTag("NotWritten", ({ detail }) =>
        Effect.succeed(
          `(Loft couldn't write down what is said in “${fileNameOf(file)}”, which comes with this message: ${Excerpt.line(detail)}.)`,
        ),
      ),
    );
  });

  /** With what the agent is to call each of them. */
  const marked = Effect.fnUntraced(function* (tie: TieId, before: ReadonlyArray<Quote>, said: ReadonlyArray<NewMark>) {
    const marks = yield* store.marks.add(tie, [
      ...before.map(({ messageId, writer }) => ({ messageId, authorId: writer.id, author: calledOf(writer) })),
      ...said,
    ]);
    const nameOf = (messageId: string) => {
      const message = marks.get(messageId);
      return message === undefined ? {} : { message };
    };
    return {
      before: before.map(({ messageId, ...one }) => ({ ...one, ...nameOf(messageId) })),
      /** What comes with the quoted words. */
      attachmentIds: before.flatMap(({ files = [] }) => files.flatMap(({ id = [] }) => id)),
      nameOf,
    };
  });

  return {
    marked,
    quotesOf,
    above,
    earlierThan,
    /**
     * What it says, with its files. The agent is to know of one that did not come. What was spoken is written down for
     * the place that it goes to, and stays only a file without one.
     */
    contentOf: Effect.fnUntraced(function* (connection: ChatConnection, message: ChatMessage, to?: SpeechPlace) {
      const { adapter } = connection;
      const said = yield* saidIn(connection, message);
      const files = [...message.attachments, ...said.files];
      const spoken = new Map(connection.spokenIn?.(message).map(({ fileId, seconds }) => [fileId, seconds]));
      const attachmentIds: Array<AttachmentId> = [];
      const kept: Array<FileBefore> = [];
      const written: Array<string> = [];
      const missing: Array<string> = files.slice(MOST_FILES).map(fileNameOf);
      for (const file of files.slice(0, MOST_FILES)) {
        const taken = yield* takeFile(adapter, message, file).pipe(
          Effect.tapError((error) => Effect.logWarning("A file from a chat was not taken", { error })),
          Effect.orElseSucceed(() => undefined),
        );
        if (taken === undefined) {
          missing.push(fileNameOf(file));
        } else {
          const { id, bytes } = taken;
          attachmentIds.push(id);
          kept.push({ name: fileNameOf(file), mimeType: typeOf(file), id });
          const seconds = spoken.get(file.id);
          if (to !== undefined && seconds !== undefined) {
            const isPassedOn = said.forwarded.forwarded !== undefined;
            const key = `${connection.id} ${String(isPassedOn)} ${file.id}`;
            written.push(yield* wordsIn(key, file, bytes, { seconds, at: to, isPassedOn }));
          }
        }
      }
      const text = [said.text, ...written, ...missing.map((name) => `(The file “${name}” did not come through.)`)]
        .filter((one) => one !== "")
        .join("\n\n");
      return { text, attachmentIds, files: kept, ...said.forwarded } satisfies Content;
    }),
    /** Up to where a thread is that has no places yet. What it said before is told nowhere. */
    endOf: Effect.fnUntraced(function* (id: ThreadId) {
      return yield* person.follow(id, null).pipe(
        Stream.takeUntil(({ _tag }) => _tag === "State"),
        Stream.runFold(
          (): Cursor | null => null,
          (last, event) => {
            const item =
              event._tag === "Turns" ? event.turns.findLast(({ items }) => items.length > 0)?.items.at(-1) : undefined;
            return event._tag === "Turns" && item !== undefined
              ? { branchId: event.branchId, position: item.position }
              : last;
          },
        ),
      );
    }),
    /** What a place is called in a thread, where it may be another one than before. */
    nameIn: Effect.fnUntraced(function* (id: ThreadId | null, wanted: string, tie: TieId) {
      const others = id === null ? [] : yield* store.ties.ofThread(id);
      return freeName(
        wanted,
        others.flatMap((one) => (one.id === tie ? [] : [one.name])),
      );
    }),
    /** Within a transaction. */
    bring: Effect.fnUntraced(function* ({
      connection: { id: connectionId, serviceName, linkTo },
      decided: { isOwner, somebody, settled },
      message,
      content,
      before: quotes,
      id,
      tie,
      isEdited = false,
      to: { projectId, threadId: there },
      title = content.forwarded === undefined ? undefined : titleOf(content.text),
      from,
    }: Bringing) {
      const key = keyOf(tie.id, id);
      const url = linkTo(message.thread, message.id);
      const { before, nameOf, attachmentIds } = yield* marked(tie.id, quotes, [
        {
          messageId: message.id,
          authorId: message.author.id,
          author: isOwner ? null : calledOf(somebody.known),
          heardId: id,
        },
      ]);
      const via: PersonsMessage["via"] = {
        name: viaOf(serviceName, tie.called),
        ...(url === null ? {} : { url }),
        place: tie.name,
        ...nameOf(message.id),
        ...(isEdited ? { isEdited: true as const } : {}),
      };
      const place = { key: tie.id, name: tie.called };
      const said = {
        text: content.text,
        ...(content.forwarded === undefined ? {} : { forwarded: content.forwarded }),
        // What somebody only points at is of both.
        attachmentIds: [...new Set([...content.attachmentIds, ...attachmentIds])],
        before,
        via,
        place,
      };
      let threadId = there;
      if (isOwner) {
        const own = { ...said, key };
        threadId ??= yield* person.begin({ projectId, message: own, ...(title === undefined ? {} : { title }) });
        yield* there === undefined ? Effect.void : person.say(threadId, own);
      } else {
        const who = somebody.known;
        const levels = levelsOf(settled);
        const asking = {
          ...said,
          writer: who,
          sentAs: sentAsOf(tie.id, id),
          standing: yield* work.standingFor({ who, levels, limitsAt: settingsOf(connectionId), projectId }),
        };
        const called = title ?? titleOf(content.text) ?? `From ${calledOf(who)}`;
        threadId ??= yield* work.begin({ title: called, place: { projectId }, model: null, effort: null, asking });
        yield* there === undefined ? Effect.void : work.send(threadId, key, asking);
        yield* store.messages.setAsker(id, { who, levels });
      }
      yield* store.talks.add(threadId, from);
      return threadId;
    }),
  };
});
