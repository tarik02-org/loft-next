import type { PluginInfo } from "@loft/domain/Plugin";

/** What a person chooses from at first, by headings. What others only need is not among it. */
const GROUPS = [
  { title: "Harnesses", ids: ["pi", "claude", "opencode", "antigravity"] },
  {
    title: "Coding & Tools",
    ids: ["github", "gitlab", "atlassian", "aperture", "microsandbox", "ssh", "portal", "crafts"],
  },
  { title: "Chats & Extras", ids: ["telegram", "slack", "bitwarden", "automation", "ntfy", "openai-images"] },
] as const;

/** Those with an account of one's own, where no key of a provider is needed. */
export const HARNESSES: ReadonlySet<string> = new Set(["claude", "opencode", "antigravity"]);
export const FORGES: ReadonlySet<string> = new Set(["github", "gitlab", "atlassian"]);

/** Loft's own harness, which stays on. */
export const isCore = ({ id }: Pick<PluginInfo, "id">): boolean => id === "pi";
export const isOn = ({ state }: Pick<PluginInfo, "state">): boolean => state._tag !== "Off";

export interface PluginGroup {
  readonly title: string;
  readonly plugins: ReadonlyArray<PluginInfo>;
}

export const groupsOf = (infos: ReadonlyArray<PluginInfo>): ReadonlyArray<PluginGroup> =>
  GROUPS.map(({ title, ids }) => ({
    title,
    plugins: ids.flatMap((id) => infos.filter((info) => info.id === id)),
  })).filter(({ plugins }) => plugins.length > 0);

export type Preset = "recommended" | "minimal" | "full";

const MINIMAL: ReadonlySet<string> = new Set(["pi", "crafts"]);
const RECOMMENDED: ReadonlySet<string> = new Set([...MINIMAL, "claude", "github", "aperture"]);
/** One's own computer is an environment already, and a server needs others. */
const RECOMMENDED_ON_SERVER: ReadonlySet<string> = new Set([...RECOMMENDED, "microsandbox", "ssh"]);

/** Whether a preset has a plugin on. */
export const isInPreset = (preset: Preset, isLocal: boolean, id: string): boolean =>
  preset === "full" || (preset === "minimal" ? MINIMAL : isLocal ? RECOMMENDED : RECOMMENDED_ON_SERVER).has(id);
