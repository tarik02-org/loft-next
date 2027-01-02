import { useContext, useLayoutEffect, useRef } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

/** For a row that is the last there is, so that what it unfolds does not come out of sight. Called as it is pressed. */
export function useOpenedAtEnd(isOpen: boolean): () => void {
  const { toEnd } = useContext(TimelineContext);
  const isOpening = useRef(false);

  useLayoutEffect(() => {
    if (isOpen && isOpening.current) {
      toEnd();
    }
    isOpening.current = false;
  }, [isOpen, toEnd]);

  return () => {
    isOpening.current = !isOpen;
  };
}
