import * as Schema from "effect/Schema";

import { ItemPlace } from "./Search.ts";
import { BranchId, ThreadId, ToolCall } from "./Thread.ts";

/** Choosing another branch changes the context even when the thread has no new items. */
export const ContextRevision = Schema.Struct({ branchId: BranchId, position: Schema.Int });
export type ContextRevision = typeof ContextRevision.Type;

/** Whose words a part is made of: Loft's, a plugin's, a server's, or a place's where a person wrote them. */
export const PartSource = Schema.Struct({
  kind: Schema.Literals(["loft", "plugin", "server", "global", "zone", "policy", "preset", "project", "thread"]),
  /** For people. */
  name: Schema.String,
});
export type PartSource = typeof PartSource.Type;

/**
 * Where an agent reads a part: in its instructions and beside its tools, which come before all that is said; in place of
 * a conversation that it did not see itself; or with a message. `summary` is what stands for the messages before it.
 */
export const PartPlace = Schema.Literals(["instructions", "tools", "beginning", "message", "summary"]);
export type PartPlace = typeof PartPlace.Type;

/** Of what was handed over: the ID of the way, and what the app's half of its plugin has to know. */
export const PartHandover = Schema.Struct({ way: Schema.String, details: Schema.optionalKey(Schema.Json) });

/** Something that an agent was given, by a name that is the same from one session to the next. */
export const ContextPart = Schema.Struct({
  place: PartPlace,
  id: Schema.String,
  source: PartSource,
  title: Schema.String,
  /** In bytes of UTF-8. */
  size: Schema.Int,
  /**
   * Whether it takes room now. Tools that are `deferred` have to be found first. What was `summedUp` with the messages
   * around it is only in the summary.
   */
  state: Schema.Literals(["here", "deferred", "summedUp"]),
  /** Why it was left out, or why what the agent has is an earlier one: it broke, or it took too long. */
  problem: Schema.NullOr(Schema.Literals(["failed", "slow"])),
  /** If it is what was handed over. */
  handover: Schema.NullOr(PartHandover),
  /** In milliseconds since the epoch. */
  toldAt: Schema.Finite,
});
export type ContextPart = typeof ContextPart.Type;

export const ConversationKind = Schema.Literals([
  "person",
  "incoming",
  "answer",
  "thinking",
  "call",
  "result",
  "image",
]);
export type ConversationKind = typeof ConversationKind.Type;

/** All of one kind that was said and done since the session began, or since it was summed up. */
export const ConversationShare = Schema.Struct({
  kind: ConversationKind,
  count: Schema.Int,
  /** In bytes of UTF-8; `null` for images, which each model counts in its own way. */
  size: Schema.NullOr(Schema.Int),
});
export type ConversationShare = typeof ConversationShare.Type;

/** What came with a message and is no text of it: `events` are what plugins put into the thread before it. */
export const BesideKind = Schema.Literals([
  "quotations",
  "comments",
  "captures",
  "files",
  "folders",
  "tickets",
  "credentials",
  "events",
]);
export type BesideKind = typeof BesideKind.Type;

const beside = { kind: BesideKind, count: Schema.Int };

/** Who wrote to the agent, where that was not the person: `woken` is what happened outside. */
export const IncomingFrom = Schema.Literals([
  "agent",
  "automation",
  "outside",
  "subagent",
  "project",
  "outcome",
  "woken",
  "restart",
]);
export type IncomingFrom = typeof IncomingFrom.Type;

/** One message, answer, thought, call, result or image, with its size and without its text. */
export const Piece = Schema.Struct({
  kind: ConversationKind,
  /** The item that has it, and which one it is of those of its kind there. */
  position: Schema.Int,
  index: Schema.Int,
  /** In bytes of UTF-8, with all that is `beside` it; `null` for images. */
  size: Schema.NullOr(Schema.Int),
  /** Milliseconds since the epoch. */
  at: Schema.Finite,
  /** Where the thread shows it. */
  place: ItemPlace,
  /** How its text begins, or the name of a file or a subagent. */
  words: Schema.String,
  from: Schema.optionalKey(IncomingFrom),
  /** What was called, also of a result. */
  tool: Schema.optionalKey(Schema.String),
  /** Of a call, with only the beginnings of long texts. */
  arguments: Schema.optionalKey(ToolCall.fields.arguments),
  /** Of a result. */
  isError: Schema.optionalKey(Schema.Boolean),
  beside: Schema.Array(Schema.Struct({ ...beside, size: Schema.Int })),
  /** Whether the agent still has it; otherwise the summary stands for it. */
  isHere: Schema.Boolean,
});
export type Piece = typeof Piece.Type;

/** What there is more of in a conversation. With `isAnew`, what somebody had before is no longer so. */
export const MorePieces = Schema.Struct({ isAnew: Schema.Boolean, pieces: Schema.Array(Piece) });
export type MorePieces = typeof MorePieces.Type;

export const PieceName = Schema.Struct({
  threadId: ThreadId,
  kind: ConversationKind,
  position: Schema.Int,
  index: Schema.Int,
});
export type PieceName = typeof PieceName.Type;

/** What the agent has of a piece: its own text, and then all that came with it. */
export const PieceText = Schema.Struct({
  text: Schema.String,
  beside: Schema.Array(
    Schema.Struct({
      ...beside,
      text: Schema.String,
      /** How many characters the agent was not given, where the text does not say so itself. */
      leftOut: Schema.optionalKey(Schema.Int),
    }),
  ),
});
export type PieceText = typeof PieceText.Type;

export const INSTRUCTIONS_CONTEXT_ID = "loft/instructions";

/** Updated custom instructions waiting to be delivered on the next turn. */
export const PendingInstructions = Schema.Struct({
  text: Schema.String,
  /** Set when all custom instructions were cleared. */
  cleared: Schema.Boolean,
  /** The ID of the message that they go to the agent with, if one waits by now. */
  carrier: Schema.optionalKey(Schema.String),
});
export type PendingInstructions = typeof PendingInstructions.Type;

/** What the agent of a thread was given, as it was given. */
export const ThreadContext = Schema.Struct({
  /** Nothing of the first two places until a message was sent to it. */
  parts: Schema.Array(ContextPart),
  conversation: Schema.Array(ConversationShare),
  /** How many messages and answers the summary stands for; 0 without one. */
  summedUp: Schema.Int,
});
export type ThreadContext = typeof ThreadContext.Type;

export const PartName = Schema.Struct({ threadId: ThreadId, place: PartPlace, id: Schema.String });
export type PartName = typeof PartName.Type;

/** The text of a part of `tools`, as JSON. */
export const ToolList = Schema.Array(
  Schema.Struct({ name: Schema.String, description: Schema.String, parameters: Schema.Json }),
);
export type ToolList = typeof ToolList.Type;
export const ToolListJson = Schema.fromJsonString(ToolList);

/** How many tokens a text takes, more or less: only the model's maker can count them. */
export const estimatedTokens = (size: number): number => Math.ceil(size / 4);
/** The same of a text that is here. */
export const tokensIn = (text: string): number => estimatedTokens(new TextEncoder().encode(text).length);
