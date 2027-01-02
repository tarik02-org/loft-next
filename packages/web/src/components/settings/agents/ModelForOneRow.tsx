import type { ChoiceOfOne } from "@loft/client/models/choicesOfOne";
import { keyOfChosen } from "@loft/client/models/choicesOfOne";
import type { Chosen } from "@loft/domain/Profile";
import { NOTHING } from "@loft/domain/Settings";
import type { Said } from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, shownValue } from "@loft/ui/settingsLayout";

interface ModelForOneRowProps<One extends Chosen> {
  readonly part: SettingsPart;
  readonly said: One | typeof NOTHING | undefined;
  /** What the places above this one say. */
  readonly above: Said<One | typeof NOTHING> | undefined;
  readonly choices: ReadonlyArray<ChoiceOfOne<One>>;
  readonly onSay: (chosen: One | typeof NOTHING | undefined) => void;
}

const keyOf = (kept: Chosen | typeof NOTHING | undefined): string =>
  kept === undefined ? "" : kept === NOTHING ? NOTHING : keyOfChosen(kept);

/** What does one thing beside threads, such as to make images. */
export function ModelForOneRow<One extends Chosen>({ part, said, above, choices, onSay }: ModelForOneRowProps<One>) {
  const chosen = keyOf(shownValue(said, above));
  return (
    <SettingsRow
      {...part}
      words={`${part.words ?? ""} ${choices.find(([kept]) => keyOf(kept) === chosen)?.[1] ?? ""}`}
      {...fromOrReset(said, above?.source, () => {
        onSay(undefined);
      })}
      control={
        <Select
          aria-label={part.title}
          value={chosen}
          options={choices.map(([kept, name]) => [keyOf(kept), name] as const)}
          onChange={(key) => {
            onSay(choices.find(([kept]) => keyOf(kept) === key)?.[0]);
          }}
        />
      }
    />
  );
}
