import { useLevels, useSettings } from "@loft/client/queries/lists";
import { levelNamed } from "@loft/domain/Level";
import { visibleLevels } from "@loft/domain/LevelList";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LevelIcon, LevelName } from "@loft/ui/LevelIcon";
import { Select } from "@loft/ui/select";
import { shownValue, fromOrReset, OpenSource, SettingsRow } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";

import { useOpenSource } from "#/components/settings/useOpenSource.ts";

interface LevelRowProps {
  readonly part: SettingsPart;
  readonly said: LevelId | undefined;
  readonly above?: Settings.Said<LevelId> | undefined;
  readonly onSay: (level: LevelId | undefined) => void;
}

/** The level that a place says. */
export function LevelRow({ part, said, above, onSay }: LevelRowProps) {
  const made = useLevels();
  const visible = visibleLevels(made, useSettings());
  const chosen = levelNamed(made, shownValue(said, above) ?? USUAL_LEVEL);

  // Beside the rules, and not with the other settings of a place.
  const openSource = useOpenSource("permissions");
  return (
    <OpenSource value={openSource}>
      <SettingsRow
        {...part}
        {...fromOrReset(said, above?.source, () => {
          onSay(undefined);
        })}
        control={
          <Select
            aria-label={part.title}
            disabled={visible.length === 0}
            value={chosen.id}
            says={<LevelName level={chosen} />}
            options={visible.map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const)}
            onChange={onSay}
          />
        }
      />
    </OpenSource>
  );
}

const NO_LIMIT = "";

/** How far threads of an agent may go: a limit beside what holds where they work, and no value in place of that. */
export function LevelLimitRow({ part, said, onSay }: Omit<LevelRowProps, "above">) {
  const made = useLevels();
  const visible = visibleLevels(made, useSettings());
  // One that is hidden since stays, until another is chosen.
  const offered =
    said === undefined || visible.some(({ id }) => id === said) ? visible : [...visible, levelNamed(made, said)];

  return (
    <SettingsRow
      {...part}
      {...fromOrReset(said, undefined, () => {
        onSay(undefined);
      })}
      control={
        <Select<LevelId | typeof NO_LIMIT>
          aria-label={part.title}
          className={cn(said === undefined && "text-muted-foreground")}
          value={said ?? NO_LIMIT}
          options={[
            [NO_LIMIT, "No limit of its own"],
            ...offered.map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const),
          ]}
          onChange={(level) => {
            onSay(level === NO_LIMIT ? undefined : level);
          }}
        />
      }
    />
  );
}
