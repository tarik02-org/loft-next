import { expect, it } from "vite-plus/test";

import { ModelId } from "./Model.ts";
import { ProfileId } from "./Profile.ts";
import type { Settings } from "./Settings.ts";
import { changedBy } from "./SettingsChange.ts";
import type { SettingsChange } from "./SettingsChange.ts";
import { parseSettingsId, settingsId } from "./settingsLinks.ts";
import { ProjectId } from "./Project.ts";
import { KNOWN_SETTINGS, saidBefore, saysAlready } from "./settingValues.ts";
import type { WantedValue } from "./settingValues.ts";

const model = ModelId.make("demo/echo");

it("lets agents propose these changes, and nothing beside them", () => {
  const wanted: Readonly<Record<string, readonly [WantedValue, SettingsChange]>> = {
    "general/part:newThreads": [
      { model, effort: "low" },
      { model, effort: "low", speed: null },
    ],
    "general/part:subagents": [{ model }, { subagentModel: model }],
    "general/part:settle": [14, { settleAfterDays: 14 }],
    "general/part:settleWhenDone": [2, { settleWhenDone: true, settleDoneAfterHours: 2 }],
    "general/part:quiet": [true, { isQuiet: true }],
    "general/part:coolAfterMinutes": [30, { machines: { coolAfterMinutes: 30 } }],
    "notifications/part:asks": [false, { notifications: { asks: false } }],
    "notifications/part:failed": [false, { notifications: { failed: false } }],
    "notifications/part:done": [false, { notifications: { done: false } }],
    "notifications/part:names": [false, { notifications: { names: false } }],
    "harnesses/part:waitMinutes": [9, { failover: { waitMinutes: 9 } }],
    "harnesses/part:switchAfterWait": [false, { failover: { switchAfterWait: false } }],
    "harnesses/part:maxFailoversPerTurn": [7, { failover: { maxFailoversPerTurn: 7 } }],
    "harnesses/part:delaySeconds": [7, { failover: { delaySeconds: 7 } }],
  };
  const proposable = KNOWN_SETTINGS.flatMap(({ page, part, proposable: known }) =>
    known === undefined ? [] : [[`${page}/${part.id}`, known.change] as const],
  );
  expect(Object.fromEntries(proposable.map(([key, change]) => [key, change(wanted[key]?.[0] ?? true)]))).toStrictEqual(
    Object.fromEntries(Object.entries(wanted).map(([key, [, change]]) => [key, change])),
  );
});

it("leads back to what was said before, also in settings that have names", () => {
  const before: Settings = {
    model: { profile: ProfileId.make("00000000-0000-4000-8000-000000000001") },
    failover: { waitMinutes: 4, maxFailoversPerTurn: 2 },
    instructions: "Be brief.",
  };
  const change = { model, effort: "low", failover: { waitMinutes: 9, delaySeconds: 3 } } as const;
  const after = changedBy(before, change);
  expect(after).not.toEqual(before);
  expect([before, after].map((said) => saysAlready(said, change))).toEqual([false, true]);
  expect(changedBy(after, saidBefore(before, change))).toEqual(before);
});

it("names a row everywhere, and in a project", () => {
  const row = { page: "general", row: "part:settle" } as const;
  const projectId = ProjectId.make("00000000-0000-4000-8000-000000000002");
  for (const [target, id] of [
    [{ at: { _tag: "Everywhere" }, ...row }, "general/part:settle"],
    [{ at: { _tag: "Project", projectId }, ...row }, `project/${projectId}/general/part:settle`],
  ] as const) {
    expect(settingsId(target)).toBe(id);
    expect(parseSettingsId(id)).toEqual(target);
  }
  expect(["", "project/harbour"].map(parseSettingsId)).toEqual([undefined, undefined]);
});
