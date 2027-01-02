import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { XIcon } from "lucide-react";

import { begin, useBegun, useProgress } from "#/components/onboarding/progress.ts";
import type { Progress } from "#/components/onboarding/progress.ts";

const RESUME = "Resume setup tour";
const OFFERS: Readonly<Record<Exclude<Progress, "new" | "done">, readonly [title: string, detail: string]>> = {
  plugins: [RESUME, "Plugins"],
  models: [RESUME, "Models"],
  environments: [RESUME, "Environments"],
  coding: [RESUME, "Coding"],
  chats: [RESUME, "Chats"],
  security: [RESUME, "Passkey"],
  composer: [RESUME, "First thread"],
  look: ["Take a look around", "What is where in Loft"],
};

/** The way back to a setup that somebody has left, and after that to a look around. */
export function TourChip({ className }: { readonly className?: string }) {
  const [progress, keep] = useProgress();
  const isGoing = useBegun() !== undefined;
  if (isGoing || progress === "new" || progress === "done") {
    return null;
  }

  const [title, detail] = OFFERS[progress];
  return (
    <div
      className={cn(
        "flex items-center rounded-(--control-radius) border border-primary/35 bg-chosen px-2.5 py-1.5",
        className,
      )}
    >
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer text-start text-xs font-medium hover:underline"
        onClick={() => {
          begin(progress);
        }}
      >
        {title}
        <span className="block truncate font-normal text-muted-foreground">{detail}</span>
      </button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Dismiss"
        onClick={() => {
          keep("done");
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}
