import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { isPluginPageId, pluginPageId } from "@loft/domain/SettingsPlace";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { PAGES } from "@loft/domain/settingsPages";
import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import { Pages } from "@loft/plugin/web/Pages";
import type { SettingsGroup, SettingsPage, SettingsTopic } from "@loft/plugin/web/SettingsPage";
import type { Icon } from "@loft/plugin/web/Tab";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { BotIcon, PuzzleIcon, ServerIcon } from "lucide-react";
import { createElement } from "react";
import type { ComponentType } from "react";

import { environmentsPage } from "#/components/environments/Environments.tsx";
import { environmentServersPage } from "#/components/environments/EnvironmentServers.tsx";
import { templatesPage } from "#/components/environments/Templates.tsx";
import { partKey } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { desktopPage } from "#/components/settings/Desktop.tsx";
import { diagnosticsPage } from "#/components/settings/Diagnostics.tsx";
import { bodyOfConnections } from "#/components/connections/KindPage.tsx";
import { KINDS } from "#/components/connections/kinds.ts";
import type { Kind } from "#/components/connections/kinds.ts";
import type { Service } from "#/components/connections/service.ts";
import { filesPage } from "#/components/settings/Files.tsx";
import { generalPage } from "#/components/settings/General.tsx";
import { licensesPage } from "#/components/settings/Licenses.tsx";
import { notificationsPage } from "#/components/settings/Notifications.tsx";
import { panelsPage } from "#/components/settings/Panels.tsx";
import { permissionsPage } from "#/components/settings/Permissions.tsx";
import { zonesPage } from "#/components/settings/Places.tsx";
import { presetsPage } from "#/components/settings/Presets.tsx";
import { pluginsPage } from "#/components/settings/Plugins.tsx";
import { PluginPage } from "#/components/settings/plugins/PluginPage.tsx";
import { ADDRESSES, addressesOf, addressPart, iconOf } from "#/components/settings/plugins/ofPlugin.ts";
import { securityPage } from "#/components/settings/Security.tsx";
import { shortcutsPage } from "#/components/settings/Shortcuts.tsx";
import { harnessesPage } from "#/components/settings/agents/ModelRules.tsx";
import { tasksPage } from "#/components/settings/agents/TaskModels.tsx";
import { appearancePage, glancePage } from "#/components/settings/appearance/Appearance.tsx";
import { keychainPage } from "#/components/settings/keychain/Keychain.tsx";
import { profilesPage } from "#/components/settings/profiles/Profiles.tsx";
import { providersPage } from "#/components/settings/providers/Providers.tsx";
import { skillsPage } from "#/components/settings/skills/Skills.tsx";
import { viewPage } from "#/components/settings/ThreadView.tsx";
import { updatesPage } from "#/components/settings/Updates.tsx";
import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { host } from "#/host/here.ts";

/** What stands on a page: of the app itself, or of a plugin. */
export interface PagePart {
  /** What links call it. It may be the name of its page. */
  readonly name: SettingsPageId;
  readonly plugin?: PluginId;
  readonly page: SettingsPage & Pick<OwnPage, "isByPlace" | "isUsedInZones">;
}

export interface Page {
  /** What links call it. */
  readonly name: SettingsPageId;
  readonly title: string;
  readonly icon: Icon;
  readonly parts: ReadonlyArray<PagePart>;
  /** What it is about, if that is something to connect Loft with: all services for one purpose, or one of them. */
  readonly services?: ReadonlyArray<Service>;
  /** The page that leads to it, where the list does not. */
  readonly under?: Pick<Page, "name" | "title">;
}

interface OwnPages extends Omit<Page, "parts" | "services" | "under"> {
  readonly own: ReadonlyArray<OwnPage>;
  /** Which settings of plugins are at its end. */
  readonly about?: Exclude<SettingsTopic, SettingsGroup | "plugin">;
}

/** A page with a part that is all of it. */
export const alone = (page: OwnPage): OwnPages => ({ ...page, own: [page] });

/** Pages that stand together in the list. */
export interface Group<One = Page> {
  /** None of a page that stands by itself. */
  readonly title?: string | undefined;
  readonly pages: ReadonlyArray<One>;
}

/** Whether one can look at it for a zone. */
export const isByPlace = ({ parts }: Page): boolean => parts.some(({ page }) => page.isByPlace === true);
/** The same, or for what can be used there of what it lists. That is a choice only between several. */
export const hasPlaces = (page: Page, zones: number): boolean =>
  isByPlace(page) || (zones > 1 && page.parts.some(({ page: { isUsedInZones } }) => isUsedInZones === true));
/** Whether a row of it, by its key, is one that is the same everywhere: a part, or the section that a part is. */
export const isSameEverywhere = (page: Page, row: string | undefined): boolean =>
  isByPlace(page) &&
  page.parts.some(
    (part) =>
      part.page.isByPlace !== true && (row === partKey(part.name) || part.page.parts?.some(({ id }) => id === row)),
  );

/** Has one for each plugin with something of its own to set, below that of all of them. */
const PLUGINS: Group<OwnPages> = {
  title: "Plugins",
  pages: [{ name: "plugins", title: "All plugins", icon: PuzzleIcon, own: [pluginsPage] }],
};

/** In the order of the list. `of` is the group that a plugin names for a page of its own, which is at its end. */
const GROUPS: ReadonlyArray<Group<OwnPages> & { readonly of?: SettingsGroup }> = [
  {
    title: "App",
    of: "app",
    pages: [generalPage, appearancePage, viewPage, panelsPage, shortcutsPage, notificationsPage].map(alone),
  },
  {
    title: "Agents",
    of: "agents",
    pages: [
      {
        ...PAGES.models,
        icon: BotIcon,
        own: [providersPage, harnessesPage, tasksPage, profilesPage],
        about: "models",
      },
      alone(skillsPage),
    ],
  },
  { title: "Access", of: "access", pages: [zonesPage, presetsPage, permissionsPage, keychainPage].map(alone) },
  PLUGINS,
  {
    title: "Loft",
    of: "loft",
    pages: [
      filesPage,
      securityPage,
      updatesPage,
      ...(host.desktop === undefined ? [] : [desktopPage]),
      diagnosticsPage,
      licensesPage,
    ].map(alone),
  },
];

export const pageOf = ({ name, title, icon, own }: OwnPages, ofPlugins: ReadonlyArray<PagePart> = []): Page => ({
  name,
  title,
  icon,
  parts: [...own.map((page) => ({ name: page.name, page })), ...ofPlugins],
});

/** A page of the app, made as those of the settings are. */
export const environments = (contributed: ReadonlyArray<Contributed>): Page =>
  pageOf({
    name: "environments",
    title: "Environments",
    icon: ServerIcon,
    own: [environmentsPage, templatesPage, environmentServersPage(contributed)],
  });

/** Those that plugins have beside these. */
export const pagesOfPlugins = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<Page> =>
  addedAt(contributed, Pages, "app").map(({ plugin, thing: page }) => ({
    name: plugin,
    title: page.title,
    icon: page.icon,
    parts: [{ name: plugin, plugin, page }],
  }));

const byPlaceIf = (is: boolean) => (is ? ({ isByPlace: true } as const) : {});
const hasChoices = ({ choices = [] }: Service) => choices.length > 0;

/** The page of what is connected for something. A service that is alone there has no other one. */
function pageOfKind(kind: Kind, services: ReadonlyArray<Service>): Page {
  const { name, title, icon, words } = kind;
  const [only, ...others] = services;
  const page: PagePart["page"] = {
    title,
    icon,
    isUsedInZones: true,
    ...byPlaceIf(only !== undefined && others.length === 0 && hasChoices(only)),
    words: [words, ...services.map((one) => `${one.title} ${one.words ?? ""}`)].join(" "),
    ...(only === undefined || others.length > 0 ? {} : { parts: only.parts ?? [] }),
    body: bodyOfConnections(name, kind),
  };
  return { name, title, icon, parts: [{ name, page }], services };
}

/** The page of one of several services that are for the same. */
const pageOfService = (service: Service, { name: under, title: kind }: Page): Page => {
  const { name, plugin, title, icon, words = "" } = service;
  const page = {
    ...service,
    body: bodyOfConnections(name),
    isUsedInZones: true as const,
    ...byPlaceIf(hasChoices(service)),
    words: `${kind} ${words}`,
  };
  const part = { name, page, ...(plugin === undefined ? {} : { plugin }) };
  return { name, title, icon, parts: [part], services: [service], under: { name: under, title: kind } };
};

/** Made once for each, so that its page stays as it is while the plugin is turned off and on. */
const PLUGIN_BODIES = new Map<PluginId, ComponentType>();
const bodyOfPlugin = (id: PluginId): ComponentType => {
  const Body = PLUGIN_BODIES.get(id) ?? (() => createElement(PluginPage, { id }));
  PLUGIN_BODIES.set(id, Body);
  return Body;
};

/** The page of a plugin itself, with what `added` has that is only about it. */
function pageOfPlugin(
  { id, name: title, description }: PluginInfo,
  added: ReadonlyArray<PagePart>,
  contributed: ReadonlyArray<Contributed>,
): Page {
  const name = pluginPageId(id);
  const icon = iconOf(id, contributed);
  const addresses = addressesOf(id, contributed);
  const page = {
    title,
    icon,
    words: `${id} plugin ${description}`,
    parts: addresses.length === 0 ? [] : [ADDRESSES, ...addresses.map(addressPart)],
    body: bodyOfPlugin(id),
  };
  return { name, title, icon, parts: [{ name, page }, ...added] };
}

export interface SettingsPages {
  readonly groups: ReadonlyArray<Group>;
  /** Those of the list. */
  readonly pages: ReadonlyArray<Page>;
  /** Those of plugins with nothing to set now, which the list has not. All plugins leads to them. */
  readonly bare: ReadonlyArray<Page>;
}

/** All connection pages (kinds and their individual service pages) for search and command entries. */
export function connectionPages(all: ReadonlyArray<Service>): ReadonlyArray<Page> {
  return KINDS.flatMap((kind) => {
    const services = all.filter((service) => service.for === kind.for);
    if (services.length === 0) {
      return [];
    }
    const page = pageOfKind(kind, services);
    return services.length === 1 ? [page] : [page].concat(services.map((one) => pageOfService(one, page)));
  });
}

/** The pages of the settings, with what plugins have there. `infos` are all plugins there are. */
export function settingsPages(
  contributed: ReadonlyArray<Contributed>,
  infos: ReadonlyArray<PluginInfo>,
): SettingsPages {
  // Plugins come in any order, and one that was turned off and on again is the last.
  const added = addedAt(contributed, Pages, "settings")
    .map(({ plugin, thing }) => ({ name: plugin, plugin, page: thing }))
    .toSorted(
      ({ page: one }, { page: other }) =>
        (one.order ?? Infinity) - (other.order ?? Infinity) || one.title.localeCompare(other.title),
    );
  const choices = addedTo(contributed, PlaceOptions);
  const options = [...new Set(choices.map(({ thing }) => thing.section)), ...choices.map(({ thing }) => thing.part)];
  const known = (page: OwnPage): OwnPage =>
    page === generalPage ? { ...page, parts: [...(page.parts ?? []), ...options] } : page;
  const ofPlugins = infos
    .map((info) => {
      const own = added.filter(({ plugin, page }) => plugin === info.id && page.about === "plugin");
      const page = pageOfPlugin(info, own, contributed);
      return {
        page,
        isListed:
          info.state._tag === "Running" &&
          page.parts.some((part) => (part.page.parts ?? []).length > 0 || part.plugin !== undefined),
      };
    })
    .toSorted(({ page: one }, { page: other }) => one.title.localeCompare(other.title));
  const listed = ofPlugins.flatMap(({ page, isListed }) => (isListed ? [page] : []));
  const groups = GROUPS.map(({ title, of, pages }): Group => ({
    title,
    pages: [
      ...pages.map((one) =>
        pageOf(
          { ...one, own: one.own.map(known) },
          added.filter(({ page }) => page.about === one.about),
        ),
      ),
      ...(title === PLUGINS.title ? listed : []),
      ...added
        .filter(({ page }) => page.about === of)
        .map((part): Page => ({ name: part.name, title: part.page.title, icon: part.page.icon, parts: [part] })),
    ],
  }));
  return {
    groups,
    pages: groups.flatMap(({ pages }) => pages),
    bare: ofPlugins.flatMap(({ page, isListed }) =>
      isListed ? [] : [{ ...page, under: { name: "plugins", title: "All plugins" } }],
    ),
  };
}

/** Only the parts a preset can set. No global or service management alongside the choices. */
export function forPreset({ groups: all }: SettingsPages): SettingsPages {
  const groups = all.flatMap((group) => {
    const pages = group.pages.filter(isByPlace).map((page) =>
      page.name === appearancePage.name
        ? pageOf(alone(glancePage))
        : {
            name: page.name,
            title: page.title,
            icon: page.icon,
            parts: page.parts.filter((part) => part.page.isByPlace),
          },
    );
    return pages.length === 0 ? [] : [{ ...group, pages }];
  });
  return { groups, pages: groups.flatMap(({ pages }) => pages), bare: [] };
}

const FOR_KEYBOARDS = new Set<SettingsPageId>([shortcutsPage.name]);
/** Without those that do nothing on a phone: it has no keys. */
export const ofPhone = ({ groups: all, ...others }: SettingsPages): SettingsPages => {
  const groups = all.map((group) => ({ ...group, pages: group.pages.filter(({ name }) => !FOR_KEYBOARDS.has(name)) }));
  return { ...others, groups, pages: groups.flatMap(({ pages }) => pages) };
};

interface ShownPage {
  readonly page: Page;
  readonly row: string | undefined;
  /** Whether none is called so: it is that of the plugin of this name itself, or only the first one there is. */
  readonly isInstead?: true;
}

/** Until all plugins are there, one of them may have the page that is called so. */
export const TO_COME: ShownPage = {
  page: {
    name: "plugins",
    title: "",
    icon: PuzzleIcon,
    parts: [{ name: "plugins", page: { title: "", icon: PuzzleIcon, body: SettingsOutline } }],
  },
  row: undefined,
};

/** A link to a page or one of its parts, such as the providers on Models. */
export function pageFor(known: SettingsPages, name: string, row: string | undefined): ShownPage {
  const all = known.pages;
  const ofPlugin = (id: string) => [...known.pages, ...known.bare].find((page) => page.name === `plugin.${id}`);
  const own = name === "plugins" && row !== undefined ? ofPlugin(row) : undefined;
  if (own !== undefined) {
    return { page: own, row: undefined };
  }
  const whole = [...all, ...known.bare].find((page) => page.name === name);
  if (whole !== undefined) {
    return { page: whole, row };
  }
  const within = all.find((page) => page.parts.some((part) => part.name === name));
  if (within !== undefined) {
    return { page: within, row: row ?? partKey(name) };
  }
  if (isPluginPageId(name)) {
    const plugins = all.find((page) => page.name === "plugins");
    if (plugins !== undefined) {
      return { page: plugins, row };
    }
  }
  const itself = ofPlugin(name);
  if (itself !== undefined) {
    return { page: itself, row, isInstead: true };
  }
  const first = all[0];
  if (first === undefined) {
    throw new Error("The settings have no page");
  }
  return { page: first, row, isInstead: true };
}
