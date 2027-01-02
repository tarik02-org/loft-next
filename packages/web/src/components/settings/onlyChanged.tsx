import { Button } from "@loft/ui/button";
import { ListFilterIcon } from "lucide-react";

// Of whatever has settings over those of another place: only what it changes itself.

interface ChangedButtonProps {
  readonly isOn: boolean;
  /** Whether a phone has room for its icon alone. */
  readonly compact?: boolean | undefined;
  readonly onToggle: () => void;
}

export const ChangedButton = ({ isOn, compact = false, onToggle }: ChangedButtonProps) => (
  <Button
    size="sm"
    variant={isOn ? "default" : "ghost-muted"}
    aria-label="Changed"
    className={compact ? "max-md:size-9 max-md:px-0" : undefined}
    aria-pressed={isOn}
    onClick={onToggle}
  >
    <ListFilterIcon aria-hidden className={compact ? undefined : "max-md:hidden"} />
    <span className={compact ? "max-md:sr-only" : undefined}>Changed</span>
  </Button>
);

interface NoneFoundProps {
  readonly says: string;
  /** The way out. */
  readonly action: string;
  readonly onAct: (() => void) | undefined;
}

/** In place of settings, where none are to be shown. */
export const NoneFound = ({ says, action, onAct }: NoneFoundProps) => (
  <div role="status" className="flex flex-col items-center gap-3 py-16 text-sm">
    <p className="text-center text-pretty wrap-anywhere text-muted-foreground">{says}</p>
    <Button size="sm" variant="outline" onClick={onAct}>
      {action}
    </Button>
  </div>
);

export const NOTHING_CHANGED = { says: "No settings changed here.", action: "Show all settings" } as const;
