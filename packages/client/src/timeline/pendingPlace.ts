import type { Row, RowOf } from "#/timeline/row.ts";

type Message = Pick<RowOf<"user">, "id" | "waits">;

/** A row that is there before what it goes with is taken, and the waiting message that it stands above; else it is last. */
export interface PendingRow {
  readonly row: Row;
  readonly above: string | undefined;
}

/**
 * For one such row again and again: the message that it goes with. The server says which one it is, a moment after this
 * page has sent it. Until then it is the one that it was, or the first that the server has not told of.
 */
export function makeAbove() {
  let last: string | undefined;
  return (carrier: string | undefined, sent: ReadonlyArray<Message>): string | undefined => {
    const found =
      sent.find(({ waits }) => waits !== undefined && waits.id === carrier) ??
      sent.find(({ id }) => id === last) ??
      sent.find(({ waits }) => waits === undefined);
    last = found?.id;
    return last;
  };
}
