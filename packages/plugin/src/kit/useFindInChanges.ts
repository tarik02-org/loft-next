import type { CodeAnchor } from "@loft/domain/codeAnchor";
import { SIDES } from "@loft/domain/commentedLines";
import type { ChangesViewHandle } from "@loft/ui/ChangesView";
import { afterDrawn } from "@loft/ui/ChangesView";
import type { Kept } from "@loft/ui/kept";
import { useEffect, useEffectEvent, useMemo } from "react";
import type { RefObject } from "react";

import { depthOf, findInChanges, firstFoundFrom, isFirstSure, isSameFound } from "../client/foundInChanges.ts";
import type { FoundInChanges, LookedThrough } from "../client/foundInChanges.ts";
import { useFindBar, useLooking } from "./find.ts";

const NOTHING: ReturnType<typeof findInChanges> = { found: [], awaited: [], lacks: undefined };

interface FindOptions extends Omit<LookedThrough, "files"> {
  /** Those that are shown; nothing while the view is not there. */
  readonly files: LookedThrough["files"] | undefined;
  readonly viewer: RefObject<ChangesViewHandle | null>;
  /** Where the view is scrolled to. */
  readonly scroll: Kept<CodeAnchor | undefined>;
  /** Has the lines of a file be there, and unfolds it. */
  readonly onReveal: (path: string) => void;
  /** Whether somebody looks through all files, also those that are folded or far away. */
  readonly onLook?: ((isLooking: boolean) => void) | undefined;
}

/** Looks for words in the names of changed files and in all their lines, with the keys that do it in a thread. */
export function useFindInChanges({ files, loaded, errors, isCut, viewer, scroll, onReveal, onLook }: FindOptions) {
  const looking = useLooking<FoundInChanges>(() => {
    const anchor = scroll.read();
    return anchor === undefined || files === undefined
      ? 0
      : depthOf(
          files,
          anchor.path,
          anchor.line === null ? undefined : { side: SIDES[anchor.line.side], number: anchor.line.number },
          loaded.get(anchor.path),
        );
  });
  const { phrase, chosen, from, isOpen } = looking;
  const result = useMemo(
    () => (phrase === "" || files === undefined ? NOTHING : findInChanges({ files, loaded, errors, isCut }, phrase)),
    [files, loaded, errors, isCut, phrase],
  );
  const { found, awaited, lacks } = result;
  const first = firstFoundFrom(found, from);
  const chosenAt = chosen?.phrase === phrase ? found.findIndex((one) => isSameFound(one, chosen.one)) : -1;
  const number = chosenAt !== -1 ? chosenAt : isFirstSure(result, from) ? first : undefined;
  const current = number === undefined ? undefined : found[number];

  const tellLooking = useEffectEvent((isLooking: boolean) => onLook?.(isLooking));
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    tellLooking(true);
    return () => {
      tellLooking(false);
    };
  }, [isOpen]);

  const key =
    current === undefined
      ? undefined
      : JSON.stringify([phrase, current.path, current.place, current.nth, chosen?.step]);
  const show = useEffectEvent(() => {
    if (current !== undefined) {
      onReveal(current.path);
      // It has the file unfolded only then.
      afterDrawn(() => viewer.current?.showFound(current));
    }
  });
  useEffect(() => {
    if (key !== undefined) {
      show();
    }
  }, [key]);

  const start = () => {
    looking.start();
  };
  return {
    start,
    words: useMemo(() => (phrase === "" ? undefined : { phrase, current }), [phrase, current]),
    bar: useFindBar(looking, {
      label: "Find in the changes",
      phrase,
      total: phrase === "" ? undefined : found.length,
      number: current === undefined ? undefined : number,
      at: current?.at,
      waitsFor: phrase !== "" && awaited.length > 0 ? "more" : undefined,
      lacks,
      beside: (by) => found[number === undefined ? first : (number + by + found.length) % found.length],
      start: files === undefined ? undefined : start,
      onClose: () => {
        viewer.current?.focus();
      },
    }),
  };
}
