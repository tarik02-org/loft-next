import { oneHere, openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";

import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import { changedBy } from "@loft/domain/SettingsChange";
import type { Zone } from "@loft/domain/Zone";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

const profiles = ["Careful", "Quick", "Local", "Reader"].map((name) => ({
  _tag: "Agent" as const,
  id: ProfileId.make(name),
  name,
  engine: MODEL.engine,
  model: name === "Reader" ? ModelId.make("harbour/opus") : MODEL.id,
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
}));
const inherited = profiles.slice(0, 3).map(({ id }) => id);
let work: Zone = { id: ZoneId.make("work"), name: "Work", isUsual: true, settings: {} };

const app = await openApp(["Harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
  server.answer("profiles.list", () => profiles);
  server.answer("profiles.engines", () => [{ id: MODEL.engine, name: "Paddle", options: {} }]);
  server.answer("providers.models", () => [
    MODEL,
    { ...MODEL, id: ModelId.make("harbour/opus"), provider: "harbour", name: "Opus" },
  ]);
  server.answer("providers.health", () => [
    { provider: "harbour", model: null, reason: "auth", state: "auth_broken", failures: 1, until: null },
  ]);
  server.answer("settings.get", () => ({ failover: { profiles: inherited } }));
  server.answer("zones.list", () => [work, { ...work, id: ZoneId.make("home"), name: "Home", isUsual: false }]);
  server.answer("zones.update", ({ settings }) => {
    work = { ...work, settings: changedBy(work.settings, settings ?? {}) };
    return work;
  });
});

it("edits an inherited order in one searchable picker without changing the source", async () => {
  window.history.pushState(null, "", "/?settings=models&place=work");
  await app.sees("From Everywhere");
  const trigger = oneHere('button[aria-label="Edit backup profiles"]');
  expect(trigger?.textContent).toContain("+1");
  await app.press("Edit backup profiles");
  await app.fill("Search profiles", "HARBOUR опус");
  await app.button("Add Reader");
  await app.until("only matching backups", () => oneHere('button[aria-label="Remove Quick"]') === null);
  await app.sees("Sign-in failed");
  expect(oneHere('[aria-label="Available profiles"]')?.textContent).toContain("Sign-in failed");

  const inOrder = (...names: string[]) =>
    app.until(`backups: ${names.join(", ")}`, () => {
      const shown = Array.from(
        document.querySelectorAll('[aria-label="Backup order"] li button[aria-label^="Remove "]'),
        (button) => button.getAttribute("aria-label")?.slice(7),
      );
      return shown.join() === names.join() && work.settings.failover?.profiles?.join() === names.join();
    });

  await app.press("Add Reader");
  await inOrder("Careful", "Quick", "Local", "Reader");
  await app.press("Move Reader up");
  await inOrder("Careful", "Quick", "Reader", "Local");
  await app.press("Move Careful down");
  await inOrder("Quick", "Careful", "Reader", "Local");
  await app.press("Remove Local");
  await inOrder("Quick", "Careful", "Reader");
  await app.fill("Search profiles", "Paddle");
  await app.button("Add Local");
  app.key("Escape");
  await app.press("Reset Backup profiles");
  await app.until("inherited order", () => work.settings.failover === undefined);
  expect(inherited).toEqual(["Careful", "Quick", "Local"]);
});
