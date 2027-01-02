import { authQuery, queryClient } from "@loft/client/connection/client";
import { openApp, wordsOf } from "./app.ts";

import { ServiceId } from "@loft/domain/Connection";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { ALL_ZONES } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { MODEL, threadOf } from "./conversations.ts";

const plugin = (
  id: string,
  name: string,
  state: PluginInfo["state"] = { _tag: "Running" },
  needs: ReadonlyArray<string> = [],
): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} plugin`,
  leaves: null,
  needs: needs.map((one) => PluginId.make(one)),
  state,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

const LOCAL_ENV: Environment = {
  id: EnvironmentId.make("local"),
  name: "local",
  target: { _tag: "Local" },
  zones: ALL_ZONES,
};

let infos: Array<PluginInfo> = [
  plugin("pi", "Pi"),
  plugin("claude", "Claude Agent"),
  plugin("coding", "Coding", { _tag: "Off" }),
  plugin("github", "GitHub", { _tag: "Off" }, ["coding"]),
  plugin("crafts", "Crafts"),
  plugin("telegram", "Telegram"),
];

const app = await openApp(["Other thread"], (server) => {
  server.answerFor("telegram", TelegramRpcs, { bots: () => [] });
  server.answerFor("coding", CodingRpcs, {
    hosts: () => [
      [
        {
          kind: ForgeKind.make("github"),
          name: "GitHub",
          logo: "",
          address: "https://github.com",
          pages: [],
          repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
          service: ServiceId.make("github"),
          can: ["code" as const, "repos" as const],
        },
      ],
    ],
    accounts: () => ({ accounts: [], sites: [] }),
    links: () => [],
  });
  server.answer("threads.list", () => []);
  server.answer("providers.models", () => []);
  server.answer("providers.list", () => []);
  server.answer("harnesses.list", () => []);
  server.answer("harnesses.kinds", () => []);
  server.answer("computers.waiting", () => []);
  server.answer("environments.visits", () => []);
  server.answer("environments.list", () => [LOCAL_ENV]);
  server.answer("plugins.watch", () => [infos]);
  server.answer("plugins.turn", ({ id, isOn }) => {
    infos = infos.map((one) => (one.id === id ? { ...one, state: isOn ? { _tag: "Running" } : { _tag: "Off" } } : one));
    server.tell("plugins.watch", [infos]);
    return undefined;
  });
});

/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);
const isOver = () => app.until("the tour to be gone", () => document.querySelector("[data-slot^=spotlight]") === null);
const reminder = () =>
  [...document.querySelectorAll<HTMLElement>("[data-app-sidebar] button")].find((one) =>
    wordsOf(one).startsWith("Resume setup tour"),
  );
const offersToResume = () => app.until("the way back in the sidebar", () => reminder() !== undefined);

it("turns on the plugins that one needs along with it", async () => {
  await app.until("the choice of plugins", () => app.asksSomething());
  queryClient.setQueryData(authQuery.queryKey, {
    state: "signedIn",
    passkeys: false,
    isOwnComputer: true,
    hasNoPassword: true,
  });
  flushSync(() => {
    document.querySelector<HTMLElement>('[role="switch"][aria-label="GitHub"]')?.click();
  });
  await app.until("both to be turned on", () => app.server.asked("plugins.turn").length >= 2);
  expect(app.server.asked("plugins.turn")).toEqual([
    { id: PluginId.make("coding"), isOn: true },
    { id: PluginId.make("github"), isOn: true },
  ]);
});

it("finds what each stop on one's own computer points at, and can be resumed where it was left", async () => {
  await app.press("Start guided tour");
  await comesTo("Add a model in Settings → Models");

  await app.press("Next");
  await comesTo("Work on this computer");

  await app.press("Next");
  await comesTo("Connect your coding accounts");
  expect(window.location.search).toContain("section=coding");

  await app.press("Skip tour");
  await isOver();
  await offersToResume();
  expect(reminder()?.closest("[inert]")).toBeNull();
  reminder()?.click();
  await comesTo("Connect your coding accounts");

  await app.press("Next");
  await comesTo("Connect your chats");
  await app.press("Back");
  await comesTo("Connect your coding accounts");
  await app.press("Next");
  await comesTo("Connect your chats");

  await app.press("Next");
  await comesTo("Start your first thread");
  app.key("Escape");
  await isOver();
  await offersToResume();
});

it("is left by who goes elsewhere", async () => {
  reminder()?.click();
  await comesTo("Start your first thread");
  document.querySelector<HTMLElement>('[data-app-sidebar] a[href="/environments"]')?.click();
  await isOver();
  await offersToResume();
  expect(window.location.pathname).toBe("/environments");
});

it("is left by who opens a thread that they have not started there", async () => {
  reminder()?.click();
  await comesTo("Start your first thread");
  app.know("Other thread", {});
  await app.open("Other thread");
  await isOver();
  await offersToResume();
  expect(wordsOf(reminder() ?? document.body)).toContain("First thread");
});

it("is over for good once the first message is sent, also for who skips it while its thread opens", async () => {
  app.server.answer("providers.models", () => [MODEL]);
  app.server.tell("changes.watch", [["models"]]);
  reminder()?.click();
  await comesTo("Start your first thread");
  app.know("first", {});
  app.server.withhold("threads.events");
  app.server.answer("threads.start", () => threadOf("first"));
  await app.write("Look over the web app");
  app.send();
  await app.until("its page", () => window.location.pathname.startsWith("/threads/"));
  document.querySelectorAll<HTMLElement>("[data-slot=spotlight] button")[0]?.click();
  await isOver();
  expect(reminder()).toBeUndefined();
});
