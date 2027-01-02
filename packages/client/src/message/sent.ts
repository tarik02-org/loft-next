import type { Attachment } from "@loft/domain/Attachment";
import type { MessageCredential } from "@loft/domain/MessageCredential";
import type { MessageFolder, MessageRecording, SendMessage, ThreadId, Turn } from "@loft/domain/Thread";
import { onFailed } from "@loft/utils/ending";
import * as Effect from "effect/Effect";
import { createStore, useStore } from "zustand";

import type { DraftCapture, DraftLineComment, DraftSecret } from "#/message/drafts.ts";
import { shownSecret } from "#/message/messageSecrets.ts";
import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

// Messages that were sent from here and that the server does not tell of yet: they are in the conversation from the press on.

export interface Sent {
  /** Of its row, until the agent has it. */
  readonly id: string;
  readonly at: number;
  /** The last position that the thread had then. */
  readonly after: number;
  readonly text: string;
  readonly recording: MessageRecording | undefined;
  readonly files: ReadonlyArray<Attachment>;
  readonly captures: ReadonlyArray<DraftCapture>;
  readonly lineComments: ReadonlyArray<DraftLineComment>;
  readonly folders: ReadonlyArray<MessageFolder>;
  readonly credentials: ReadonlyArray<MessageCredential>;
  /** Whether the agent was at work. */
  readonly isSteer: boolean;
}

const NONE: ReadonlyArray<Sent> = [];

export function makeSentStore() {
  const store = createStore<ReadonlyMap<ThreadId, ReadonlyArray<Sent>>>(() => new Map());
  const to = (threadId: ThreadId) => store.getState().get(threadId) ?? NONE;
  const change = (threadId: ThreadId, sent: ReadonlyArray<Sent>) => {
    const others = [...store.getState()].filter(([id]) => id !== threadId);
    store.setState(new Map(sent.length === 0 ? others : [...others, [threadId, sent]]), true);
  };
  const put = (threadId: ThreadId, sent: Sent) => {
    change(threadId, [...to(threadId), sent]);
  };
  const forget = (threadId: ThreadId, ids: ReadonlySet<string>) => {
    if (to(threadId).some(({ id }) => ids.has(id))) {
      change(
        threadId,
        to(threadId).filter(({ id }) => !ids.has(id)),
      );
    }
  };
  return {
    store,
    to,
    put,
    forget,
    /** Shows a message in its thread while the server is asked to take it, and takes it back if that refuses. */
    whileSending:
      (threadId: ThreadId, sent: Sent) =>
      <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        Effect.suspend(() => {
          put(threadId, sent);
          return onFailed(() => {
            forget(threadId, new Set([sent.id]));
          })(sending);
        }),
  };
}

/** Those of this page. */
export const sentHere = makeSentStore();
export const useSent = (threadId: ThreadId): ReadonlyArray<Sent> =>
  useStore(sentHere.store, (all) => all.get(threadId) ?? NONE);

export const sentOf = (
  { text, recording }: SendMessage,
  {
    files,
    captures = [],
    lineComments = [],
    folders = [],
    secrets = [],
  }: {
    readonly files: ReadonlyArray<Attachment>;
    readonly captures?: ReadonlyArray<DraftCapture>;
    readonly lineComments?: ReadonlyArray<DraftLineComment>;
    readonly folders?: ReadonlyArray<MessageFolder>;
    readonly secrets?: ReadonlyArray<DraftSecret>;
  },
  { newId, after, isSteer }: Pick<Sent, "after" | "isSteer"> & { readonly newId: string },
): Sent => ({
  // As the server calls it, which tells it back with the message.
  id: RowId.sent(newId),
  at: Date.now(),
  after,
  text,
  recording,
  files: files.filter(({ id }) => id !== recording?.attachmentId),
  captures,
  lineComments,
  folders,
  credentials: secrets.map(shownSecret),
  isSteer,
});

/** Which of these the agent has by now, by the names that they were sent under. */
export function takenOf(names: ReadonlyArray<string>, turns: ReadonlyArray<Turn>): ReadonlySet<string> {
  const all = new Set(names);
  return new Set(
    all.size === 0
      ? []
      : turns.flatMap(({ items }) =>
          items.flatMap(({ content }) =>
            content._tag === "User" && content.sentAs !== undefined && all.has(content.sentAs) ? [content.sentAs] : [],
          ),
        ),
  );
}

export const rowOf = ({
  id,
  at,
  text,
  recording,
  files,
  captures,
  lineComments,
  folders,
  credentials,
  isSteer,
}: Sent): RowOf<"user"> => ({
  kind: "user",
  id,
  at,
  text,
  recording,
  files,
  captures: captures.map((capture) => ({ ...capture, attachmentIds: capture.files.map((file) => file.id) })),
  lineComments,
  folders,
  credentials,
  fromAgent: false,
  by: undefined,
  access: undefined,
  writer: undefined,
  isReport: false,
  isAutomatic: false,
  request: undefined,
  steer: isSteer,
  item: undefined,
});
