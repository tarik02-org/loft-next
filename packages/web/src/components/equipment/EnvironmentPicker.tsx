import { useState } from "react";

import { EquipmentControl } from "#/components/equipment/EquipmentControl.tsx";
import type { ControlOfEnvironments, Opened } from "#/components/equipment/EquipmentControl.tsx";

/** The environments alone, for settings and forms. Under a message they are in the `EquipmentMenu`. */
export function EnvironmentPicker(props: ControlOfEnvironments) {
  const [opened, setOpened] = useState<Opened>();

  return <EquipmentControl {...props} opened={opened} onOpened={setOpened} />;
}
