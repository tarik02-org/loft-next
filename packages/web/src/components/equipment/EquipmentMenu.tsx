import { useEquipmentChoice } from "@loft/client/choosing/equipmentChoice";
import type { Written } from "@loft/client/equipment/equipment";
import type { Instance } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { useState } from "react";

import { EquipmentControl } from "#/components/equipment/EquipmentControl.tsx";
import type { ControlOfEnvironments, Opened } from "#/components/equipment/EquipmentControl.tsx";
import { useConversation } from "#/dock/panel.ts";

interface EquipmentMenuProps extends Omit<ControlOfEnvironments, "zoneId" | "projectId"> {
  /** Where it is brought in: a project, or what will be one. With `ofThread`, as that thread has it. */
  readonly at: Written;
  readonly settings: Settings.Resolved;
  /** While what was chosen last is on its way. */
  readonly isBusy?: boolean;
  /** Brings it in, or sends it away. */
  readonly onSay: (instance: Instance, isHere: boolean) => void;
  /** On a phone, for where the control is folded away: it can be opened by its command alone. */
  readonly isWithoutControl?: boolean;
}

/** What agents can use here: the environments they work in, and all else that a person can bring in or send away. */
export function EquipmentMenu({
  at,
  settings,
  isBusy = false,
  onSay,
  isWithoutControl = false,
  ...environments
}: EquipmentMenuProps) {
  const { value, onChange } = environments;
  const [opened, setOpened] = useState<Opened>();
  const { isCurrent } = useConversation();

  const { all, here, toggle } = useEquipmentChoice({
    at,
    settings,
    isCurrent,
    onOpen: (words) => {
      setOpened({ words, at: "equipment" });
    },
    onSay,
    onAttach: (id) => {
      onChange({ ...value, environmentIds: [...value.environmentIds, id] });
    },
  });

  return (
    <EquipmentControl
      {...environments}
      zoneId={at.zoneId}
      projectId={at.id}
      opened={opened}
      onOpened={setOpened}
      equipment={{ all, here, settings, isBusy, onToggle: toggle }}
      isWithoutControl={isWithoutControl}
    />
  );
}
