import { unsavedHere } from "@loft/client/unsaved/unsaved";
import { PHONE, sizePage } from "./page.ts";
import { coding } from "./runningPlugin.ts";
import { flushSync } from "react-dom";
import { answerAccesses } from "./accesses.ts";
import { openApp, wordsOf } from "./app.ts";

import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { afterAll, expect, it, vi } from "vite-plus/test";

const plugin = (id: string, name: string): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} plugin`,
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

vi.stubGlobal("PublicKeyCredential", vi.fn());
afterAll(() => {
  vi.unstubAllGlobals();
});

sizePage(PHONE);
const app = await openApp([], (server) => {
  answerAccesses(server);
  server.answer("providers.models", () => []);
  server.answer("providers.list", () => []);
  server.answer("providers.presets", () => []);
  server.answer("harnesses.list", () => []);
  server.answer("harnesses.kinds", () => []);
  server.answer("computers.waiting", () => []);
  server.answer("environments.visits", () => []);
  server.answer("environments.list", () => []);
  const basics = [coding, plugin("pi", "Pi"), plugin("crafts", "Crafts")];
  const sandbox = plugin("microsandbox", "Microsandbox");
  server.answer("plugins.watch", () => [[...basics, sandbox]]);
  server.answer("plugins.turn", () => {
    server.tell("plugins.watch", [[...basics, { ...sandbox, state: { _tag: "Off" } }]]);
  });
});

const dialogs = () => document.querySelectorAll('[data-slot="dialog-popup"]').length;
/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);

it("leads through the setup of a server on a phone, and past what its plugins do not have", async () => {
  await app.until("the choice of plugins", () => app.asksSomething());
  expect(document.body.textContent).toContain("Remote server");
  await app.press("Skip for now");
  await app.touch("Resume setup tour");

  await app.press("Minimal");
  await app.until("sandboxes to be turned off", () =>
    app.server.asked("plugins.turn").some(({ id, isOn }) => id === "microsandbox" && !isOn),
  );
  await app.press("Start guided tour");
  await comesTo("Add a model in Settings → Models");

  await app.press("Next");
  await comesTo("Give agents somewhere to work");
  expect(document.querySelector("[data-slot=spotlight]")?.textContent).not.toContain("sandbox template");

  await app.press("Next");
  await comesTo("Add a passkey in Settings → Sign-in");

  await app.press("Next");
  await comesTo("Start your first thread");
  await app.press("Back");
  await comesTo("Add a passkey in Settings → Sign-in");
});

it("lets a dialog lie over it, which alone goes with Escape", async () => {
  await app.press("Back");
  await comesTo("Give agents somewhere to work");
  await app.press("Back");
  await comesTo("Add a model in Settings → Models");

  const add = [...document.querySelectorAll<HTMLElement>("[data-page=models] button")].find(
    (one) => wordsOf(one) === "Add to Providers",
  );
  flushSync(() => {
    add?.click();
  });
  await app.until("the dialog for a provider", () => dialogs() === 2);
  app.key("Escape");
  await app.until("the dialog to be gone", () => dialogs() === 1);
  expect(title()).toBe("Add a model in Settings → Models");
});

it("asks for what was typed before it goes on", async () => {
  const release = unsavedHere.hold({
    name: "Model",
    isUnsaved: () => true,
    canBeSaved: () => true,
    save: () => Promise.resolve(true),
    discard: () => undefined,
  });
  await app.press("Next");
  await app.press("Cancel");
  release();
  expect(title()).toBe("Add a model in Settings → Models");
  await app.press("Next");
  await comesTo("Give agents somewhere to work");
});
