import type { Stand } from "@loft/client/projects/standing";
import { Button } from "@loft/ui/button";
import { CircleQuestionMarkIcon } from "lucide-react";

import { Sign } from "#/components/sidebar/marks.tsx";

const SIGNS: ReadonlyArray<{ readonly stand: Stand; readonly says: string }> = [
  { stand: { state: "working" }, says: "The agent is working" },
  { stand: { state: "needsYou" }, says: "It needs your answer" },
  { stand: { state: "finished", unread: true }, says: "It has finished" },
];

/** What the signs of rows say. */
export const SignsPicture = () => (
  <ul className="mt-2 grid gap-1">
    {SIGNS.map(({ stand, says }) => (
      <li key={stand.state} className="flex items-center gap-2">
        <span aria-hidden inert>
          <Sign stand={stand} />
        </span>
        {says}
      </li>
    ))}
  </ul>
);

/** A card as agents ask with, to look at. */
export const AskPicture = () => (
  <div
    aria-hidden
    inert
    className="mt-2.5 grid gap-2.5 rounded-xl border border-warning/40 bg-background px-3 py-2.5 text-foreground"
  >
    <p className="flex items-center gap-2 font-medium">
      <CircleQuestionMarkIcon className="size-4 shrink-0 text-warning" />
      Push the branch to GitHub?
    </p>
    <div className="flex gap-2">
      <Button size="xs">Allow</Button>
      <Button size="xs" variant="ghost-muted">
        Decline…
      </Button>
    </div>
  </div>
);
