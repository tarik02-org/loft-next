import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";
import { PluginId } from "./Plugin.ts";

/** Pages and parts of pages that can be found from the settings. */
export const SettingsPageName = Schema.Literals([
  "general",
  "notifications",
  "models",
  "apis",
  "agents",
  "harnesses",
  "tasks",
  "profiles",
  "skills",
  "connections",
  "coding",
  "chats",
  "browsers",
  "passwords",
  "mcp",
  "hosts",
  "clusters",
  "keychain",
  "zones",
  "presets",
  "permissions",
  "appearance",
  "view",
  "panels",
  "shortcuts",
  "plugins",
  "environment-providers",
  "other",
  "files",
  "security",
  "diagnostics",
  "updates",
  "desktop",
  "licenses",
  "environments",
  "sandboxes",
  "templates",
  "projects",
  "automations",
  "events",
]);
export type SettingsPageName = typeof SettingsPageName.Type;

/** That of a plugin itself. What it has a page for by its purpose, such as notes, goes by its ID alone. */
export const PluginPageId = Schema.String.check(Schema.isPattern(new RegExp(`^plugin\\.${PLUGIN_ID}$`))).pipe(
  Schema.brand("PluginPageId"),
);
export type PluginPageId = typeof PluginPageId.Type;
export const isPluginPageId = Schema.is(PluginPageId);
export const pluginPageId = (id: PluginId): PluginPageId => PluginPageId.make(`plugin.${id}`);

/** One of these, or what a plugin has. */
export const SettingsPageId = Schema.Union([SettingsPageName, PluginPageId, PluginId]);
export type SettingsPageId = typeof SettingsPageId.Type;

/** Where in the settings something is. */
export const SettingsPlace = Schema.Struct({
  page: SettingsPageId,
  /** Its row there, if it has one. */
  row: Schema.NullOr(Schema.String),
});
export type SettingsPlace = typeof SettingsPlace.Type;
