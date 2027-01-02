import { LEVELS } from "@loft/client/equipment/equipment";
import { Level } from "@loft/domain/Equipment";
import { Select } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";

/** What an agent says by saying nothing. */
export const AS_THERE = "As where it works";

interface LevelSelectProps {
  readonly label: string;
  /** Whether the place that is changed says it. */
  readonly isSaid: boolean;
  /** Nothing for an agent that leaves it to the place where it works. */
  readonly level: Level | undefined;
  readonly onSay: (level: Level) => void;
}

/** How usual something is, muted where that is said elsewhere. */
export const LevelSelect = ({ label, isSaid, level, onSay }: LevelSelectProps) => (
  <Select<Level | "">
    aria-label={label}
    className={cn(level === undefined ? "w-44" : "w-36", !isSaid && "text-muted-foreground")}
    options={[
      ...(level === undefined ? [["", AS_THERE] as const] : []),
      ...Level.literals.map((one) => [one, LEVELS[one]] as const),
    ]}
    value={level ?? ""}
    onChange={(next) => {
      if (next !== "") {
        onSay(next);
      }
    }}
  />
);
