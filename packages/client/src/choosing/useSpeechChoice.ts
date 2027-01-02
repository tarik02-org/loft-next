import { inOrder } from "@loft/domain/modelOrders";
import type { ModelId } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import { NOTHING } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import { speechChoiceIn, speechOffersIn, speechOrderIn } from "@loft/domain/speechModels";
import type * as Thread from "@loft/domain/Thread";
import { useState } from "react";

import { useAllProfiles, useOfThreads } from "#/queries/lists.ts";
import { useSpeechModels } from "#/queries/models.ts";

/** What somebody chose for their threads, the last one first. */
const lastOf = (threads: ReadonlyArray<Thread.Thread>): ReadonlyArray<Chosen> =>
  threads
    .toSorted((one, other) => other.updatedAt - one.updatedAt)
    .flatMap(({ speechModel }) => (speechModel === undefined ? [] : [speechModel]));

interface SpeechChoiceOptions {
  /** What holds in the place. */
  readonly settings: Settings.Resolved;
  /** Chosen for this thread. */
  readonly own: Chosen | undefined;
  /** The model of the thread. */
  readonly uses: ModelId | undefined;
  readonly onChoose: (chosen: Chosen) => void;
}

/** What writes down speech in a thread, and what can be chosen for it. */
export function useSpeechChoice({ settings, own, uses, onChoose }: SpeechChoiceOptions) {
  const offers = speechOffersIn(settings, useSpeechModels(), useAllProfiles());
  const last = useOfThreads(lastOf).find((one) => inOrder(settings, offers, one).length > 0);
  const [isAsked, setIsAsked] = useState(false);

  const words = { own, last, uses };
  const chosen = speechChoiceIn(settings, words);
  const order = speechOrderIn(settings, offers, words);
  const isOn = chosen !== NOTHING && offers.models.length > 0;
  return {
    offers,
    /** Whether somebody can speak there at all. */
    isOn,
    /** What a person has said; nothing where it goes by the thread's model. */
    chosen: chosen === NOTHING ? undefined : chosen,
    /** What is asked now, one after the other; none where that has to be chosen first. */
    order,
    choose: onChoose,
    /** Has the thread keep what was used last, once somebody speaks: what another one uses since does not change it. */
    settle: () => {
      if (own === undefined && settings.speechModel === undefined && last !== undefined) {
        onChoose(last);
      }
    },
    /** Whether its list is to be open, which the microphone leads to. */
    isAsked,
    setIsAsked,
  };
}
export type SpeechChoice = ReturnType<typeof useSpeechChoice>;
