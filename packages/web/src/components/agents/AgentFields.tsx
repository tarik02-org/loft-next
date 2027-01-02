import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { PLACE } from "@loft/domain/settingsPages";
import { Problem } from "@loft/ui/notes";
import { OpenSource, SettingsSection } from "@loft/ui/settingsLayout";
import type { ReactNode } from "react";

import { LevelLimitRow } from "#/components/levels/LevelRow.tsx";
import { EquipmentTable } from "#/components/settings/EquipmentTable.tsx";
import { AS_THERE } from "#/components/settings/LevelSelect.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { switchedPlugins } from "#/components/settings/Plugins.tsx";
import { InstructionsSection, StartingModelRow, Switches } from "#/components/settings/SettingsFields.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { usePlugins } from "#/plugins/plugins.ts";

const PARTS = {
  instructions: { ...PLACE.instructions, description: "Added to those of the place where it works." },
  ...settingsParts({
    work: { title: "Model and limit" },
    model: { title: "Model", description: "What its threads start with. You can choose another one in any thread." },
    level: {
      title: "Permission level, at most",
      description: "A limit: its threads can go less far than this, never further.",
    },
    plugins: {
      title: "Plugins",
      description: "Which ones have tools and instructions for it. What is off where it works stays off.",
    },
  }),
  equipment: {
    ...PLACE.equipment,
    description: "What it has from the start, and what it never has. What is off where it works stays off.",
  },
};

/** Leads to the same row of the place that a value is from. */
function FromRow({ row, children }: { readonly row: string; readonly children: ReactNode }) {
  const openSource = useOpenSource();
  return <OpenSource value={(source) => openSource(source, row)}>{children}</OpenSource>;
}

/** What an agent says over the place where it works. Whatever it leaves alone is as it is there. */
export function AgentFields() {
  const place = usePlaceSettings();
  const { settings, local, inherited, problem, change } = place;
  const { infos = [] } = usePlugins();
  const openPlugins = useOpenSource("plugins");

  return (
    <>
      <Problem error={problem} />
      <FromRow row={PLACE.instructions.id}>
        <InstructionsSection
          part={PARTS.instructions}
          name="instructions"
          prefix="Added to those from"
          placeholder="What it does, how it works, what it answers with"
        />
      </FromRow>
      <SettingsSection {...PARTS.work}>
        <FromRow row={PLACE.newThreads.id}>
          <StartingModelRow part={PARTS.model} placeholder={AS_THERE} />
        </FromRow>
        <LevelLimitRow
          part={PARTS.level}
          said={settings.level}
          onSay={(level) => {
            change(withSaid(settings, { level }));
          }}
        />
      </SettingsSection>
      <FromRow row={PLACE.equipment.id}>
        <EquipmentTable part={PARTS.equipment} place={place} />
      </FromRow>
      <OpenSource value={openPlugins}>
        <Switches
          part={PARTS.plugins}
          things={switchedPlugins(infos, settings, inherited).map(({ id, name, description }) => ({
            name: id,
            title: name,
            description,
          }))}
          own={local.plugins ?? {}}
          inherited={inherited.plugins}
          usual
          left={AS_THERE}
          onChange={(plugins) => {
            change(withSaid(settings, { plugins }));
          }}
        />
      </OpenSource>
    </>
  );
}
