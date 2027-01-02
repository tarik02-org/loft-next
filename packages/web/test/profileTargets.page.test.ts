import { allHere, oneHere, openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";

import { ModelId } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import { ProfileId } from "@loft/domain/Profile";
import type { SpeechModel } from "@loft/domain/speechModels";
import { expect, it } from "vite-plus/test";

const opus = { ...MODEL, id: ModelId.make("harbour/opus"), provider: "harbour", name: "Opus" };
const haiku = { ...MODEL, id: ModelId.make("demo/haiku"), name: "Haiku" };
const reader: Profile = {
  _tag: "Agent",
  id: ProfileId.make("reader"),
  name: "Reader",
  model: haiku.id,
  engine: MODEL.engine,
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
};
let careful: Profile = {
  ...reader,
  id: ProfileId.make("careful"),
  name: "Careful",
  model: MODEL.id,
  targets: [{ profile: reader.id }],
  strategy: "failover",
};

const HEARING: ReadonlyArray<SpeechModel> = ["one", "two"].map((name) => ({
  id: ModelId.make(`harbour/${name}`),
  name,
  vendor: "harbour",
  provider: "harbour",
  hears: false,
  price: null,
}));

const app = await openApp(["Harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
  server.answer("handover.ways", () => []);
  server.answer("providers.health", () => []);
  server.answer("providers.models", () => [MODEL, opus, haiku]);
  server.answer("profiles.list", () => [careful, reader]);
  server.answer("speech.models", () => HEARING);
  server.answer("profiles.create", ({ newId, profile }) => ({ id: ProfileId.make(newId ?? "made"), ...profile }));
  server.answer("profiles.update", ({ profileId, profile }) => {
    if (profile._tag === "Order") {
      throw new Error("An agent works with it");
    }
    careful = { id: profileId, ...profile };
    return careful;
  });
});

it("keeps its target when adding a model, moving it first and balancing new threads", async () => {
  window.history.pushState(null, "", "/?settings=profiles");
  await app.press("Careful");
  await app.button("Save");
  expect(oneHere('[aria-label="Target order"]')?.textContent).toContain("Reader");

  await app.press("One project");
  await app.fill("Hard problems, expensive", "Hard problems");
  await app.press("Save");
  await app.until("updated purpose", () => careful.purpose === "Hard problems");
  expect(careful.projectId).toBeDefined();
  expect(careful.targets).toEqual([{ profile: reader.id }]);

  await app.press("Careful");
  await app.press("Targets: Add target");
  await app.fill("Search targets", "harbour");
  await app.until("only Opus", () => {
    const rows = allHere("[role=option]");
    return rows.length === 1 && rows[0]?.textContent.includes("Opus") === true;
  });
  app.key("Enter");
  await app.press("Move Opus up");
  await app.press("Move Opus up");
  await app.press("Load balance");
  await app.press("Save");
  await app.until("updated profile", () => careful.strategy === "balance");
  expect(careful.model).toBe(opus.id);
  expect(careful.targets).toEqual([MODEL.id, { profile: reader.id }]);

  await app.press("Careful");
  await app.press("By limits");
  await app.press("Save");
  await app.until("balanced by limits", () => careful.strategy === "mostLeft");

  await app.press("Careful");
  await app.press("Remove Echo");
  await app.press("Failover");
  await app.press("Save");
  await app.until("only the profile left as backup", () => careful.targets?.length === 1);
  expect(careful.targets).toEqual([{ profile: reader.id }]);
  expect(careful.strategy).toBe("failover");

  await app.press("Careful");
  await app.press("Remove Reader");
  await app.press("Save");
  await app.until("one target", () => (careful.targets?.length ?? 0) === 0);
  expect(careful.targets).toBeUndefined();
  expect(careful.strategy).toBeUndefined();
});

it("makes one that writes down speech out of a name and models in order", async () => {
  window.history.pushState(null, "", "/?settings=profiles");
  await app.press("Add to Profiles");
  await app.press("Transcribe");
  await app.fill("Dictation", "Notes");
  for (const name of ["one", "two"]) {
    await app.press("Models: Add model");
    const row = () => allHere("[role=option]").find(({ textContent }) => textContent.startsWith(name));
    await app.until(name, () => row() !== undefined);
    row()?.click();
  }
  await app.press("Move two up");
  await app.press("Save");
  await app.until("the new one", () => app.server.asked("profiles.create").length > 0);
  expect(app.server.asked("profiles.create").at(-1)).toMatchObject({
    profile: {
      name: "Notes",
      asks: "speech",
      models: ["harbour/two", "harbour/one"],
    },
  });
});
