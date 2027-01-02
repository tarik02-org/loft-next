import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";
import { AUTHORS } from "@loft/domain/Citation";
import type { Citation, Step } from "@loft/domain/Citation";
import { evidentSecret } from "@loft/domain/evidentSecret";
import type { Speaker } from "@loft/domain/Speaker";
import type { Mention } from "@loft/domain/Mention";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Fragment } from "@loft/domain/Reference";
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";

import { KEYS } from "#/connection/keys.ts";
import { useBringThreads, useTitleOf } from "#/queries/broughtThreads.ts";
import { useThreads } from "#/queries/lists.ts";
import { ThreadIdContext } from "#/thread/longParts.ts";
import { quotationsOf } from "#/thread/quotations.ts";
import type { Quotation, SaidBy } from "#/thread/quotations.ts";
import { readReference } from "#/thread/showReference.ts";

/** What a message has quoted, which stays when its thread is gone. */
export const CitedContext = createContext<ReadonlyArray<Citation>>([]);
/**
 * Whether the server may be asked what stands at a place that is not among those: only for what the person writes, who may
 * read all of it. What an agent links to counts as said only if the server has looked at it for that agent.
 */
export const OfPersonContext = createContext(false);

export type CitedPlace = Pick<Mention, "id" | "label">;

export interface CitedWords {
  readonly words: string;
  /** Whether that is what was said there. Otherwise it is only what the text calls it. */
  readonly isKnown: boolean;
  /** When it was said, in milliseconds since the epoch. */
  readonly at?: number;
  /** What came with it. */
  readonly files?: Citation["files"];
  readonly who?: Speaker;
  /** The title of the thread they are from, if that is another one. */
  readonly thread?: string | null | undefined;
  /** Set if they came here through several places. */
  readonly way?: ReadonlyArray<Step> | undefined;
}

/** What a message has quoted, where it may have no words: for them stands what its text calls it. */
export const citedAs = (cited: Citation, label: string): CitedWords & Pick<Citation, "id"> => ({
  ...cited,
  words: cited.words === "" ? label : cited.words,
  isKnown: true,
});

/** What is known of the words at a place: from the message, or else from the thread; at least how they begin. */
export function useCited({ id, label }: CitedPlace): CitedWords {
  const cited = useContext(CitedContext).find((one) => one.id === id);
  const isOfPerson = useContext(OfPersonContext);
  const here = useContext(ThreadIdContext);
  const fragment = parseFragmentId(id);
  const { data } = useQuery({
    queryKey: [...KEYS.reference, id],
    queryFn: () =>
      fragment === undefined ? null : ask(Effect.map(readReference(fragment), ({ reference }) => reference)),
    enabled: cited === undefined && fragment !== undefined && isOfPerson,
    // What was said never changes.
    staleTime: Infinity,
    retry: false,
  });
  const from = data?.threadId === here ? undefined : data?.threadId;
  const title = useTitleOf(from);
  if (cited !== undefined) {
    return citedAs(cited, label);
  }
  if (data === undefined || data === null || !isOfPerson) {
    return { words: label, isKnown: false };
  }
  const thread = from === undefined ? null : title;
  return {
    words:
      evidentSecret(data.words) !== undefined
        ? "Left out because it contains a secret"
        : data.words === ""
          ? label
          : data.words,
    isKnown: true,
    who: data.who,
    at: data.at,
    thread,
    way: data.way,
  };
}

/**
 * What a message has quoted, where nothing is said of any of it here: then what is from one message stands together.
 * Nothing if something is, or if the message does not have all of it.
 */
export function useQuotations(
  places: ReadonlyArray<CitedPlace & { readonly comment: string }>,
): ReadonlyArray<Quotation> | undefined {
  const all = useContext(CitedContext);
  const known = places.flatMap(({ id, label, comment }) => {
    const cited = comment === "" ? all.find((one) => one.id === id) : undefined;
    return cited === undefined ? [] : [citedAs(cited, label)];
  });
  return known.length === places.length ? quotationsOf(known) : undefined;
}

/** Where quoted words lead: to where they were said, or to the next place on their way that there is still. */
export function useSaidAt(places: ReadonlyArray<string>): Fragment | undefined {
  const fragments = places.map(parseFragmentId);
  useBringThreads(fragments.map((fragment) => fragment?.threadId));
  const threads = useThreads();
  return fragments.find((fragment) => threads.some((one) => one.id === fragment?.threadId));
}

/** Whose they are and where they were said; nothing for an answer of the agent here, which is what one mostly cites. */
export const fromOf = ({ who, title }: Pick<SaidBy, "title" | "who">): ReadonlyArray<string> =>
  [who === undefined || (who === "agent" && title === "") ? "" : AUTHORS[who], title].filter((one) => one !== "");
