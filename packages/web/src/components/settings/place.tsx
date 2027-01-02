import type { Agent } from "@loft/domain/Agent";
import type { Project } from "@loft/domain/Project";
import { usePresets, useProjects, useSettings, useZones } from "@loft/client/queries/lists";
import { withOwn } from "@loft/client/settings/settingsFor";
import { useSettingsOf } from "@loft/client/queries/settings";
import type { Holder } from "@loft/client/queries/settings";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Preset } from "@loft/domain/Preset";
import { layersOf } from "@loft/domain/Settings";
import type { Layer } from "@loft/domain/Settings";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { ChangedContext, useIsSearched } from "@loft/ui/settingsSearch";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

/** The zone ID or preset key; none for those that hold everywhere. */
export const PlaceContext = createContext<string | undefined>(undefined);

/** Set only in project settings, which share pages with zones and Everywhere. */
export const ProjectPlace = createContext<Project | undefined>(undefined);

export const AgentPlace = createContext<Agent | undefined>(undefined);

/** The zone that is called so in the address, if there still is one. */
export function useChosenPlace(id: string | undefined) {
  const zone = useZones().find((one) => one.id === id);
  return zone && { kind: "zone" as const, ...zone };
}

export const PresetPlace = createContext<Preset | undefined>(undefined);

export const presetPlace = (id: string) => `preset:${id}`;

export function useChosenPreset(place: string | undefined) {
  return usePresets().find(({ id }) => presetPlace(id) === place);
}

const Editing = createContext<ReturnType<typeof useEditing> | undefined>(undefined);

export function usePlaceSettings() {
  const place = useContext(Editing);
  if (place === undefined) {
    throw new Error("Missing settings place");
  }
  return place;
}

/** Presets and Changed omit administration and expose even dormant settings. */
export function useChoicesOnly() {
  const preset = useContext(PresetPlace);
  const changed = useContext(ChangedContext);
  return preset !== undefined || changed;
}

export const isLocal = ({ source }: { readonly source?: unknown }) => source === undefined;

const EVERYWHERE: Holder = { kind: "global", id: null };

/** The level of an agent is a limit beside that of the place, which neither stands in for it nor enforces it. */
const withoutLevel = ({ settings: { level: _level, ...settings }, ...layer }: Layer): Layer => ({ ...layer, settings });

/** What the place says that the settings are shown for, and what it gets where it says nothing. */
function useEditing(chosen: string | undefined) {
  const preset = useContext(PresetPlace);
  const global = useSettings();
  const presets = usePresets();
  const project = useContext(ProjectPlace);
  const projects = useProjects();
  const agent = useContext(AgentPlace);
  /** An agent works in many places, and only that of one project is known to have something above it. */
  const home = projects.find(({ id }) => id === agent?.projectId);
  const zone = useChosenPlace((project ?? home)?.zoneId ?? chosen);
  const place =
    preset !== undefined
      ? { kind: "preset" as const, ...preset }
      : agent !== undefined
        ? { kind: "agent" as const, ...agent }
        : project === undefined
          ? zone
          : { kind: "project" as const, ...project };

  // Include this place for its attachments but leave out its own values.
  const layers =
    preset !== undefined
      ? []
      : agent !== undefined
        ? home === undefined
          ? []
          : layersOf(global, zone, lineTo(byId(projects), home.id), presets).map(withoutLevel)
        : layersOf(
            place === undefined ? {} : global,
            zone !== undefined && project === undefined ? { ...zone, settings: {} } : zone,
            project === undefined ? [] : [...lineTo(byId(projects), project.parentId), { ...project, settings: {} }],
            presets,
          );
  const editing = useSettingsOf(place ?? EVERYWHERE, place?.settings ?? global, layers);
  return {
    ...editing,
    there: withOwn(editing.inherited, editing.shown),
    kind: place?.kind ?? EVERYWHERE.kind,
    zoneId: zone?.id,
    settings: editing.shown,
  };
}

/** A search mounts many pages, but they all edit one place. */
export function EditingPlace({
  value,
  children,
}: {
  readonly value: string | undefined;
  readonly children?: ReactNode;
}) {
  const place = useEditing(value);
  return (
    <PlaceContext value={value}>
      <Editing value={place}>{children}</Editing>
    </PlaceContext>
  );
}

/** Says on the page of a zone what it does not show, as that is the same in all of them, and leads to it. */
export function SameInAllZones({ what }: { readonly what: string }) {
  const place = useChosenPlace(useContext(PlaceContext));
  const isSearched = useIsSearched();
  const navigate = useNavigate();
  return place === undefined || isSearched ? null : (
    <SettingsSection id={null} title={what}>
      <SettingsRow
        id={null}
        title={what}
        description="Same in all zones"
        onOpen={() => {
          void navigate({
            to: ".",
            search: (search) => ({ ...search, row: undefined, place: undefined }),
            // As with the choice in the head.
            replace: true,
          });
        }}
      />
    </SettingsSection>
  );
}

interface OnlyEverywhereProps {
  /** Whether zones show it too, as it lists what can be used there. */
  readonly andZones?: boolean;
  readonly children: ReactNode;
}

/** Of a page that is about a place: what is the same in all of them. A search finds it in each. */
export function OnlyEverywhere({ andZones = false, children }: OnlyEverywhereProps) {
  const place = useChosenPlace(useContext(PlaceContext));
  const isSearched = useIsSearched();
  const project = useContext(ProjectPlace);
  if (useChoicesOnly()) {
    return null;
  }
  const isWhole = project === undefined && (place === undefined || isSearched);
  return !isWhole && !andZones ? null : (
    <div data-only-everywhere={isWhole ? "" : undefined} className="contents">
      {children}
    </div>
  );
}
