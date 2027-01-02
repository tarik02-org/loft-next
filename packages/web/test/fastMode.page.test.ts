import { allHere, oneHere, openApp, wordsOf } from "./app.ts";
import { MODEL } from "./conversations.ts";

import { changedBy } from "@loft/domain/SettingsChange";
import type { Settings } from "@loft/domain/Settings";
import { ProfileId } from "@loft/domain/Profile";
import type { Profile } from "@loft/domain/Profile";
import { expect, it } from "vite-plus/test";

let profile: Profile = {
  _tag: "Agent",
  id: ProfileId.make("quick"),
  name: "Quick",
  model: MODEL.id,
  engine: MODEL.engine,
  effort: null,
  speed: "ultrafast",
  compactAt: null,
  maxSteps: null,
  options: {},
};
let settings: Settings = { model: MODEL.id, speed: "ultrafast" };
const app = await openApp(["tides"], (server) => {
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
  server.answer("providers.imageModels", () => []);
  server.answer("secrets.list", () => ({ secrets: [] }));
  server.answer("policies.list", () => []);
  server.answer("providers.models", () => [
    {
      ...MODEL,
      speeds: ["normal", "fast", "ultrafast"],
      facts: {
        ...MODEL.facts,
        speedPrices: { fast: { input: 5, output: 20, cacheRead: 1, cacheWrite: 5, tiers: [] } },
      },
    },
  ]);
  server.answer("harnesses.kinds", () => []);
  server.answer("profiles.list", () => [profile]);
  server.answer("profiles.update", ({ profileId, profile: next }) => {
    if (next._tag === "Order") {
      throw new Error("An agent works with it");
    }
    profile = { id: profileId, ...next };
    return profile;
  });
  server.answer("handover.ways", () => []);
});

const pressInFront = async (name: string) => {
  const button = () => allHere("[role=dialog] button").findLast((one) => wordsOf(one) === name);
  await app.until(name, () => button() !== undefined);
  button()?.click();
};

const option = (name: string) =>
  allHere("[role=radiogroup][aria-label=Speed] button").find(({ textContent }) => textContent.startsWith(name));

const picker = () => oneHere("main [data-start] [data-model]");

it("shows the rate before choosing Fast and starts the thread with it", async () => {
  await app.open("tides");
  await app.pressNew();
  await app.until("the model of a new thread", () => picker()?.getAttribute("aria-label")?.includes("Echo") === true);
  expect(picker()?.getAttribute("aria-label")).toContain("Ultrafast");
  picker()?.click();
  await pressInFront("SpeedUltrafast");
  await app.until("the choices", () => option("Fast") !== undefined);
  expect(option("Fast")?.textContent).toContain("$5 / $20");
  option("Fast")?.click();
  await app.until("Fast in the composer", () => picker()?.getAttribute("aria-label")?.includes("Fast") === true);
  picker()?.click();
  await app.until("the current model", () => oneHere("[role=option][aria-selected=true]") !== null);
  oneHere("[role=option][aria-selected=true]")?.click();
  await app.write("Report the tide");
  app.server.withhold("threads.start");
  app.send();
  await app.until("the thread to be started", () => app.server.asked("threads.start").length > 0);
  expect(app.server.asked("threads.start")[0]).toMatchObject({ model: MODEL.id, speed: "fast" });
});

it("shows the speed saved in a profile and sends the new choice", async () => {
  window.history.pushState(null, "", "/?settings=profiles");
  await app.press("Quick");
  await pressInFront("Model: Echo, Ultrafast");
  await pressInFront("SpeedUltrafast");
  await app.until("the choices", () => option("Ultrafast") !== undefined);
  expect(option("Ultrafast")?.getAttribute("aria-checked")).toBe("true");
  option("Fast")?.click();
  await app.until("the new speed", () => oneHere('[role=dialog] [aria-label="Model: Echo, Fast"]') !== null);
  await pressInFront("Save");
  await app.until("the profile to be saved", () => profile.speed === "fast");
});

it("saves speed with the model in General", async () => {
  window.history.pushState(null, "", "/?settings=general");
  await pressInFront("Model of new threads: Echo, Ultrafast");
  await app.until("the current model", () => oneHere("[role=option][aria-selected=true]") !== null);
  await pressInFront("SpeedUltrafast");
  await app.until("the choices", () => option("Fast") !== undefined);
  option("Fast")?.click();
  await app.until("the speed to be saved", () => settings.speed === "fast");
  expect(app.server.asked("settings.change").at(-1)).toMatchObject({ model: MODEL.id, effort: null, speed: "fast" });
});
