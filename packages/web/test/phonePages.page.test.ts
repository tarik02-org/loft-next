import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { ProblemRpcs } from "@loft/plugin-problems/ProblemRpcs";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The pages of a phone beside the threads: those of plugins in the bar, and that of a project.

const named = (id: string, name: string) => ({ ...coding, id: PluginId.make(id), name });

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding, named("usage", "Usage"), named("problems", "Problems")]]);
    server.answerFor("problems", ProblemRpcs, { list: () => [] });
    server.answerFor("usage", UsageRpcs, {
      limits: () => ({ heard: [], asked: [] }),
      askLimits: () => undefined,
      days: () => [],
    });
  });
});

const at = () => window.location.pathname;
const heading = () => document.querySelector("h1")?.textContent;
/** The headings of what a page is made of. */
const parts = () => [...document.querySelectorAll("[role=dialog] section h2")].map(({ textContent }) => textContent);

it("has the page of a plugin beside the threads, and goes from one to the other and back", async () => {
  await app.touch("Pull requests");
  await app.until("the page", () => heading() === "Pull requests");
  expect(at()).toBe("/tabs/coding/mine");
  const steps = window.history.length;
  await app.touch("Threads");
  await app.until("the threads", () => heading() === "Threads");
  expect(at()).toBe("/threads");
  // It went back, and made no page more.
  expect(window.history.length).toBe(steps);
  await app.touch("Pull requests");
  await app.until("the page again", () => heading() === "Pull requests");
  await app.touch("Settings");
  await app.until("the settings", () => document.querySelector("[role=dialog]") !== null);
  await app.touch("Pull requests");
  await app.until("the page alone", () => document.querySelector("[role=dialog]") === null);
  expect([at(), heading()]).toEqual(["/tabs/coding/mine", "Pull requests"]);
});

/** That of the settings. */
const list = () => document.querySelector("[role=dialog] nav[aria-label=Settings]");
it("has above the settings what has no room in the bar, and leads back there", async () => {
  await app.touch("Settings");
  await app.until("the list", () => list() !== null);
  const links = [...(list()?.querySelectorAll("a") ?? [])].map(({ textContent }) => textContent);
  expect(links.slice(0, 8)).toEqual([
    "Projects",
    "Environments",
    "Connections",
    "Sandboxes",
    "Agents",
    "Usage",
    "Problems",
    "General",
  ]);
  await app.touch("Usage");
  await app.until("the page", () => heading() === "Usage" && document.querySelector("[role=dialog]") === null);
  expect(at()).toBe("/pages/usage");
  await app.touch("Back");
  await app.until("the list again", () => list() !== null);
});

const hold = async (within: string, name: string) => {
  const held = () =>
    [...document.querySelectorAll(`${within} a, ${within} button`)].find((one) => nameOf(one) === name);
  await app.until(name, () => held() !== undefined && document.querySelectorAll("[role=dialog]").length === 1);
  flushSync(() => {
    held()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
};
const nameOf = (one: Element) => one.getAttribute("aria-label") ?? one.textContent;
const IN_LIST = "[role=dialog] nav[aria-label=Settings]";
const inBar = () => [...document.querySelectorAll(`${IN_LIST} nav button`)].map(nameOf);
const above = () => [...(list()?.querySelectorAll("a") ?? [])].map(nameOf).slice(0, 6);

const sheet = () => [...document.querySelectorAll("[role=dialog]")].at(-1)?.textContent ?? "";
/** In the sheet that lies over the settings. */
const choose = async (entry: string) => {
  const found = () =>
    [...([...document.querySelectorAll("[role=dialog]")].at(-1)?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent === entry,
    );
  await app.until(entry, () => found()?.checkVisibility() === true);
  flushSync(() => {
    found()?.click();
  });
};

it("has the menu of a page that is held arrange them, also those that are hidden", async () => {
  window.history.pushState(null, "", "/threads");
  await app.until("the threads", () => list() === null && heading() === "Threads");
  await app.touch("Settings");
  await app.until("the list", () => list() !== null);
  await hold(IN_LIST, "Environments");
  await choose("Move up");
  await app.until("another order", () => above()[0] === "Environments");
  await hold(IN_LIST, "Usage");
  await choose("Hidden");
  await app.until("no usage", () => !above().includes("Usage"));
  expect(above()).toEqual(["Environments", "Projects", "Connections", "Sandboxes", "Agents", "Problems"]);
  await hold(`${IN_LIST} nav`, "Pull requests");
  await choose("Move down");
  await app.until("another first one", () => inBar()[1] === "Issues");
  expect(inBar()).toEqual(["Threads", "Issues", "Pull requests", "Settings"]);
  for (const name of ["Issues", "Pull requests"]) {
    await hold(`${IN_LIST} nav`, name);
    await choose("Hidden");
    await app.until(`no ${name}`, () => !inBar().includes(name));
  }
  // None of them is left there to be held.
  await hold(`${IN_LIST} nav`, "Settings");
  await choose("Show a hidden page");
  await app.until("the hidden ones", () => sheet().includes("Usage"));
  // The settings of a phone have it in any case.
  expect(sheet()).not.toContain("Keychain");
  await choose("Issues");
  await app.until("one again", () => inBar()[1] === "Issues");
  await hold(`${IN_LIST} nav`, "Settings");
  await choose("Reset the pages");
  await app.until("all again", () => inBar().length === 4 && above().includes("Usage"));
  expect(inBar()).toEqual(["Threads", "Pull requests", "Issues", "Settings"]);
  expect(above()).toEqual(["Projects", "Environments", "Connections", "Sandboxes", "Agents", "Usage"]);
  // Nothing is there to be brought back.
  await hold(`${IN_LIST} nav`, "Settings");
  expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
  window.history.back();
});

it("goes from a project’s Work link to its sections and shows its menu in a sheet", async () => {
  app.fork("tides");
  window.history.pushState(
    null,
    "",
    "/projects/project%20of%20tides?projectSettings=project%20of%20tides&projectPage=events",
  );
  await app.until(
    "the project",
    () => document.querySelector("[role=dialog]")?.getAttribute("aria-label") === "Project settings: tides",
  );
  // Nothing is inside of it, and its menu has what would put something there.
  await app.until("its parts", () => parts()[0] === "Threads");
  expect(parts()).not.toContain("Inside");
  await app.touch("Back");
  await app.until(
    "the project's sections",
    () =>
      list()?.classList.contains("max-md:hidden") === false && list()?.textContent.includes("Where it works") === true,
  );
  await app.touch("General");
  await app.until("the project's settings", () => parts().includes("Inside"));
  await app.touch("More for tides");
  await app.until(
    "the menu",
    () => [...document.querySelectorAll("[role=dialog]")].at(-1)?.textContent.includes("Rename") === true,
  );
  expect([...document.querySelectorAll("[role=dialog]")].at(-1)?.textContent).toContain("New project in it");
});
