import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { describe, expect, it } from "vite-plus/test";

import { groupsOf, isInPreset } from "#/components/onboarding/pluginsCatalog.ts";

const plugin = (id: string, name: string, state: PluginInfo["state"] = { _tag: "Running" }): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} description`,
  leaves: null,
  needs: [],
  state,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

const SAMPLE: ReadonlyArray<PluginInfo> = [
  plugin("pi", "Pi"),
  plugin("claude", "Claude Agent"),
  plugin("github", "GitHub"),
  plugin("microsandbox", "microsandbox", { _tag: "Off" }),
  plugin("ssh", "SSH", { _tag: "Off" }),
  plugin("telegram", "Telegram", { _tag: "Off" }),
  plugin("crafts", "Crafts"),
  plugin("titles", "Titles"),
];

const recommended = (isLocal: boolean) =>
  SAMPLE.filter(({ id }) => isInPreset("recommended", isLocal, id)).map(({ id }) => id);

describe("the plugins of a new Loft", () => {
  it("leaves out those that are only needed by others", () => {
    const groups = groupsOf(SAMPLE);
    expect(groups.map(({ title }) => title)).toEqual(["Harnesses", "Coding & Tools", "Chats & Extras"]);
    const all = groups.flatMap(({ plugins }) => plugins.map(({ id }) => id));
    expect(all).toContain("github");
    expect(all).not.toContain("titles");
  });

  it("recommends ways to other environments only for a server", () => {
    expect(recommended(true)).toEqual(["pi", "claude", "github", "crafts"]);
    expect(recommended(false)).toEqual(["pi", "claude", "github", "microsandbox", "ssh", "crafts"]);
  });
});
