import type { Stored } from "@loft/database/Store";
import { Chosen } from "@loft/domain/Profile";
import { MessageRecording, ThreadId, UserItem } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { MarkColumn } from "./Mark.ts";
import type { Mark } from "./Mark.ts";

/** The person has stopped the agent since: the words go with the next message, as others do that waited then. */
const isHeld = Schema.optionalKey(Schema.Literal(true));

/** How far the recording of a message is. */
export const SpokenState = Schema.Union([
  Schema.TaggedStruct("Writing", {
    /** Chosen for this try: what the thread had as it was sent, or what the person named since. */
    model: Schema.optionalKey(Chosen),
    isHeld,
  }),
  /** It waits for those that were said before it. */
  Schema.TaggedStruct("Written", { text: Schema.String, isHeld }),
  Schema.TaggedStruct("Failed", { detail: Schema.String }),
]);
export type SpokenState = typeof SpokenState.Type;

/** A message as its agent gets it, but for the words that were said. */
export const SpokenItem = Schema.Struct({ ...UserItem.fields, recording: MessageRecording });
export type SpokenItem = typeof SpokenItem.Type;

export const SpokenMessage = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  key: Schema.NullOr(Schema.String),
  message: SpokenItem,
  ceiling: MarkColumn,
  state: SpokenState,
  /** When it was sent, in milliseconds since the epoch. */
  at: Schema.Finite,
});
export type SpokenMessage = typeof SpokenMessage.Type;

/**
 * The table `spoken_messages`: what people said to agents and nobody has written down yet, in the order in which it was
 * said. Nothing but this knows of it: to its agent there is no such message before `ThreadInbox` has it.
 */
export class SpokenStore extends Context.Service<
  SpokenStore,
  {
    readonly all: Stored<ReadonlyArray<SpokenMessage>>;
    readonly of: (id: ThreadId) => Stored<ReadonlyArray<SpokenMessage>>;
    /** Those with one that somebody waits for. */
    readonly threads: Stored<ReadonlyArray<ThreadId>>;
    readonly has: (id: ThreadId, key: string) => Stored<boolean>;
    /** Nothing becomes of one whose key was there. */
    readonly add: (
      id: ThreadId,
      message: SpokenItem,
      key: string | null,
      ceiling: Mark | null,
      model?: Chosen,
    ) => Stored<void>;
    readonly set: (messageId: string, state: SpokenState) => Stored<void>;
    readonly remove: (messageId: string) => Stored<void>;
  }
>()("@loft/server/history/SpokenStore") {}
