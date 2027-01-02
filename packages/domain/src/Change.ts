import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";
import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";

/**
 * What people see in lists, by the part of it that is read together. That one changed says to read it again, and not
 * what is new in it.
 */
export const Topic = Schema.Literals([
  "zones",
  "environments",
  "settings",
  "presets",
  "policies",
  "providers",
  "models",
  "profiles",
  "agents",
  "themes",
  "credentials",
  "credentialUses",
  "connections",
  "turnedOff",
  "mcpServers",
  "skills",
  "projects",
  "threads",
  "waits",
  "requests",
  "subscriptions",
  "folders",
  "files",
  "terminals",
  "shells",
  "machines",
  "computers",
  "programs",
  "visits",
  "machineTemplates",
  "environmentProviders",
  "storages",
  "notifications",
  "updates",
]);
export type Topic = typeof Topic.Type;

/** The same of a plugin's tables, by the plugin and its own name for it: `coding/links`. */
export const PluginTopic = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}/[a-zA-Z]{1,30}$`))).pipe(
  Schema.brand("PluginTopic"),
);
export type PluginTopic = typeof PluginTopic.Type;

export const Change = Schema.Union([Topic, PluginTopic]);
export type Change = typeof Change.Type;

/**
 * Of a long list, the rows that are new or not what they were. One that was removed is never told so, but by the topic:
 * other rows may have spoken of it. By the time that they are read, some may be gone all the same.
 */
export const ChangedRows = Schema.Union([
  Schema.Struct({ topic: Schema.Literal("projects"), ids: Schema.Array(ProjectId) }),
  Schema.Struct({
    topic: Schema.Literal("threads"),
    ids: Schema.Array(ThreadId),
    onlyUnread: Schema.optionalKey(Schema.Literal(true)),
  }),
]);
export type ChangedRows = typeof ChangedRows.Type;

/** What a watcher is told: all of a list, or some rows of it. */
export const News = Schema.Union([Change, ChangedRows]);
export type News = typeof News.Type;
