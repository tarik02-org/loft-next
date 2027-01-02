import * as Effect from "effect/Effect";
import type { SearchFor } from "@loft/domain/Search";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";

/** What was said and called in all threads. Older answers stay until the new one is here. */
export const useFound = (wanted: SearchFor) =>
  useQuery({
    queryKey: [...KEYS.search, wanted],
    queryFn: ({ signal }) => ask(loft["search.find"](wanted), { signal }),
    enabled: wanted.words !== "",
    placeholderData: keepPreviousData,
    gcTime: 0,
  });

/**
 * Where a phrase is in a thread that has items up to `last`. The answer says for which phrase it is, as the one before
 * stays until it is here.
 */
export const usePhraseInThread = (threadId: Thread.ThreadId, phrase: string, last: number) =>
  useQuery({
    queryKey: [...KEYS.find, threadId, phrase, last],
    queryFn: ({ signal }) =>
      ask(
        Effect.map(loft["search.inThread"]({ threadId, words: phrase }), (matches) => ({ phrase, matches })),
        { signal },
      ),
    enabled: phrase !== "",
    placeholderData: keepPreviousData,
    gcTime: 0,
  });
