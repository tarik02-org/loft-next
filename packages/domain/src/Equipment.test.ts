import { PluginId } from "./Plugin.ts";
import { expect, it } from "vite-plus/test";

import { AgentId } from "./AgentId.ts";
import { groupOf, InstanceRef, Levels as LevelsSchema } from "./Equipment.ts";
import type { EquipmentWord, Level, Levels } from "./Equipment.ts";
import { isWithoutEnvironment, levelIn, standingIn } from "./Instance.ts";
import type { Instance } from "./Instance.ts";
import { mentionHref, mentionsIn, parseMentionHref } from "./Mention.ts";
import { layersOf, resolve, startingAs } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";
import * as Schema from "effect/Schema";
import { ALL_ZONES, NO_ZONE, onlyIn } from "./Zones.ts";
import type { Zones } from "./Zones.ts";

const [A, B, C] = [ZoneId.make("a"), ZoneId.make("b"), ZoneId.make("c")] as const;
const GRAFANA = InstanceRef.make("mcp/grafana");
const NIMBUS = InstanceRef.make("env/nimbus");

interface Said {
  readonly general?: Levels;
  readonly zone?: Levels;
  readonly project?: Levels;
  readonly plugins?: Readonly<Record<string, boolean>>;
}
const settingsOf = ({ general = {}, zone, project, plugins = {} }: Said) =>
  resolve(
    layersOf(
      { equipment: general, plugins },
      zone && { id: "zone", name: "zone", settings: { equipment: zone } },
      project
        ? [
            {
              id: "project",
              name: "project",
              settings: { equipment: project },
            },
          ]
        : [],
    ),
  );
const level = (said: Said, ref = GRAFANA, usual: Instance["usual"] = null) =>
  levelIn(settingsOf(said), { ref, usual }).level;

it("has everything on demand where nobody says anything", () => {
  expect(level({})).toBe("demand");
  expect(level({}, NIMBUS)).toBe("demand");
  expect(level({}, InstanceRef.make("aperture/work"))).toBe("demand");
});

it("goes place before place, and within one by the ref, then the kind, then everything", () => {
  expect(level({ general: { "mcp/grafana": "off" }, project: { "*": "demand" } })).toBe("demand");
  expect(level({ project: { "mcp/grafana": "demand", "mcp/*": "off", "*": "on" } })).toBe("demand");
  expect(level({ project: { "mcp/*": "off", "*": "on" } })).toBe("off");
  expect(level({ general: { "env/nimbus": "on" }, zone: { "*": "off" } }, NIMBUS)).toBe("off");
  expect(level({ zone: { "mcp/other": "off", "skill/*": "off" }, general: { "mcp/*": "on" } })).toBe("on");
  // The later policy over the earlier, and the project over both.
});

it("goes by the group of an instance after its ref and before its kind, within each place", () => {
  const group = { key: groupOf("skill", "github.com/tides/skills"), name: "tides/skills" };
  const of = (said: Said, name = "pdf") => {
    const { level: found, of: spoken } = levelIn(settingsOf(said), { ref: `skill/${name}`, usual: null, group });
    return [found, spoken];
  };
  const all = { "skill/pdf": "on", [group.key]: "off", "skill/*": "demand", "*": "on" } as const;
  expect(of({ general: all })).toEqual(["on", "instance"]);
  expect(of({ general: all }, "forms")).toEqual(["off", "group"]);
  // The narrower place has the last word, also where it speaks of more.
  expect(of({ general: all, project: { "skill/*": "demand" } })).toEqual(["demand", "kind"]);
  expect(of({ general: { "skill/pdf": "on" }, zone: { [group.key]: "off" } })).toEqual(["off", "group"]);
  expect(of({ general: { "skill/github.com/tides/other/*": "off" } })).toEqual(["demand", "everything"]);
  // Nothing is in a group of another one, whatever it is called.
  expect(level({ general: all }, InstanceRef.make("skill/forms"))).toBe("demand");
});

it("takes an attached environment away where an agent has it Off, also where an enforced preset says so too", () => {
  const source = { kind: "preset", id: "strict", name: "Strict", enforced: true } as const;
  const equipment = { [NIMBUS]: "off" } as const;
  const settings = startingAs([{ source, settings: { equipment } }], {
    id: AgentId.make("00000000-0000-4000-8000-000000000001"),
    name: "Reviewer",
    settings: { equipment },
  });
  const view = { zoneId: A, words: [], settings, attached: new Set([NIMBUS]) };
  expect(isWithoutEnvironment(view, NIMBUS)).toBe(true);
});

const readLevels = Schema.decodeUnknownSync(LevelsSchema);

it("reads what places say of groups, and leaves out what is no name of anything", () => {
  const groups = ["skill/github.com/tides/skills/*", "skill/127.0.0.1:44342/a@feature/b/*", "skill/office/*"];
  const none = ["skill/a b/*", "skill/github.com/tides", "skill/a*/*", "github.com/*/*", "*/x"];
  const read = readLevels(Object.fromEntries([...groups, ...none].map((key) => [key, "on"])));
  expect(Object.keys(read)).toEqual(groups);
});

it("says which place it is from, and that it is Loft's own word if it is from none", () => {
  const settings = settingsOf({ general: { "*": "off" }, project: { "skill/*": "on" } });
  expect(levelIn(settings, { ref: GRAFANA, usual: null })).toMatchObject({
    of: "everything",
    source: { kind: "global" },
  });
  expect(levelIn(settingsOf({}), { ref: NIMBUS, usual: null })).toEqual({
    level: "demand",
    of: "everything",
    source: undefined,
  });
});

it("has what comes with a plugin where agents have that, until a place says something else", () => {
  const review = InstanceRef.make("skill/coding-review");
  const usual = { plugin: PluginId.make("coding") };
  expect(level({}, review, usual)).toBe("on");
  expect(level({ plugins: { coding: false } }, review, usual)).toBe("off");
  expect(level({ plugins: { jira: false } }, review, usual)).toBe("on");
  expect(level({ plugins: { coding: false }, general: { "skill/*": "demand" } }, review, usual)).toBe("demand");
});

interface Case {
  readonly zone?: ZoneId;
  /** Those of the instance. */
  readonly in?: Zones;
  readonly level?: Level;
  readonly word?: Pick<EquipmentWord, "isHere" | "by">;
  readonly ref?: InstanceRef;
  readonly isAttached?: boolean;
  readonly isTemporary?: boolean;
}
const standing = ({ zone = A, in: zones = onlyIn(A), word, ref = GRAFANA, ...of }: Case) =>
  standingIn(
    {
      zoneId: zone,
      words: word === undefined ? [] : [{ ref, ...word }],
      settings: settingsOf(of.level === undefined ? {} : { general: { "*": of.level, "env/*": of.level } }),
      attached: new Set(of.isAttached === true ? [ref] : []),
    },
    { ref, zones, usual: null, isTemporary: of.isTemporary === true },
  ).standing;
const [byPerson, byAgent] = [
  { isHere: true, by: "person" },
  { isHere: true, by: "agent" },
] as const;
const away = { isHere: false, by: "person" } as const;

it("is here if it is On, or was brought in, and as its level says otherwise", () => {
  expect(standing({ level: "on" })).toBe("here");
  expect(standing({ level: "demand" })).toBe("demand");
  expect(standing({ level: "off" })).toBe("off");
  expect(standing({ level: "demand", word: byAgent })).toBe("here");
  expect(standing({ level: "demand", word: byPerson })).toBe("here");
});

it("keeps what a person brought in when its level becomes Off, and not what an agent took", () => {
  expect(standing({ level: "off", word: byPerson })).toBe("here");
  expect(standing({ level: "off", word: byAgent })).toBe("off");
});

it("is not here once a person sent it away, whatever its level", () => {
  expect(standing({ level: "on", word: away })).toBe("away");
  expect(standing({ level: "demand", word: away })).toBe("away");
});

it("is nothing to threads of another zone, whatever anybody said", () => {
  for (const word of [undefined, byPerson, byAgent, away]) {
    for (const said of ["on", "demand", "off"] as const) {
      expect(standing({ in: onlyIn(B), level: said, ...(word === undefined ? {} : { word }) })).toBe("outside");
    }
  }
  // Nor is it one that is in no zone at all.
  expect(standing({ in: NO_ZONE, level: "on" })).toBe("outside");
});

it("goes by the one zone of the thread, in however many the thing is", () => {
  expect(standing({ in: onlyIn(A, B, C), level: "on" })).toBe("here");
  expect(standing({ zone: B, in: onlyIn(A, B), level: "demand" })).toBe("demand");
  expect(standing({ zone: B, in: ALL_ZONES, level: "demand" })).toBe("demand");
});

it("brings an environment only by attaching it", () => {
  const env = { ref: NIMBUS } as const;
  expect(standing({ ...env, level: "on" })).toBe("demand");
  expect(standing({ ...env, level: "off", isAttached: true })).toBe("here");
  expect(standing({ ...env, level: "demand", word: byPerson })).toBe("demand");
  expect(standing({ ...env, level: "on", word: away })).toBe("away");
  // One that Loft made for another conversation.
  expect(standing({ ...env, level: "on", isTemporary: true })).toBe("outside");
  expect(standing({ ...env, isTemporary: true, isAttached: true })).toBe("here");
});

it("is named in a message by its ref", () => {
  const target = { kind: "equipment", id: "aperture/work" } as const;
  expect(mentionHref(target)).toBe("loft:equipment/aperture/work");
  expect(parseMentionHref("loft:equipment/aperture/work")).toEqual(target);
  expect(mentionsIn("Look with [@work](loft:equipment/aperture/work).")).toEqual([{ ...target, label: "work" }]);
  expect(parseMentionHref("loft:equipment/aperture")).toBeUndefined();
});
