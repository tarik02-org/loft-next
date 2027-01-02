import type { NewMessage, OpenOptions } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";

import type { Content, KeptMessage, SessionRows } from "./SessionRows.ts";

/** The line that an item is from: results that came together have a number after it. */
export const lineOf = (nativeId: string): string => nativeId.split("/")[0] ?? nativeId;

export const textPart = (value: string) => ({ type: "text" as const, text: value });
export const contentOf = (message: Pick<NewMessage, "text" | "images">): Content => [
  textPart(message.text),
  ...message.images.map(({ mimeType, bytes }) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: mimeType, data: Base64.encode(bytes) },
  })),
];

/** Messages on their way to the program, from what an earlier process left on. */
export const makeOutbox = Effect.fnUntraced(function* (rows: SessionRows, unsure: OpenOptions["unsure"]) {
  const all = yield* rows.messages;
  const inRecord = yield* rows.known(all.map(({ uuid }) => uuid));
  const isTried = ({ id, uuid }: { readonly id: string; readonly uuid: string }) =>
    unsure.tried?.includes(id) === true && !inRecord.has(uuid);
  yield* rows.giveBackMessages(all.filter(isTried).map(({ uuid }) => uuid));
  const messages = all.filter((message) => !isTried(message));
  const messageIds = new Map(messages.map(({ uuid, id: messageId }) => [uuid, messageId]));
  const inRows = new Set([...inRecord, ...(yield* rows.known(unsure.items.map(lineOf)))]);
  /** Loft knows that these were taken, and the record of that is lost. The agent is told of them another way. */
  const isLost = (uuid: string) => !inRows.has(uuid) && unsure.items.includes(uuid);
  yield* rows.dropMessages(messages.flatMap(({ uuid }) => (inRows.has(uuid) || isLost(uuid) ? [uuid] : [])));
  /** Messages that the program is not given yet. */
  let waiting: ReadonlyArray<KeptMessage> = messages.flatMap(({ content, ...message }) =>
    content === undefined || inRows.has(message.uuid) || isLost(message.uuid) ? [] : [{ ...message, content }],
  );
  const held = new Set([
    ...messages.flatMap(({ id: messageId, uuid }) =>
      inRows.has(uuid) || waiting.some((message) => message.uuid === uuid) ? [messageId] : [],
    ),
    ...unsure.items.filter((name) => inRows.has(lineOf(name))),
  ]);
  /** Those that the program was given, and has not taken. */
  const given = new Map<string, KeptMessage>();
  /** Is answered once the program has the message, though it may take it later. */
  const heard = new Map<string, Deferred.Deferred<void>>();
  /** Those that nobody could be asked about. The next program gets them too. */
  let unheard: ReadonlyArray<KeptMessage> = [];

  return {
    /** Which of those that Loft is not sure of the session has. */
    held: new Set([...unsure.messages, ...unsure.items].filter((one) => held.has(one))),
    /** Loft's ID of it. */
    messageOf: (uuid: string) => messageIds.get(uuid),
    hasWaiting: () => waiting.length > 0,
    hasGiven: () => given.size > 0,
    /** Puts it last, and answers with what is done once the program has it. */
    add: (message: KeptMessage): Deferred.Deferred<void> => {
      const reached = Deferred.makeUnsafe<void>();
      messageIds.set(message.uuid, message.id);
      heard.set(message.uuid, reached);
      waiting = [...waiting, ...unheard, message];
      unheard = [];
      return reached;
    },
    /** All that wait, which the program is given now. */
    give: (): ReadonlyArray<KeptMessage> => {
      const next = waiting;
      waiting = [];
      for (const message of next) {
        given.set(message.uuid, message);
      }
      return next;
    },
    /** The program has it. */
    hears: (uuid: string): void => {
      const known = heard.get(uuid);
      heard.delete(uuid);
      if (known !== undefined) {
        Deferred.doneUnsafe(known, Effect.void);
      }
    },
    /** These are part of the conversation now, or never will be. */
    settle: (uuids: ReadonlyArray<string>): void => {
      uuids.forEach((uuid) => given.delete(uuid));
    },
    settleAll: (): void => {
      given.clear();
    },
    givenNames: (): ReadonlyArray<string> => [...given.keys()],
    /** They wait for the next program, before all others. */
    takeBack: (): void => {
      waiting = [...given.values(), ...waiting];
      given.clear();
    },
    /** Nobody can be asked about those that wait. They are given again with the next one. */
    leaveUnheard: (): ReadonlyArray<KeptMessage> => {
      unheard = waiting;
      waiting = [];
      return unheard;
    },
    /** All that wait, which are given to no program any more. */
    giveUpWaiting: (): ReadonlyArray<string> => {
      const dropped = waiting.map(({ uuid }) => uuid);
      waiting = [];
      return dropped;
    },
  };
});
export type Outbox = Effect.Success<ReturnType<typeof makeOutbox>>;
