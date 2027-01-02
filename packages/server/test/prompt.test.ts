import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { ENV, refOf, SKILL } from "@loft/domain/Equipment";
import { PluginId } from "@loft/domain/Plugin";
import { resolve } from "@loft/domain/Settings";
import type { Layer, Settings } from "@loft/domain/Settings";
import { SkillName } from "@loft/domain/Skill";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { instructionParts } from "../src/agent/prompt.ts";
import { shellWords } from "../src/agent/shellWords.ts";
import { tellUnlisted } from "../src/agent/unlisted.ts";
import { NOTHING_TOLD } from "./support/nothingTold.ts";
import { instructionsOf, LOFT } from "../src/context/part.ts";
import { equippedOf } from "./support/equipped.ts";

/** Told in whole words, so that whoever reviews a change of the prompt reads what agents will. */
const fixture = (name: string) => `./fixtures/prompts/${name}.txt`;

const layerOf = (kind: Layer["source"]["kind"], name: string, settings: Settings): Layer => ({
  source: { kind, id: kind === "global" ? null : name, name },
  settings,
});
const LAYERS = [
  layerOf("global", "Everywhere", { instructions: "Be kind.\n\n# A title\n" }),
  layerOf("policy", "Careful", { instructions: "Ask first.", repositories: ["https://github.com/a/b.git"] }),
  layerOf("project", "Loft", { instructions: "Run the tests.", repositories: ["git@gitlab.com:c/d.git"] }),
];

const plugin = (id: string) => ({
  plugin: PluginId.make(id),
  name: id,
  toolsets: [],
});
const WAITING = { description: "", parameters: {}, resumable: false, readOnly: true, run: () => Effect.succeed("") };
const words = (...about: Parameters<typeof instructionParts>) => instructionsOf(instructionParts(...about));

const place: Environment = {
  id: EnvironmentId.make("an-environment"),
  name: "nimbus",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};
const equipped = equippedOf("project");

it.effect("tells an agent these words", () =>
  Effect.gen(function* () {
    const own = { ...equipped.own, name: "Inner", isNamed: true };
    const bare = words(
      { ...equipped, own: { ...own, isNamed: false }, environments: [], settings: resolve([]) },
      { isSubagent: false, streamsCalls: true, canStart: true, isAwaited: false, skills: [], equipment: NOTHING_TOLD },
    );
    const full = words(
      {
        ...equipped,
        own,
        parents: [
          { ...own, name: "Outer" },
          { ...own, name: "Middle" },
        ],
        environments: [{ ...place, name: "nimbus" }],
        settings: resolve(LAYERS),
      },
      {
        isSubagent: false,
        streamsCalls: false,
        canStart: true,
        isAwaited: false,
        skills: [
          { name: SkillName.make("effect"), description: "For Effect." },
          { name: SkillName.make("later"), description: "Came in later." },
        ],
        equipment: {
          atFirst: new Set([refOf(ENV, "nimbus"), refOf(SKILL, "effect")]),
          servers: "# MCP servers\n\n- `tracker`: 2 tools.",
          plugins: [
            { ...plugin("notes"), instructions: "Notes are kept with `notes__add`." },
            { ...plugin("aperture"), instructions: "Pages are opened with `aperture__open`." },
          ],
          takeable: "# What you can bring in\n\n- `mcp/grafana`: MCP server",
          hasServers: true,
        },
        made: "Loft made these environments from templates: nimbus.",
        unlisted: tellUnlisted([
          {
            name: "loft",
            description: "",
            isDeferred: true,
            tools: [
              { ...WAITING, name: "sign_in", rareFor: "sign-ins and secrets" },
              { ...WAITING, name: "start_project", rareFor: "other threads and projects" },
              { ...WAITING, name: "find_login", rareFor: "sign-ins and secrets" },
            ],
          },
        ]),
        contributed: [
          {
            id: "loft/memory",
            source: LOFT,
            title: "Memory",
            text: "# Memory\n\nThere are no memories for this place yet.",
          },
        ],
      },
    );
    const awaited = words(
      { ...equipped, own: { ...own, isNamed: false }, environments: [], settings: resolve(LAYERS.slice(0, 1)) },
      {
        isSubagent: true,
        streamsCalls: true,
        canStart: false,
        isAwaited: true,
        skills: [],
        equipment: { ...NOTHING_TOLD, takeable: `# What you can bring in\n\n- \`${ENV}/nimbus\`` },
      },
    );
    const told = { bare, full, awaited };
    yield* Effect.promise(() => expect(told.bare).toMatchFileSnapshot(fixture("bare")));
    yield* Effect.promise(() => expect(told.full).toMatchFileSnapshot(fixture("full")));
    yield* Effect.promise(() => expect(told.awaited).toMatchFileSnapshot(fixture("awaited")));
  }),
);

it("does not offer an environment that is turned off, and says that it is", () => {
  const [off, on] = [
    { ...place, name: "local", isTurnedOff: true as const },
    { ...place, name: "nimbus" },
  ];
  const toldWith = (environments: ReadonlyArray<typeof place>) =>
    words(
      { ...equipped, environments },
      {
        isSubagent: false,
        streamsCalls: true,
        canStart: true,
        isAwaited: false,
        skills: [],
        equipment: { ...NOTHING_TOLD, atFirst: new Set([refOf(ENV, "local"), refOf(ENV, "nimbus")]) },
      },
    );
  const [one, both] = [toldWith([off]), toldWith([off, on])];
  const isOff = "Turned off, so nothing can be done there, whatever else names it: local.";
  expect(one).toContain("No environment that works is attached at first.");
  expect(both).toContain("- nimbus\n");
  for (const text of [one, both]) {
    expect(text).toContain(isOff);
    expect(text).not.toContain("- local");
  }
});

/** What an agent is told that has so many skills, each described with so many characters. */
const withSkills = (count: number, length: number) =>
  words(equipped, {
    isSubagent: false,
    streamsCalls: true,
    canStart: false,
    isAwaited: false,
    equipment: {
      ...NOTHING_TOLD,
      atFirst: new Set(Array.from({ length: count }, (_, index) => refOf(SKILL, `skill-${index}`))),
    },
    skills: Array.from({ length: count }, (_, index) => ({
      name: SkillName.make(`skill-${index}`),
      description: "word ".repeat(length / 5),
    })),
  });

it("keeps the list of skills short, however many there are", () => {
  const [none, few, many, thousands] = [
    withSkills(0, 0),
    withSkills(3, 1000),
    withSkills(60, 1000),
    withSkills(5000, 1000),
  ];
  expect(none).not.toContain("skill");
  expect(few).toContain("word ".repeat(200).trim());
  expect(few).not.toContain("index.txt");
  expect(many).toContain("\n- skill-59: word");
  expect(many).toContain("/skills/index.txt");
  expect(thousands).toContain("skill-90");
  expect(thousands).toMatch(/and \d+ more/);
  expect(thousands.length - none.length).toBeLessThan(25_000);
});

const found = (...names: ReadonlyArray<string>) => shellWords(names.map((name) => ({ name, path: `/bin/${name}` })));

it("tells which shells there are only where something can be chosen, or Bash is not there", () => {
  expect([shellWords(), found("bash")]).toEqual(["", ""]);
  expect(found("bash", "zsh", "fish")).toBe(" (commands run in Bash, or with `shell` in zsh, fish)");
  expect(found("pwsh", "cmd")).toBe(" (no Bash; `shell` can be pwsh, cmd)");
});
