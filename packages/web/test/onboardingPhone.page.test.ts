import { PHONE, sizePage } from "./page.ts";
import { calls, openApp, user, wordsOf } from "./app.ts";

import { offerOf } from "@loft/client/commands/offers";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

import { threadOf } from "./conversations.ts";

const TELEGRAM: PluginInfo = {
  id: PluginId.make("telegram"),
  name: "Telegram",
  description: "Telegram plugin",
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  // As it is once a service has sent them back to Loft.
  window.sessionStorage.setItem("loft/tour", "chats");
  window.history.replaceState(null, "", "/connections?section=chats&signedIn=done");
  app = await openApp(["first"], (server) => {
    server.answerFor("telegram", TelegramRpcs, { bots: () => [] });
    server.answer("plugins.watch", () => [[TELEGRAM]]);
    server.answer("views.watch", ({ owner }) => [
      {
        isAll: true,
        at: 1,
        values: owner === null ? [{ tab: "", key: "onboarding/tour", value: JSON.stringify("chats") }] : [],
      },
    ]);
  });
});

/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming], [data-aside]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);
const aside = () => document.querySelector("[data-slot=spotlight][data-aside] h2")?.textContent;
const stepsAside = (stop: string) => app.until(`“${stop}” to step aside`, () => aside() === stop);

it("goes on where somebody was who has left Loft to sign in to a service", async () => {
  await comesTo("Connect your chats");
  expect(window.location.search).toContain("signedIn=done");
});

it("goes on from the first message to where its thread is, and waits while that is opened", async () => {
  await app.press("Next");
  await comesTo("Start your first thread");
  app.know("second", {});
  app.say("second", "running", [user("Look over the web app")]);
  app.server.answer("threads.start", () => threadOf("second"));
  await app.write("Look over the web app");
  app.send();
  await comesTo("Your threads and projects");
  expect(window.location.pathname).toBe("/threads");
  expect(document.querySelector("[data-slot=spotlight]")?.textContent).toContain("Your agent is at work");

  app.say("second", "running", [calls("call", "publish", {})]);
  app.ask("second", "call", {
    _tag: "Approval",
    action: { kind: "tool.call", target: "harbor/publish", detail: "Version 2" },
  });
  await stepsAside("Your threads and projects");
  document.querySelector<HTMLElement>('main a[href="/threads/second"]')?.click();
  await app.comesTo("second");
  await app.sees("Allow");
  expect(aside()).toBe("Your threads and projects");

  await app.press("Next");
  await comesTo("Start a thread");
  expect(window.location.pathname).toBe("/threads");
  await app.press("Skip tour");
  await app.comesTo("second");
  expect([...document.querySelectorAll("button")].map(wordsOf).join()).not.toMatch(/Resume setup|Take a look/u);
});

it("is over once the person goes elsewhere, also while something still waits for them", async () => {
  offerOf("tour.look", false)?.run();
  await comesTo("Your threads and projects");
  app.say("second", "failed", []);
  await app.open("first");
  await app.until("the tour to be gone", () => document.querySelector("[data-slot=spotlight]") === null);
  expect(window.location.pathname).toBe("/threads/first");
});
