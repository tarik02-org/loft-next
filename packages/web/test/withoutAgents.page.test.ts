import { agent, openApp, user } from "./app.ts";

import { EngineId } from "@loft/domain/Engine";
import { expect, it } from "vite-plus/test";

import { MODEL } from "./conversations.ts";

it("shows a conversation, and lets one write, before anybody knows what agents are called", async () => {
  const app = await openApp(["waiting"], (server) => {
    server.withhold("profiles.engines");
    // The thread has not the usual one, so its name would be said.
    server.answer("settings.get", () => ({ engines: { "*": { engine: MODEL.engine } } }));
    server.answer("providers.models", () => [{ ...MODEL, engine: EngineId.make("other") }, MODEL]);
  });
  app.say("waiting", "idle", [user("First."), agent("Answer to it.")]);
  await app.open("waiting");
  await app.sees("Answer to it.");
  await app.write("Second.");
  await app.button("Send");
  expect(app.server.asked("profiles.engines").length).toBeGreaterThan(0);
  expect(app.count(MODEL.name)).toBeGreaterThan(0);
  expect(app.count(`on ${MODEL.engine}`)).toBe(0);
  // Nor is any said to be turned off.
  window.history.pushState(null, "", "/?settings=harnesses");
  await app.sees("Which harness runs which models, and how.");
  await app.sees("What can't be used with certain models.");
  expect(document.body.textContent).not.toContain("is turned off");
});
