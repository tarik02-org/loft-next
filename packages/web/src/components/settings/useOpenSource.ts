import { presetPlace } from "#/components/settings/place.tsx";
import { unheard } from "@loft/utils/answering";
import {
  useOpenProjectSettings,
  EVERYWHERE,
  sectionInProject,
  useOpenSettings,
} from "#/components/frame/SettingsLink.tsx";
import { ProjectId } from "@loft/domain/Project";
import type { Source } from "@loft/domain/Settings";
import type { SettingsPageName } from "@loft/domain/SettingsPlace";

/** Goes to where a value is said, on the page of the settings that has it, and marks a row there. */
export function useOpenSource(page: SettingsPageName = "general") {
  const openProject = useOpenProjectSettings();
  const openSettings = useOpenSettings();
  return ({ kind, id }: Source, row?: string) => {
    if (kind === "agent" && id !== null) {
      openSettings("agents", id, EVERYWHERE);
    } else if (kind === "preset" && id !== null) {
      openSettings(page, row, presetPlace(id));
    } else if (kind === "project" && id !== null) {
      unheard(openProject(ProjectId.make(id), sectionInProject(page, row), row));
    } else if (kind !== "thread") {
      openSettings(page, row, id ?? EVERYWHERE);
    }
  };
}
