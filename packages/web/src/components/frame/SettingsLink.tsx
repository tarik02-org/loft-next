import { useShownZoneId } from "@loft/client/finding/shownZone";
import type { AgentId } from "@loft/domain/AgentId";
import type { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import type { SettingsTarget } from "@loft/domain/settingsLinks";
import type { SettingsPageId, SettingsPageName } from "@loft/domain/SettingsPlace";
import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { Pages } from "@loft/plugin/web/Pages";
import { Tip } from "@loft/ui/Tip";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { unheard } from "@loft/utils/answering";
import { Link, linkOptions, useNavigate, useRouterState } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { MouseEventHandler, ReactNode, Ref } from "react";

import { listOf, LISTS, pathOf } from "#/components/frame/listed.ts";
import type { Listed } from "#/components/frame/listed.ts";
import { partKey } from "#/components/frame/page.ts";
import { PARTS } from "#/components/projects/parts.ts";
import { KINDS } from "#/components/connections/kinds.ts";
import { pluginServices } from "#/components/connections/service.ts";
import { usePlugins } from "#/plugins/plugins.ts";

/** The list of pages, for who comes to none in particular. Where there is room, it is General. */
export const ALL_SETTINGS = "all";
type Section = SettingsPageId | typeof ALL_SETTINGS;

interface SettingsLinkProps {
  readonly ref?: Ref<HTMLAnchorElement> | undefined;
  readonly section: Section;
  readonly projectId?: ProjectId | undefined;
  /** The key of what to show on that page. */
  readonly row?: string | undefined;
  /** The zone whose settings to show, by its ID. */
  readonly place?: string | undefined;
  readonly className?: string;
  readonly title?: string;
  /** Given in the settings themselves: whether it is the page that is shown. */
  readonly current?: boolean;
  readonly draggable?: boolean;
  readonly onClick?: MouseEventHandler<HTMLAnchorElement> | undefined;
  readonly children: ReactNode;
}

/** In place of the ID of a zone, for what holds everywhere. */
export const EVERYWHERE = "everywhere";

/**
 * What the address says for a page of the settings, without what it said of a sign-in. `place` is the zone or preset
 * whose settings are shown. Without it that stays as one goes through the pages; a row alone is of what holds everywhere.
 */
export const toSettings = (settings: Section | undefined, row?: string, place?: string) => ({
  settings,
  projectSettings: undefined,
  projectPage: undefined,
  row,
  ...(place === undefined && settings !== undefined && row === undefined
    ? {}
    : { place: place === EVERYWHERE ? undefined : place }),
  signIn: undefined,
  signedIn: undefined,
  connection: undefined,
});

export const toProjectSettings = (projectSettings: ProjectId, projectPage?: Section, row?: string) => ({
  ...toSettings(undefined),
  projectSettings,
  projectPage,
  row,
});

export const projectWork = (projectId: ProjectId, row?: string) =>
  ({ to: "/projects/$projectId", params: { projectId }, search: toProjectSettings(projectId, "events", row) }) as const;

export const agentPage = (agentId: AgentId) =>
  ({ to: "/agents/$agent", params: { agent: agentId }, search: toSettings(undefined) }) as const;

/** To something on the page that a plugin has in the app. */
export const toRow = (plugin: PluginId, row: string) =>
  ({ to: "/pages/$plugin", params: { plugin }, search: { ...toSettings(undefined), row } }) as const;

export function useOpenProjectSettings() {
  const navigate = useNavigate();
  return (id: ProjectId, section?: Section, row?: string) =>
    navigate({ to: ".", search: (search) => ({ ...search, ...toProjectSettings(id, section, row) }) });
}

const SHARED: ReadonlySet<SettingsPageId> = new Set<SettingsPageName>(["view", "panels", "appearance", "plugins"]);
const OF_AGENTS: ReadonlySet<SettingsPageId> = new Set<SettingsPageName>([
  "models",
  "apis",
  "harnesses",
  "tasks",
  "profiles",
]);

/** Where a project has what stands on a page of the settings. Without an answer, its row says it. */
export function sectionInProject(page: SettingsPageId, row: string | undefined): SettingsPageId | undefined {
  if (SHARED.has(page)) {
    return page;
  }
  if (page === "notifications") {
    return "general";
  }
  return row !== undefined ? undefined : OF_AGENTS.has(page) ? "agents" : page;
}

/** Told in the settings when somebody goes to a page of them, also to the one that is behind what was found. */
export const LeavingContext = createContext<() => void>(() => undefined);

/** Search, mentions and the keychain name things by page and row, including those outside the settings. */
/** To one thing of a list: over that list if it is here, and else over the page that is. On a phone each has a page. */
function useOpenedLink() {
  const path = useRouterState({ select: ({ location }) => location.pathname });
  const isPhone = useIsPhone();
  return (kind: Listed, id: string) =>
    isPhone || (listOf(path) ?? path) === LISTS[kind]
      ? linkOptions({ to: pathOf(kind, id), search: toSettings(undefined) })
      : linkOptions({ to: ".", search: (now) => ({ ...now, ...toSettings(undefined), [kind]: id }) });
}

function usePageLink() {
  const { contributed } = usePlugins();
  const shown = useShownZoneId();
  const toOpened = useOpenedLink();
  return (name: Section, row?: string, place?: string, projectId?: ProjectId) => {
    if (projectId !== undefined) {
      return linkOptions({ to: ".", search: (now) => ({ ...now, ...toProjectSettings(projectId, name, row) }) });
    }

    const search = { ...toSettings(undefined), row };
    if (name === "projects") {
      return row === undefined ? ({ to: "/projects", search } as const) : projectWork(ProjectId.make(row));
    }
    if (name === "agents") {
      return row === undefined ? ({ to: "/agents", search } as const) : toOpened("agent", row);
    }
    if (name === "automations" || name === "events") {
      return {
        to: "/projects",
        search: { ...search, view: "automations", row: row ?? (name === "events" ? PARTS.events.id : undefined) },
      } as const;
    }
    if (name === "environments" || name === "sandboxes") {
      return { to: name === "environments" ? "/environments" : "/sandboxes", search } as const;
    }
    if (name === "templates" || name === "environment-providers") {
      return { to: "/environments", search: { ...search, row: row ?? partKey(name) } } as const;
    }
    if (name === "zones" && row !== undefined) {
      return linkOptions({ to: ".", search: (now) => ({ ...now, ...toSettings("general", undefined, row) }) });
    }

    const app = addedAt(contributed, Pages, "app").find(({ plugin }) => plugin === name);
    if (app !== undefined) {
      return { to: "/pages/$plugin", params: { plugin: app.plugin }, search } as const;
    }
    if (addedTo(contributed, EnvironmentServers).some(({ plugin }) => plugin === name)) {
      return { to: "/environments", search: { ...search, row: row ?? partKey("environment-providers") } } as const;
    }

    const services = pluginServices(contributed);
    const service = services.find((one) => one.name === name);
    if (service !== undefined || KINDS.some((kind) => kind.name === name) || name === "connections") {
      const group = services.filter((one) => one.for === (service?.for ?? name));
      const only = group.length === 1 ? group[0] : undefined;
      const section = only?.for ?? (name === "connections" ? undefined : name);
      const owner = service ?? only;
      const target =
        owner?.Item === undefined ? { section, row } : row?.startsWith(`${owner.name}:`) ? { bot: row } : { section };
      return linkOptions({
        to: "/connections",
        search: (now) => {
          const current = now.settings === undefined ? shown : now.place;
          const zone = place ?? (row === undefined && !current?.startsWith("preset:") ? current : undefined);
          return { ...toSettings(undefined), ...target, place: zone === EVERYWHERE ? undefined : zone };
        },
      });
    }

    return linkOptions({
      to: ".",
      search: (now) => ({
        ...now,
        ...toSettings(name, row, place ?? (now.settings === undefined && row === undefined ? shown : undefined)),
      }),
    });
  };
}

/** As `SettingsLink`, for what is no link. */
export function useOpenSettings() {
  const navigate = useNavigate();
  const leave = useContext(LeavingContext);
  const link = usePageLink();
  return (section: Section, row?: string, place?: string) => {
    leave();
    void navigate(link(section, row, place));
  };
}

/** The same for what a link in a text leads to. */
export function useOpenSettingsTarget() {
  const openSettings = useOpenSettings();
  const openProject = useOpenProjectSettings();
  return ({ at, page, row }: SettingsTarget) => {
    if (at._tag === "Project") {
      unheard(openProject(at.projectId, sectionInProject(page, row), row));
    } else {
      openSettings(page, row, at._tag === "Zone" ? at.zoneId : EVERYWHERE);
    }
  };
}

/** Opens settings over the page there is. */
export function SettingsLink({
  section,
  projectId,
  row,
  place,
  current,
  title,
  onClick,
  children,
  ...props
}: SettingsLinkProps) {
  const leave = useContext(LeavingContext);
  const isPhone = useIsPhone();
  const link = usePageLink();
  return (
    <Tip says={title} side="right">
      <Link
        {...link(section, row, place, projectId)}
        // Going through sections is not going through pages, but for a phone, where each is a screen.
        replace={current !== undefined && !isPhone}
        activeOptions={{ exact: true, includeSearch: true }}
        aria-current={current === true ? "page" : undefined}
        onClick={(event) => {
          leave();
          onClick?.(event);
        }}
        {...props}
      >
        {children}
      </Link>
    </Tip>
  );
}
