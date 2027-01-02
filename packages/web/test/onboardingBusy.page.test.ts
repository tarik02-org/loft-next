import { calls, openApp, user, wordsOf } from "./app.ts";
import { typeInto } from "./draw.ts";

import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId } from "@loft/domain/Environment";
import { HarnessKindId } from "@loft/domain/Harness";
import type { Harness } from "@loft/domain/Harness";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { ProviderName } from "@loft/domain/Provider";
import type { Provider } from "@loft/domain/Provider";
import type { Thread } from "@loft/domain/Thread";
import { stays } from "@loft/domain/testing/waiting";
import { ALL_ZONES } from "@loft/domain/Zones";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import { MODEL, threadOf } from "./conversations.ts";

// What a stop asks for is done in the middle of the tour, which waits for it.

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

const LOCAL: Environment = {
  id: EnvironmentId.make("local"),
  name: "local",
  target: { _tag: "Local" },
  zones: ALL_ZONES,
};
const OARS = { id: HarnessKindId.make("oars"), name: "Oars", version: "2.1.0", home: "", mark: "Claude" };

const FAILED: Harness = {
  name: ProviderName.make("oars"),
  kind: OARS.id,
  environmentId: LOCAL.id,
  folder: "~/oars",
  program: null,
  repository: null,
  state: { _tag: "Failed", detail: "There is no build of Oars for this computer" },
  models: [],
  hasPlugin: true,
};
const FIRST = threadOf("first", { state: "running" });

let providers: ReadonlyArray<Provider> = [];
let harnesses: ReadonlyArray<Harness> = [];
let threads: ReadonlyArray<Thread> = [];
let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["first"], (server) => {
    server.answerFor("telegram", TelegramRpcs, { bots: () => [] });
    server.answer("threads.list", () => threads);
    server.answer("providers.models", () => (providers.length === 0 ? [] : [MODEL]));
    server.answer("providers.list", () => providers);
    server.answer("providers.presets", () => []);
    server.answer("providers.save", ({ name, baseUrl }) => {
      const saved: Provider = {
        name,
        baseUrl,
        protocol: null,
        credential: null,
        ownsKey: false,
        headers: [],
        offersAll: true,
        variable: null,
        models: [],
      };
      providers = [saved];
      return saved;
    });
    server.answer("harnesses.list", () => harnesses);
    server.answer("harnesses.kinds", () => [OARS]);
    server.answer("harnesses.look", () => FAILED);
    server.answer("harnesses.save", () => {
      harnesses = [FAILED];
      return FAILED;
    });
    server.answer("computers.waiting", () => []);
    server.answer("environments.visits", () => []);
    server.answer("environments.list", () => [LOCAL]);
    server.answer("plugins.watch", () => [[plugin("crafts", "Crafts"), plugin("telegram", "Telegram")]]);
  });
});

/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming], [data-aside]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);
const aside = () => document.querySelector("[data-slot=spotlight][data-aside]");
const stepsAside = (stop: string) =>
  app.until(`“${stop}” to step aside`, () => aside()?.querySelector("h2")?.textContent === stop);
const isOver = () => app.until("the tour to be gone", () => document.querySelector("[data-slot^=spotlight]") === null);
const offers = () =>
  [...document.querySelectorAll<HTMLElement>("[data-app-sidebar] button")].find((one) =>
    /^(Resume setup tour|Take a look around)/u.test(wordsOf(one)),
  );
const inFront = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog]:not([data-slot=spotlight])")]
    .findLast((one) => one.textContent.startsWith("New provider"))
    ?.querySelector<HTMLElement>(selector);
const press = async (selector: string) => {
  await app.until(selector, () => inFront(selector) !== null && inFront(selector) !== undefined);
  flushSync(() => inFront(selector)?.click());
};
const write = async (field: string, text: string) => {
  await app.until(field, () => inFront(`input[name=${field}]`) instanceof HTMLInputElement);
  const input = inFront(`input[name=${field}]`);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`There is no field ${field}`);
  }
  typeInto(input, text);
};

const option = () =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find(({ textContent }) => textContent === "Oars");
const waits = () => document.querySelector("[data-slot=spotlight][data-coming] h2")?.textContent;
const allow = () => [...document.querySelectorAll<HTMLElement>("main button")].find((one) => wordsOf(one) === "Allow");
const step = () => document.querySelector("[data-slot=spotlight] .tabular-nums")?.textContent;

/** In the settings, which lie under the words of the tour. */
const pressInSettings = (name: string) => {
  flushSync(() => {
    [...document.querySelectorAll<HTMLElement>("[data-page=models] button")]
      .find((one) => wordsOf(one) === name)
      ?.click();
  });
};
const add = () => {
  pressInSettings("Add to Providers");
};

const MODELS = "Add a model in Settings → Models";

it("waits on the page of a provider that does not work, which says why, and goes on from there", async () => {
  await app.until("the choice of plugins", () => app.asksSomething());
  await app.press("Start guided tour");
  await comesTo(MODELS);

  add();
  await stepsAside(MODELS);
  await press("[role=combobox]");
  await app.until("Oars", () => option() !== undefined);
  flushSync(() => option()?.click());
  await press("button[type=submit]");
  await app.sees("There is no build of Oars for this computer");
  await app.until("the words to say so", () => aside()?.textContent.includes("No model can be used yet") === true);

  expect(document.querySelector("[data-slot=spotlight-ring]")?.parentElement?.className).toContain("opacity-0");
  await app.press("Next");
  await comesTo("Give agents somewhere to work");
});

it("is still there once a provider was added, and goes on to the next stop", async () => {
  harnesses = [];
  app.server.tell("changes.watch", [["providers"]]);
  await app.press("Back");
  await comesTo(MODELS);

  add();
  await write("name", "gateway");
  await write("baseUrl", "https://gateway.test");
  await write("key", "a key");
  await press("button[type=submit]");
  await app.sees("All providers");
  await app.until("the words to say so", () => aside()?.textContent.includes("Your models are ready") === true);

  await app.press("Next");
  await comesTo("Give agents somewhere to work");
  await app.press("Back");
  await stepsAside(MODELS);
  pressInSettings("All providers");
  await comesTo(MODELS);
  expect(aside()).toBeNull();
  await app.press("Next");
  await comesTo("Give agents somewhere to work");
});

it("waits wherever the person is led on from a stop", async () => {
  window.history.pushState(null, "", "/sandboxes");
  await stepsAside("Give agents somewhere to work");
  await app.press("Next");
  await comesTo("Connect your chats");
  await app.press("Next");
  await comesTo("Start your first thread");
  expect(step()).toBe("Step 4 of 10");
});

it("goes on around the thread that was started, however long that took, as one tour", async () => {
  const before = step();
  app.server.withhold("threads.start");
  await app.write("Look over the web app");
  app.send();
  await app.until("the server to be asked", () => app.server.asked("threads.start").length > 0);
  await app.until("it to wait", () => waits() !== undefined);
  const last = await Effect.runPromise(Effect.sync(waits).pipe(stays((stop) => stop === "Start your first thread")));
  expect(last).toBe("Start your first thread");

  threads = [FIRST];
  app.server.answer("threads.start", () => FIRST);
  app.server.giveNow("threads.start");
  await comesTo("Your threads and projects");
  expect(window.location.pathname).toBe("/threads/first");
  expect(document.querySelector("[data-slot=spotlight]")?.textContent).toContain("Your agent is at work");
  expect([before, step()]).toEqual(["Step 4 of 10", "Step 5 of 10"]);
  expect(offers()).toBeUndefined();
});

it("steps aside for what the agent asks, and is not offered any more once it is skipped", async () => {
  app.server.answer("requests.answer", app.settle);
  app.say("first", "running", [user("Look over the web app"), calls("call", "publish", {})]);
  app.ask("first", "call", {
    _tag: "Approval",
    action: { kind: "tool.call", target: "harbor/publish", detail: "Version 2" },
  });
  await stepsAside("Your threads and projects");
  app.key("Escape");
  await app.until("its card", () => allow() !== undefined);
  flushSync(() => allow()?.click());
  await comesTo("Your threads and projects");

  app.say("first", "failed", []);
  await stepsAside("Your threads and projects");
  await app.press("Next");
  await comesTo("Open something in a tab");
  await app.press("Skip tour");
  await isOver();
  expect(offers()).toBeUndefined();
});
