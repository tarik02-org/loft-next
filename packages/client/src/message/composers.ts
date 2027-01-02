import type { Mention } from "@loft/domain/Mention";
import type { Capture } from "@loft/plugin/client/Capture";
import type { DraftLineComment, LineComments } from "@loft/plugin/client/lineComments";
import { makeWanted } from "@loft/plugin/client/wanted";
import * as Effect from "effect/Effect";
import { createStore } from "zustand";

import { here } from "#/connection/place.ts";
import type { Place } from "#/connection/place.ts";

/** A message field that is there, for menus elsewhere that put something in it. */
export interface ComposerHandle {
  readonly focusForCitation: () => void;
  /** For words that are from nowhere in a thread. */
  readonly insertQuote: (text: string) => void;
  /** Cites places in threads below the text, and lets the person say something of the last. */
  readonly insertCitations: (mentions: ReadonlyArray<Mention>) => void;
  readonly insertMention: (mention: Mention) => void;
  readonly attach: (capture: Capture) => void;
  /** Comments on lines may be written where the lines are, so nobody is led here. */
  readonly changeLineComments: (
    change: (comments: ReadonlyArray<DraftLineComment>) => ReadonlyArray<DraftLineComment>,
  ) => void;
  /** Brings the field in sight. */
  readonly show: () => void;
}

const NONE: ReadonlyArray<DraftLineComment> = [];

/** The message fields that are there, and what is said of lines in them. */
export function makeComposers(onNextFrame: Place["onNextFrame"]) {
  /** The one that somebody was at last is the last one, and those that nobody was at are before all others. */
  let mounted: ReadonlyArray<ComposerHandle> = [];
  /** What is for the next field that comes. */
  let waiting: ReadonlyArray<(handle: ComposerHandle) => void> = [];

  /** The field somebody was at last, or any there is. */
  const current = (): ComposerHandle | undefined => mounted.at(-1);

  /** Gives something to the current field, or to the one that comes when `open` was called. */
  const handOver = (give: (handle: ComposerHandle) => void, open: () => void): void => {
    const handle = current();
    if (handle === undefined) {
      waiting = [...waiting, give];
      open();
    } else {
      give(handle);
    }
  };

  const commentsOf = new Map<ComposerHandle, ReadonlyArray<DraftLineComment>>();
  /** Those of all fields. */
  const comments = createStore(() => NONE);
  const changeIn = (key: string, change: (comment: DraftLineComment) => ReadonlyArray<DraftLineComment>) => {
    const [handle] = [...commentsOf].find(([, own]) => own.some((one) => one.key === key)) ?? [];
    handle?.changeLineComments((own) => own.flatMap((one) => (one.key === key ? change(one) : [one])));
  };

  return {
    register: (handle: ComposerHandle): (() => void) => {
      mounted = [handle, ...mounted];
      // React may take a field away at once and make it again, and what was put in the first would be lost.
      const forget = onNextFrame(() => {
        const given = waiting;
        waiting = [];
        for (const give of given) {
          give(handle);
        }
      });
      return () => {
        forget();
        mounted = mounted.filter((one) => one !== handle);
      };
    },
    /** Called when somebody goes to write in it, and when its conversation comes in sight. */
    note: (handle: ComposerHandle): void => {
      if (mounted.includes(handle)) {
        mounted = [...mounted.filter((one) => one !== handle), handle];
      }
    },
    current,
    handOver,
    /** Called with the comments that a field has now, and without any when it goes. */
    noteLineComments: (handle: ComposerHandle, own: ReadonlyArray<DraftLineComment> = NONE): void => {
      if ((commentsOf.get(handle) ?? NONE) === own) {
        return;
      }
      if (own.length === 0) {
        commentsOf.delete(handle);
      } else {
        commentsOf.set(handle, own);
      }
      comments.setState([...commentsOf.values()].flat(), true);
    },
    /** What is said of lines in all messages that are written now; `open` makes a field when there is none. */
    lineCommentsWith: (open: () => void): LineComments => ({
      store: comments,
      add: (added, { goes }) => {
        const isThere = current() !== undefined;
        if (isThere || goes) {
          handOver((handle) => {
            handle.changeLineComments((own) => [...own, ...added]);
            if (goes) {
              handle.show();
            }
          }, open);
        }
        return isThere;
      },
      change: (key, change) => {
        changeIn(key, (comment) => [{ ...comment, ...change }]);
      },
      remove: (key) => {
        changeIn(key, () => []);
      },
    }),
  };
}
/** By the key of a quote: the person says something of it next, in the field that it comes to. */
export const wantedComment = makeWanted<string, object>();

export const composers = makeComposers((then) => Effect.runSync(here).onNextFrame(then));
