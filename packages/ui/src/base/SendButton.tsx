import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";
import { ArrowUpIcon, PlayIcon, SquareIcon } from "lucide-react";

/** The one button of a field that does what it is for. */
export const ROUND =
  "flex size-8 shrink-0 items-center justify-center rounded-full shadow-xs outline-none transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none";

export interface GoingOn {
  readonly run: () => void;
  readonly isPending: boolean;
  /** Why the agent could not now. */
  readonly problem: string | undefined;
}

interface SendButtonProps {
  /** Whether nothing is written yet. */
  readonly isEmpty: boolean;
  readonly isReady: boolean;
  readonly onSend: () => void;
  /** Given while the agent works. */
  readonly onStop: (() => void) | undefined;
  /** Said of stopping, with the keys for it. */
  readonly stopSays: string;
  /** Given while the agent has something to go on with. */
  readonly goOn: GoingOn | undefined;
  /** Leads back to the field, as the button goes with what it was pressed for. */
  readonly onLeave: () => void;
}

/** One button: it stops the agent, or has it go on, until there is something to send. */
export function SendButton({ isEmpty, isReady, onSend, onStop, stopSays, goOn, onLeave }: SendButtonProps) {
  const continuing = isEmpty ? goOn : undefined;
  return onStop !== undefined && isEmpty ? (
    <Tip says={stopSays}>
      <button
        type="button"
        aria-label="Stop"
        className={cn(ROUND, "bg-destructive/90 text-white shadow-destructive/24 hover:bg-destructive")}
        onClick={onStop}
      >
        <SquareIcon className="size-3 fill-current" />
      </button>
    </Tip>
  ) : (
    <Tip says={continuing === undefined ? undefined : (continuing.problem ?? "Continue")}>
      <button
        type="button"
        aria-label={continuing === undefined ? "Send" : "Continue"}
        disabled={continuing === undefined ? !isReady : continuing.isPending}
        // One that cannot be pressed says why, for which it has to be heard and pointed at.
        aria-disabled={continuing?.problem === undefined ? undefined : true}
        className={cn(
          ROUND,
          "bg-primary text-primary-foreground enabled:shadow-primary/24 hover:bg-primary/90 disabled:bg-foreground/12 disabled:text-muted-foreground",
          "aria-disabled:cursor-default aria-disabled:bg-foreground/12 aria-disabled:text-muted-foreground aria-disabled:shadow-none aria-disabled:hover:scale-100",
        )}
        onClick={({ detail }) => {
          if (continuing === undefined) {
            onSend();
          } else if (continuing.problem === undefined) {
            continuing.run();
            if (detail === 0) {
              // By a key: the button is gone once the agent works.
              onLeave();
            }
          }
        }}
      >
        {continuing === undefined ? (
          <ArrowUpIcon className="size-4" />
        ) : (
          <PlayIcon className="size-3.5 translate-x-px fill-current" />
        )}
      </button>
    </Tip>
  );
}
