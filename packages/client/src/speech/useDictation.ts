import type { ModelId } from "@loft/domain/Model";
import { useStart } from "@loft/plugin/client/start";
import { usePlaceStore } from "@loft/plugin/client/view";
import { useEffect, useEffectEvent, useMemo } from "react";
import { useStore } from "zustand";

import type { Telling } from "#/message/telling.ts";
import { dictationsHere } from "#/speech/dictationsHere.ts";
import { goesOn, isHeard } from "#/speech/dictations.ts";
import type { SpokenField, Taken } from "#/speech/dictations.ts";

interface DictationOptions extends Omit<SpokenField, "place"> {
  /** What the message is kept by. */
  readonly name: string;
  /** Whether the person has the field before them: nobody is recorded who does not see it. */
  readonly isShown: boolean;
  readonly tell: Telling;
  /** Takes what is written out of the field. */
  readonly take: () => Taken;
}

/** What is spoken into a field, and what of it is not written down yet. */
export function useDictation({ key, name, isShown, tell, take, ...given }: DictationOptions) {
  const store = usePlaceStore();
  const start = useStart();
  const spoken = useEffectEvent(given.spoken);
  const insert = useEffectEvent(given.insert);
  const place = useMemo(() => ({ store, name }), [store, name]);
  const all = useStore(dictationsHere.store).filter(({ draft }) => draft === key);
  // Whoever speaks has to see that, also while an older one is written down.
  const current = all.find(isHeard) ?? all.find(goesOn);
  const field: SpokenField = { key, place, spoken: given.spoken, insert: given.insert };

  useEffect(
    () =>
      dictationsHere.addField({
        key,
        place,
        spoken: () => spoken(),
        insert: (text) => insert(text),
      }),
    [key, place],
  );
  useEffect(() => {
    start(dictationsHere.find({ key, place }));
  }, [key, place, start]);
  const letGo = useEffectEvent(() => {
    if (current !== undefined) {
      dictationsHere.end(current.id);
    }
  });
  useEffect(() => (isShown ? () => letGo() : undefined), [isShown]);

  return {
    /** The one that goes on. */
    current,
    /** Those that somebody has to decide about. */
    waiting: all.filter((one) => !goesOn(one)),
    begin: () => {
      dictationsHere.begin(field, tell);
    },
    end: () => {
      letGo();
    },
    send: (id: string) => {
      dictationsHere.send(id, take);
    },
    drop: (id: string) => {
      dictationsHere.drop(id, tell);
    },
    again: (id: string, model?: ModelId) => {
      dictationsHere.again(id, given.spoken(), model);
    },
  };
}
