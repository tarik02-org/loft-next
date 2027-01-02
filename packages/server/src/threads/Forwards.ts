import type { Attachment } from "@loft/domain/Attachment";
import type { Capture } from "@loft/domain/Capture";
import type { Along, Citation } from "@loft/domain/Citation";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { CitedWords } from "@loft/domain/Mention";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Telling } from "../history/told.ts";

/** What goes along with a message that hands on what was said elsewhere. */
export interface HandedOn {
  /** Below the message's own text. */
  readonly lines: ReadonlyArray<CitedWords>;
  readonly citations: ReadonlyArray<Citation>;
  /** All files, also those of the citations and captures. */
  readonly attachments: ReadonlyArray<Attachment>;
  readonly captures: ReadonlyArray<Capture>;
}

/** The same as it is kept where it was handed on; nothing if there is nothing. */
export function alongOf(handed: Omit<HandedOn, "lines"> | undefined): { readonly along?: Along } {
  const { citations = [], captures = [], attachments = [] } = handed ?? {};
  return citations.length + captures.length + attachments.length === 0
    ? {}
    : {
        along: {
          ...(citations.length === 0 ? {} : { citations }),
          ...(captures.length === 0 ? {} : { captures }),
          ...(attachments.length === 0 ? {} : { attachments }),
        },
      };
}

/** What somebody with limits is told of the items of each thread. Without it, all of them are as they are. */
export type ToldOf = (threadId: ThreadId) => Telling;

/** Where a person's message goes. */
export interface QuotedFor {
  /** None for a thread that it begins. */
  readonly threadId?: ThreadId | undefined;
  /** That of the message in whose place it is, which has what it quoted already. */
  readonly position?: number | undefined;
  /** What the message has itself. */
  readonly captures?: ReadonlyArray<Capture> | undefined;
}

/**
 * Hands on what was said in threads. Whoever does it for an agent has looked whether that may read them, and says what it
 * is told there: a message in reach may quote what is not, with files of that.
 */
export class Forwards extends Context.Service<
  Forwards,
  {
    /**
     * What stands at places, as `fragmentId` writes them. A message goes with its files and captures, and what it quotes
     * goes on by itself, so that nothing is a quotation of a quotation. Files are there once more: those that are only
     * linked to are read for it, so this is nothing for a transaction.
     */
    readonly gather: (places: ReadonlyArray<string>, told?: ToldOf) => Effect.Effect<HandedOn, NotFound | Rejected>;
    /**
     * What a person quotes of other threads below their message, with the message as it quotes that. What is said of a
     * place is said of the first of its parts. Refused where one is gone.
     */
    readonly quoted: (
      text: string,
      at: QuotedFor,
    ) => Effect.Effect<{ readonly text: string; readonly handed?: HandedOn }, Rejected>;
    /** What `gather` would answer, with the files that are there. Nothing is copied. */
    readonly look: (places: ReadonlyArray<string>, told?: ToldOf) => Effect.Effect<HandedOn, NotFound>;
    /** The same once more for another message, without files that cannot be read now, whose names are in `missing`. */
    readonly again: (
      handed: HandedOn,
    ) => Effect.Effect<{ readonly handed: HandedOn; readonly missing: ReadonlyArray<string> }>;
    /** The places of all that was said at a position. */
    readonly wholeAt: (threadId: ThreadId, position: number) => Effect.Effect<ReadonlyArray<string>, NotFound>;
  }
>()("@loft/server/threads/Forwards") {}
