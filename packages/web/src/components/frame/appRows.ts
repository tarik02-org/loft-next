import { useShownZone } from "@loft/client/finding/shownZone";
import { ArrangedRows, DEFAULT_ROWS, rowsAsArranged, rowsBehind } from "@loft/client/finding/sidebarRows";
import type { PlacedRow } from "@loft/client/finding/sidebarRows";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { usePreference } from "@loft/plugin/client/view";
import { Pages } from "@loft/plugin/web/Pages";
import { TabKinds } from "@loft/plugin/web/Tab";
import type { Icon, WaitingCount } from "@loft/plugin/web/Tab";
import * as UrlPath from "@loft/utils/UrlPath";
import { BoxesIcon, CableIcon, FolderKanbanIcon, KeyRoundIcon, ServerIcon, UserRoundIcon } from "lucide-react";
import type { ComponentType } from "react";

import { EnvironmentMark, SandboxMark } from "#/components/frame/PageIndicators.tsx";
import { ConnectionsMark } from "#/components/connections/ConnectionsCount.tsx";
import { toSettings } from "#/components/frame/SettingsLink.tsx";
import { pageOf, pathOf } from "#/components/plugins/tabPages.ts";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

// What people go to in Loft. In a wide window these are rows of the sidebar, and on a phone buttons of the bar and rows
// above the settings. A row is known by the path of its page.

const pageOfPlugin = (plugin: PluginId) =>
  ({ to: "/pages/$plugin", params: { plugin }, search: toSettings(undefined) }) as const;
const pageOfTab = (address: Parameters<typeof pageOf>[0]) => {
  const page = pageOf(address);
  return { ...page, search: { ...toSettings(undefined), ...page.search } };
};
type PageLink =
  | {
      readonly to: "/projects" | "/environments" | "/connections" | "/sandboxes" | "/agents";
      readonly search: ReturnType<typeof toSettings>;
    }
  | ReturnType<typeof pageOfPlugin>
  | ReturnType<typeof pageOfTab>;

interface Known extends PlacedRow {
  readonly title: string;
  readonly icon: Icon;
  /** Whose it is; none of the app itself. */
  readonly plugin?: PluginId;
  readonly Count?: WaitingCount | undefined;
  readonly Mark?: ComponentType | undefined;
  readonly approvalsFor?: string | undefined;
}
export interface PageRow extends Known {
  readonly _tag: "Page";
  readonly link: PageLink;
  /** Whether it has a title that moves with it, and so can be one of the first pages of a phone. */
  readonly isTab: boolean;
  /** Whether one is on it, too, on a page of one of its things. */
  readonly hasPagesBelow?: true;
}
interface SettingsRow extends Known {
  readonly _tag: "Settings";
  readonly section: SettingsPageName;
}
export type AppRow = PageRow | SettingsRow;
/** One whose plugin has not started here yet. */
export interface RowToCome extends PlacedRow {
  readonly _tag: "ToCome";
}

const ownRows = (zoneId?: string): ReadonlyArray<AppRow> => [
  {
    _tag: "Page",
    id: "/projects",
    title: "Projects",
    icon: FolderKanbanIcon,
    order: 100,
    place: "shown",
    isTab: false,
    link: { to: "/projects", search: toSettings(undefined) },
  },
  {
    _tag: "Page",
    id: "/environments",
    title: "Environments",
    Mark: EnvironmentMark,
    icon: ServerIcon,
    order: 400,
    place: "shown",
    isTab: false,
    link: { to: "/environments", search: toSettings(undefined) },
  },
  {
    _tag: "Page",
    id: "/connections",
    title: "Connections",
    icon: CableIcon,
    order: 425,
    place: "shown",
    isTab: false,
    Mark: ConnectionsMark,
    link: { to: "/connections", search: toSettings(undefined, undefined, zoneId) },
  },
  {
    _tag: "Page",
    id: "/sandboxes",
    title: "Sandboxes",
    Mark: SandboxMark,
    icon: BoxesIcon,
    order: 450,
    place: "more",
    isTab: false,
    link: { to: "/sandboxes", search: toSettings(undefined) },
  },
  {
    _tag: "Page",
    id: "/agents",
    title: "Agents",
    icon: UserRoundIcon,
    order: 475,
    place: "more",
    isTab: false,
    hasPagesBelow: true,
    link: { to: "/agents", search: toSettings(undefined) },
  },
  {
    _tag: "Settings",
    id: "/settings/keychain",
    title: "Keychain",
    icon: KeyRoundIcon,
    order: 800,
    place: "hidden",
    section: "keychain",
  },
];

type Default = Pick<PlacedRow, "order" | "place">;
/** The rows of plugins that Loft comes with. */
const DEFAULTS: ReadonlyMap<string, Default> = new Map([
  ["/tabs/coding/mine", { order: 200, place: "shown" }],
  ["/tabs/coding/issues", { order: 300, place: "shown" }],
  ["/pages/contacts", { order: 500, place: "more" }],
  ["/pages/memory", { order: 600, place: "more" }],
  ["/pages/usage", { order: 700, place: "more" }],
  ["/pages/problems", { order: 750, place: "more" }],
]);
/** Any other one begins there, so that the sidebar does not grow by itself. */
const OTHERS: Default = { order: 900, place: "more" };
const defaultOf = (id: string): Default => DEFAULTS.get(id) ?? OTHERS;

const pathOfPage = (plugin: PluginId): string => UrlPath.make`/pages/${plugin}`;

/** All that there are, each where it is by default. */
export const appRows = (contributed: ReadonlyArray<Contributed>, zoneId?: string): ReadonlyArray<AppRow> => [
  ...ownRows(zoneId),
  ...addedTo(contributed, TabKinds).flatMap(({ plugin, thing: { bar } }): ReadonlyArray<AppRow> => {
    if (bar === undefined) {
      return [];
    }
    const { address, title, icon, Count } = bar;
    const id = pathOf(address);
    return [{ _tag: "Page", id, title, icon, plugin, Count, isTab: true, link: pageOfTab(address), ...defaultOf(id) }];
  }),
  ...addedAt(contributed, Pages, "app").map(({ plugin, thing: { title, icon, Count, Mark, approvalsFor } }): AppRow => {
    const id = pathOfPage(plugin);
    const { order, place } = defaultOf(id);
    return {
      _tag: "Page",
      id,
      title,
      icon,
      plugin,
      Count,
      Mark,
      approvalsFor,
      isTab: false,
      link: pageOfPlugin(plugin),
      order,
      place,
    };
  }),
];

const pluginOf = (id: string): string | undefined => /^\/(?:tabs|pages)\/([^/]+)/.exec(id)?.[1];

/** Those that are missing only until the plugins have started, so that nothing moves as they come. */
function rowsToCome(
  known: ReadonlyArray<AppRow>,
  { order, places }: ArrangedRows,
  infos: ReadonlyArray<PluginInfo> | undefined,
): ReadonlyArray<RowToCome> {
  const there = new Set(known.map(({ id }) => id));
  const runs = (id: string) => {
    const plugin = pluginOf(id);
    return (
      plugin !== undefined &&
      (infos === undefined || infos.some((info) => info.id === plugin && info.state._tag === "Running"))
    );
  };
  return [...new Set([...DEFAULTS.keys(), ...order, ...Object.keys(places)])]
    .filter((id) => !there.has(id) && runs(id))
    .map((id) => {
      const { order: usual, place } = defaultOf(id);
      return { _tag: "ToCome", id, order: usual, place };
    });
}

export const isThere = (row: AppRow | RowToCome): row is AppRow => row._tag !== "ToCome";
export const isPage = (row: AppRow | RowToCome): row is PageRow => row._tag === "Page";

/** The rows as the person has arranged them, and what changes that. */
export function useAppRows() {
  const { contributed, infos } = usePlugins();
  const areHere = useArePluginsHere();
  const [arrangement, arrange] = usePreference("sidebar/rows", ArrangedRows, DEFAULT_ROWS);
  const rows = appRows(contributed, useShownZone()?.id);
  const all: ReadonlyArray<AppRow | RowToCome> = areHere ? rows : [...rows, ...rowsToCome(rows, arrangement, infos)];
  return {
    rows,
    /** With those that are still to come. */
    all,
    arrangement,
    arrange,
    ...rowsAsArranged(all, arrangement),
    behind: rowsBehind(all, arrangement),
  };
}

/** With the threads and the settings that is four, and a narrow phone has no room for more. */
const MOST_IN_BAR = 2;

/** Where they are on a phone: a few in the bar, and the others above the settings, but for what the person has hidden. */
export function useRowsOfPhone() {
  const { shown, more } = useAppRows();
  const [first, last] = [shown.filter(isPage), more.filter(isPage)];
  const tabs = first.filter(({ isTab }) => isTab);
  const bar = tabs.slice(0, MOST_IN_BAR);
  const above = first.filter((row) => !bar.includes(row));
  return {
    bar,
    others: [...above, ...last],
    /** Those that one can go up and down among, by their IDs. After the last one in the bar comes the next that could be there. */
    besides: (row: PageRow): ReadonlyArray<string> =>
      (bar.includes(row) ? tabs : above.includes(row) ? above : last).map(({ id }) => id),
  };
}
