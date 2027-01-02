import { placeLabel } from "@loft/domain/LineComment";
import { Tip } from "@loft/ui/Tip";
import type { ReactNode } from "react";

import type { Discussion } from "../client/reviews.ts";

interface ThreadHeadProps {
  readonly thread: Discussion;
  readonly children?: ReactNode;
}

/** Which code a thread is about. */
export const ThreadHead = ({ thread: { path, line, place, isOutdated, isResolved }, children }: ThreadHeadProps) => (
  <div className="flex min-h-8 min-w-0 items-center gap-2 bg-muted/40 px-3 text-xs text-muted-foreground">
    <Tip says={path} whenCut>
      <span data-find="" className="min-w-0 truncate font-mono">
        {path}
        {place === undefined ? (line === null ? "" : `:${line}`) : ` at ${placeLabel(place)}`}
      </span>
    </Tip>
    {isOutdated && <span className="shrink-0">Outdated</span>}
    {isResolved && <span className="shrink-0">Resolved</span>}
    <span className="ml-auto shrink-0">{children}</span>
  </div>
);
