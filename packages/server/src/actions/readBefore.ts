import type { NotFound, Rejected } from "@loft/domain/error";
import type { FolderAt } from "@loft/domain/Project";
import type { SendMessage } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Folders } from "../folders/Folders.ts";
import type { Party } from "../history/Mark.ts";
import { Forwards } from "../threads/Forwards.ts";
import type { QuotedFor } from "../threads/Forwards.ts";
import type { MeantFolder, SentMessage } from "../threads/Threads.ts";

/** What there is to know of a folder. One whose computer is away by now is spoken of all the same. */
const seenOf = Effect.fnUntraced(function* (
  folder: FolderAt,
): Effect.fn.Return<MeantFolder, NotFound, Catalog | Folders> {
  const { name: environment } = yield* (yield* Catalog).environment(folder.environmentId);
  const seen = yield* Effect.option((yield* Folders).look(folder));
  return { ...folder, environment, ...(seen._tag === "None" ? {} : { seen: seen.value }) };
});

/**
 * A person's message with what is to be read for it: what it quotes of other threads, and the folders that it is about.
 * That is done before anything is stored, as files may take long and environments too. Words that a program sends may be
 * those of others, and take nothing along.
 */
export const readBefore = Effect.fn("readBefore")(function* (
  { folders = [], ...message }: SendMessage,
  { through, ...at }: Omit<QuotedFor, "captures"> & { readonly through: Party | undefined },
): Effect.fn.Return<SentMessage, NotFound | Rejected, Catalog | Folders | Forwards> {
  return {
    ...message,
    ...(through === undefined
      ? yield* (yield* Forwards).quoted(message.text, { ...at, captures: message.captures })
      : {}),
    ...(folders.length === 0 ? {} : { folders: yield* Effect.forEach(folders, seenOf, { concurrency: "unbounded" }) }),
    through,
  };
});
