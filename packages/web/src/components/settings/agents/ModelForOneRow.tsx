import { ModelId } from "@loft/domain/Model";
import { NOTHING } from "@loft/domain/Settings";
import type { ModelForOne, Said } from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, shownValue } from "@loft/ui/settingsLayout";

interface ModelForOneRowProps {
  readonly part: SettingsPart;
  readonly said: ModelForOne | undefined;
  /** What the places above this one say. */
  readonly above: Said<ModelForOne> | undefined;
  /** What can be chosen, by what is kept, with what each is called; `""` is to choose nothing. */
  readonly choices: ReadonlyArray<readonly [value: string, name: string]>;
  readonly onSay: (chosen: ModelForOne | undefined) => void;
}

/** What does one thing beside threads, such as to make images. */
export function ModelForOneRow({ part, said, above, choices, onSay }: ModelForOneRowProps) {
  const chosen = shownValue(said, above);
  return (
    <SettingsRow
      {...part}
      words={`${part.words ?? ""} ${choices.find(([value]) => value === chosen)?.[1] ?? ""}`}
      {...fromOrReset(said, above?.source, () => {
        onSay(undefined);
      })}
      control={
        <Select
          aria-label={part.title}
          value={chosen ?? ""}
          options={choices}
          onChange={(value) => {
            onSay(value === "" ? undefined : value === NOTHING ? NOTHING : ModelId.make(value));
          }}
        />
      }
    />
  );
}
