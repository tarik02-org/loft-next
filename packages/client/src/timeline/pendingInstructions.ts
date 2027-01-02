import type * as Thread from "@loft/domain/Thread";
import type { PendingInstructions } from "@loft/domain/ThreadContext";

import { makeAbove } from "#/timeline/pendingPlace.ts";
import type { PendingRow } from "#/timeline/pendingPlace.ts";
import type { RowOf } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/** What the row says, before the agent has them and after. */
export const instructionsLabel = (isCleared: boolean | undefined): string =>
  isCleared === true ? "Instructions cleared" : "Instructions updated";

/** What goes with the next message, as it was first read. */
interface Read {
  readonly pending: PendingInstructions;
  /** The last position that the thread had then. */
  readonly upTo: number;
}

interface Now {
  readonly turns: ReadonlyArray<Pick<Thread.Turn, "items">>;
  /** Messages that no agent has taken yet. */
  readonly sent: ReadonlyArray<Pick<RowOf<"user">, "id" | "waits">>;
  readonly expanded: boolean;
}

/** They are read again only a moment after the agent has them. The note is at the end of a turn, and the next one begins. */
const isTaken = ({ upTo }: Read, turns: Now["turns"]): boolean =>
  turns
    .slice(-2)
    .some(({ items }) => items.some(({ position, content }) => position > upTo && content._tag === "Instructions"));

/** For one thread again and again, with what the server says of them, which is nothing until it has answered. */
export function makePendingNote() {
  const aboveOf = makeAbove();
  let read: Read | undefined;
  let last: (PendingRow & { readonly row: RowOf<"note"> }) | undefined;
  return (said: PendingInstructions | null | undefined, { turns, sent, expanded }: Now): PendingRow | undefined => {
    if (said === null) {
      // The agent may have taken them with their message a moment ago, which the thread tells by itself.
      const isOnItsWay = last?.row.isPending === false && sent.some(({ id }) => id === last?.above);
      read = isOnItsWay ? read : undefined;
    } else if (said !== undefined && said !== read?.pending) {
      // The same once more after a note of them came is not what that note was of.
      const isSame = last !== undefined && said.text === last.row.text;
      read = { pending: said, upTo: isSame && read ? read.upTo : (turns.at(-1)?.items.at(-1)?.position ?? 0) };
    }
    if (read === undefined || isTaken(read, turns)) {
      last = undefined;
      aboveOf(undefined, []);
      return last;
    }
    const { text, cleared, carrier } = read.pending;
    const above = aboveOf(carrier, sent);
    // A message that is held waits for the next one, before which it goes.
    const isPending = above === undefined || sent.every(({ waits }) => waits?.isHeld === true);
    // A row that is another one is measured again.
    const isSame = last?.row.text === text && last.row.expanded === expanded && last.row.isPending === isPending;
    const row: RowOf<"note"> =
      last !== undefined && isSame
        ? last.row
        : {
            kind: "note",
            id: RowId.PENDING_INSTRUCTIONS,
            at: 0,
            label: instructionsLabel(cleared),
            text,
            item: undefined,
            isPending,
            expanded,
          };
    last = { row, above };
    return last;
  };
}
