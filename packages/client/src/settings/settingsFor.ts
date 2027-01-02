import type { Preset } from "@loft/domain/Preset";
import type * as Project from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { layersOf, resolve, startingAs } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type { Zone } from "@loft/domain/Zone";

/** What settings are read from. */
interface Configured {
  readonly presets?: ReadonlyArray<Preset>;
  readonly settings: Settings.Settings;
  readonly zones: ReadonlyArray<Zone>;
  readonly projects: ReadonlyArray<Project.Project>;
}

/** What the settings say for a project, or for one that is to be inside another. */
export function settingsFor(
  { settings, presets, zones, projects }: Configured,
  { id, parentId, zoneId }: Pick<Project.Project, "parentId"> & Partial<Pick<Project.Project, "id" | "zoneId">>,
  /** What a thread there says itself. */
  narrower: ReadonlyArray<Settings.Layer> = [],
  /** That the person chooses for a thread there. */
  agent?: Settings.WorkingAgent,
): Settings.Resolved {
  const line = lineTo(byId(projects), id ?? parentId);
  const zone = zones.find((one) => one.id === (line.at(-1)?.zoneId ?? zoneId));
  const layers = layersOf(settings, zone, line, presets);
  return agent === undefined ? resolve([...layers, ...narrower]) : startingAs(layers, agent, true);
}

/** A place that is being changed: who it is, whoever shows it knows. */
export const HERE: Settings.Source = { kind: "global", id: null, name: "" };

const said = <A>(value: A | undefined): ReadonlyArray<Settings.Said<A>> =>
  value === undefined ? [] : [{ source: HERE, value }];

function switches(above: Settings.Resolved["plugins"], own: Settings.Settings["plugins"]) {
  if (own === undefined) {
    return above;
  }
  const result = new Map(above);
  for (const [name, value] of Object.entries(own)) {
    if (!above.get(name)?.source.enforced) {
      result.set(name, { source: HERE, value });
    }
  }
  return result;
}

/** Models and equipment as in a place while it is being changed. */
export function withOwn(inherited: Settings.Resolved, own: Settings.Settings): Settings.Resolved {
  const { equipment } = inherited;
  // An enforced level of a whole kind wins even over a local level of a single instance.
  const here = equipment.findLastIndex(({ source }) => !source.enforced) + 1;
  return {
    ...inherited,
    providers: switches(inherited.providers, own.providers),
    plugins: switches(inherited.plugins, own.plugins),
    equipment: equipment.toSpliced(here, 0, ...said(own.equipment)),
    engines: [...inherited.engines, ...said(own.engines)],
    restrictions: [...inherited.restrictions, ...said(own.restrictions)],
    modelSettings: [...inherited.modelSettings, ...said(own.modelSettings)],
    limits: [...inherited.limits, ...said(own.limits)],
  };
}
