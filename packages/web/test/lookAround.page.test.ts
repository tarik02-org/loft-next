import { answerAccesses } from "./accesses.ts";
import { calls, openApp, user } from "./app.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "harbor", "asking", "kept"], (server) => {
    answerAccesses(server);
    // The search has what is in the settings.
    server.answer("secrets.list", () => ({ secrets: [] }));
    server.answer("storages.list", () => []);
    server.answer("notifications.devices", () => []);
    server.answer("notifications.channels", () => []);
  });
  await app.open("tides");
});

/** That of the stop that is pointed at: its words are there before. */
const title = () => document.querySelector("[data-slot=spotlight]:not([data-coming]) h2")?.textContent;
const comesTo = (stop: string) => app.until(`the stop “${stop}”`, () => title() === stop);
const isOver = () => app.until("the tour to be gone", () => document.querySelector("[data-slot=spotlight]") === null);
const press = (selector: string) => {
  flushSync(() => {
    document.querySelector<HTMLElement>(selector)?.click();
  });
};
const entry = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=menu][data-open] [role^=menuitem]")].find((one) =>
    one.textContent.startsWith(name),
  );
const choose = async (name: string) => {
  await app.until(`${name} in the menu`, () => entry(name) !== undefined);
  flushSync(() => {
    entry(name)?.click();
  });
};
const beginFromMenu = async () => {
  app.key("F10");
  await choose("Help");
  await choose("Show me around");
  await comesTo("Your threads and projects");
};

it("goes on once the person has done what it asks for, and leaves nothing behind", async () => {
  await beginFromMenu();
  await app.press("Next");

  await comesTo("Open something in a tab");
  app.key("E", { ctrlKey: true, shiftKey: true });

  await comesTo("Close it again");
  press("main [aria-label='Close Files']");

  await comesTo("Decide how far an agent goes");
  await app.press("Next");

  await comesTo("Find anything");
  app.key("k", { ctrlKey: true });
  await app.until("the search", () => document.querySelector("[data-slot=dialog-popup][data-open]") !== null);
  app.key("Escape");

  await comesTo("Settings, for all or for one project");
  await app.press("Done");
  await isOver();
  expect(app.tabs()).toEqual(["tides"]);
});

it("does by itself what the person passes over, and brings them back to where they were", async () => {
  await app.pressNew();
  const { href } = window.location;
  press("[aria-label='Hide the sidebar']");

  await beginFromMenu();
  await app.until("the sidebar", () => document.querySelector("[aria-label='Hide the sidebar']") !== null);
  expect(window.location.pathname).toContain("/threads/");
  await app.press("Next");
  await comesTo("Open something in a tab");
  await app.press("Next");
  await comesTo("Close it again");
  expect(app.tabs()).toContain("Files");

  app.key("Escape");
  await isOver();
  await app.until("the page from before", () => window.location.href === href);
  expect(document.querySelector("[aria-label='Show the sidebar']")).not.toBeNull();
  await app.open("harbor");
  expect(app.tabs()).toEqual(["harbor"]);
});

it("answers no card by a key that is pressed in its words", async () => {
  app.server.answer("requests.answer", app.settle);
  app.say("asking", "running", [user("Publish it"), calls("call", "publish", {})]);
  app.ask("asking", "call", {
    _tag: "Approval",
    action: { kind: "tool.call", target: "harbor/publish", detail: "Version 2" },
  });
  await app.open("asking");
  await app.button("Allow");

  await beginFromMenu();
  const words = document.querySelector("[data-slot=spotlight]");
  app.key("1", { on: words });
  app.key("Enter", { on: words });
  app.key("Escape");
  await isOver();
  expect(app.server.asked("requests.answer")).toEqual([]);
});

it("leaves the files where they are if the person has them open", async () => {
  await app.open("kept");
  app.key("E", { ctrlKey: true, shiftKey: true });
  await app.until("the files", () => app.tabs().includes("Files"));
  await app.open("kept");

  await beginFromMenu();
  await app.press("Next");
  await comesTo("What is open in tabs");
  await app.press("Next");
  await comesTo("Decide how far an agent goes");
  app.key("Escape");
  await isOver();
  expect(app.tabs()).toContain("Files");
});

it("is over once the person goes to another project, and lets them stay there", async () => {
  await app.open("tides");
  await beginFromMenu();
  await app.open("harbor");
  await isOver();
  expect(window.location.pathname).toBe("/threads/harbor");
  expect(app.tabs()).toEqual(["harbor"]);
});
