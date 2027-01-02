import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { HIGH, letGo, moveTo, placeRows, say, TOP, WIDE } from "./sidebarRows.ts";

import { PluginTopic } from "@loft/domain/Change";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import type { PullsOfAccount } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { MyPull } from "@loft/plugin-coding/contract/Forge";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// What a person goes to, in the sidebar: which rows are there, where the person has put them, and what waits behind them.

const HOST = "https://forge.example";
const zoneOf = (name: string): Zone => ({ id: ZoneId.make(name), name, isUsual: name === "personal", settings: {} });
const [HOME, WORK] = [zoneOf("personal"), zoneOf("work")];
const accountOf = (login: string) => ({
  id: AccountId.make(login),
  kind: ForgeKind.make("fake"),
  address: HOST,
  credential: CredentialRef.make(`loft/${login}`),
  name: login,
  person: { login, name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
});
const [ann, bot] = [accountOf("ann"), accountOf("bot")];
const pull = (accountId: AccountId, number: number, why: MyPull["why"]): MyPull => ({
  ref: { accountId, repository: accountId === ann.id ? "acme/app" : "acme/web", kind: "pull", number },
  url: "",
  title: `Change ${number}`,
  author: null,
  updatedAt: number,
  state: "open",
  head: null,
  labels: [],
  merging: "unknown",
  why,
});
const said = (accountId: AccountId, ...pulls: ReadonlyArray<MyPull>): PullsOfAccount => ({
  accountId,
  items: pulls,
  isRead: true,
  isCurrent: true,
  isCut: false,
  isPartial: false,
  problem: null,
});
const annHas = said(ann.id, pull(ann.id, 1, "asked"), pull(ann.id, 2, "own"));
const botHas = said(bot.id, pull(bot.id, 3, "asked"));
let mine: ReadonlyArray<PullsOfAccount> = [annHas, botHas];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("zones.list", () => [HOME, WORK]);
    server.answer("credentials.list", () => ({
      stores: [],
      credentials: [
        { ref: ann.credential, kind: "secret", description: "", zones: onlyIn(HOME.id) },
        { ref: bot.credential, kind: "secret", description: "", zones: onlyIn(WORK.id) },
      ],
    }));
    server.answer("plugins.watch", () => [[coding, { ...coding, id: PluginId.make("usage"), name: "Usage" }]]);
    server.answerFor("usage", UsageRpcs, {
      limits: () => ({ heard: [], asked: [] }),
      askLimits: () => undefined,
      days: () => [],
    });
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [
        [
          {
            kind: ann.kind,
            name: "Fake",
            logo: "",
            address: HOST,
            pages: [],
            service: ServiceId.make("fake"),
            can: ["code" as const],
          },
        ],
      ],
      accounts: () => ({ accounts: [ann, bot], sites: [] }),
      links: () => [],
      mine: () => ({ accounts: mine }),
      lookAtMine: () => undefined,
      myIssues: () => ({ accounts: [] }),
      lookAtMyIssues: () => undefined,
    });
  });
  await app.open("tides");
  await app.until("the rows of plugins", () => rows().some((name) => name.startsWith("Pull requests")));
});

const all = () => [...document.querySelectorAll<HTMLElement>("nav[aria-label=Pages] a, nav[aria-label=Pages] button")];
/** The rows as somebody hears them. */
const rows = () =>
  all().map((one) => {
    const copy = one.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) {
      hidden.remove();
    }
    return copy.textContent;
  });
const rowOf = (name: string) => all()[rows().findIndex((one) => one.startsWith(name))];
const click = (name: string) => {
  flushSync(() => {
    rowOf(name)?.click();
  });
};
const shows = async (...names: ReadonlyArray<string>) => {
  await app.until(names.join(", "), () => rows().join(", ") === names.join(", "));
};
const choose = async (name: string, entry: string) => {
  flushSync(() => {
    rowOf(name)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
  await app.until("the menu", () => document.querySelector("[role=menu]") !== null);
  await app.press(entry);
  await app.until("no menu", () => document.querySelector("[role=menu]") === null);
};
/** What the menu of a row has, and what of that is chosen or cannot be. */
const entriesOf = async (name: string) => {
  flushSync(() => {
    rowOf(name)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
  await app.until("the menu", () => document.querySelector("[role=menu]") !== null);
  const entries = [...document.querySelectorAll("[role=menu] [role^=menuitem]")].map((one) =>
    [
      one.textContent,
      one.getAttribute("aria-checked") === "true" && "chosen",
      one.getAttribute("aria-disabled") === "true" && "off",
    ]
      .filter((part) => part !== false)
      .join(", "),
  );
  app.key("Escape");
  await app.until("no menu", () => document.querySelector("[role=menu]") === null);
  return entries;
};
/** Brings back one that is hidden, from the menu of another. */
const bringBack = async (name: string, from: string) => {
  flushSync(() => {
    rowOf(from)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
  await app.until("the menu", () => document.querySelector("[role=menu]") !== null);
  await app.press("Show a hidden page");
  await app.press(name);
  await app.until("no menu", () => document.querySelector("[role=menu]") === null);
};
const heard = () => document.querySelector("nav[aria-label=Pages] p[role=status]")?.textContent;
const PULLS = "Pull requests. 2 waiting for you";

it("shows a few and unfolds the others in place, with the page that one is on in any case", async () => {
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show more");
  click("Show more");
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show less", "Sandboxes", "Agents", "Usage");
  expect(rowOf("Show less")?.getAttribute("aria-expanded")).toBe("true");
  click("Usage");
  await app.until("the page", () => document.querySelector("main h1")?.textContent === "Usage");
  expect(window.location.pathname).toBe("/pages/usage");
  click("Show less");
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show more", "Usage");
  await app.open("tides");
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show more");
});

it("says behind “Show more” what waits there", async () => {
  await choose("Pull requests", "Behind “Show more”");
  await shows("Projects", "Issues", "Environments", "Connections", "Show more. 2 waiting for you");
  click("Show more");
  await shows("Projects", "Issues", "Environments", "Connections", "Show less", PULLS, "Sandboxes", "Agents", "Usage");
  // The row says it itself now.
  expect(rows().filter((name) => name.includes("waiting for you"))).toEqual([PULLS]);
  click("Show less");
  await shows("Projects", "Issues", "Environments", "Connections", "Show more. 2 waiting for you");
});

it("hides a row, which the list of commands still leads to and arranges again", async () => {
  await choose("Environments", "Hidden");
  await shows("Projects", "Issues", "Connections", "Show more. 2 waiting for you");
  app.key("P", { ctrlKey: true, shiftKey: true, code: "KeyP" });
  await app.fill("Search threads", "> Go to Env");
  await app.until("the command", () => document.querySelector("[role=option]")?.textContent === "Go to Environments");
  app.key("Enter");
  await app.until("the page", () => window.location.pathname === "/environments");
  await shows("Projects", "Issues", "Connections", "Show more. 2 waiting for you", "Environments");

  await bringBack("Keychain", "Show more");
  expect(heard()).toBe("Keychain: Always shown, 4 of 4");
  await bringBack("Environments", "Issues");
  await shows("Projects", "Issues", "Environments", "Connections", "Keychain", "Show more. 2 waiting for you");
  await choose("Show more", "Reset the pages");
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show more");
  expect(await entriesOf("Show more")).toEqual(["Show a hidden page"]);
});

it("has a menu that does all of it with the keyboard, and says where the row is then", async () => {
  await choose("Issues", "Move up");
  await shows("Projects", "Issues", PULLS, "Environments", "Connections", "Show more");
  expect(heard()).toBe("Issues: Always shown, 2 of 5");
  await choose("Issues", "Move up");
  await shows("Issues", "Projects", PULLS, "Environments", "Connections", "Show more");
  expect(await entriesOf("Issues")).toEqual([
    "Always shown, chosen",
    "Behind “Show more”",
    "Hidden",
    "Move up, off",
    "Move down",
    "Show a hidden page",
    "Reset the pages",
  ]);
  await choose("Issues", "Behind “Show more”");
  expect(heard()).toBe("Issues: Behind “Show more”, 1 of 4");
  await choose("Projects", "Reset the pages");
  await shows("Projects", PULLS, "Issues", "Environments", "Connections", "Show more");
});

it("counts only what is of the zone that is shown, and nothing that it does not know for sure", async () => {
  await app.open("tides");
  const goTo = async (zone: string) => {
    flushSync(() => {
      document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
    });
    await app.until("the zones", () => document.querySelector("[role=menuitemradio]") !== null);
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")]
      .find(({ textContent }) => textContent.startsWith(zone))
      ?.click();
  };
  await goTo("work");
  await shows("Projects", "Pull requests. 1 waiting for you", "Issues", "Environments", "Connections", "Show more");
  mine = [annHas, { ...botHas, isCurrent: false }];
  app.server.tell("changes.watch", [[PluginTopic.make("coding/mine")]]);
  await shows("Projects", "Pull requests", "Issues", "Environments", "Connections", "Show more");
  expect(rowOf("Pull requests")?.textContent).toBe("Pull requests");
  await goTo("personal");
  await shows("Projects", "Pull requests. 1 waiting for you", "Issues", "Environments", "Connections", "Show more");
});

const nav = () => document.querySelector("nav[aria-label=Pages]");
/** Each row as it is dragged. */
const seen = () => [...(nav()?.querySelectorAll<HTMLElement>(":scope > div > :not(:empty)") ?? [])];
let home: DOMRect | undefined;
const takePage = async (name: string) => {
  const y = TOP + (rows().findIndex((one) => one.startsWith(name)) + 0.5) * HIGH;
  home = new DOMRect(0, y - HIGH / 2, WIDE, HIGH);
  say("mousedown", 50, y, rowOf(name));
  say("mousemove", 60, y);
  await app.until("it to fly", flies);
};
/** The middle of the place that a row has now. */
const middleAt = (index: number) => TOP + (index + 0.5) * HIGH;
/** Its library stops every click after a drag until a timer of 50 ms has run. */
const drop = (y: number, x = 60) => {
  letGo(x, y);
  return new Promise((resolve) => {
    window.setTimeout(resolve, 50);
  });
};
const givesWay = (name: string) => (rowOf(name)?.closest("[style*=translate3d]") ?? null) !== null;

it("puts a page where it is dragged, and opens it by a press as before", async () => {
  await app.open("tides");
  placeRows((element) => {
    if (element.matches(".cursor-grabbing")) {
      return home;
    }
    // What scrolls, with the pages.
    if (element.matches(".overflow-y-auto") && element.contains(nav())) {
      return new DOMRect(0, TOP, WIDE, seen().length * HIGH);
    }
    const index = seen().findIndex((one) => one === element);
    return index === -1 ? undefined : new DOMRect(0, TOP + index * HIGH, WIDE, HIGH);
  });
  const at = window.location.pathname;
  await takePage("Projects");
  moveTo(60, middleAt(2));
  await app.until("the others to give way", () => givesWay("Issues"));
  expect(nav()?.textContent).not.toContain("/projects");
  await drop(middleAt(2));
  await shows("Pull requests. 1 waiting for you", "Issues", "Projects", "Environments", "Connections", "Show more");
  expect(window.location.pathname).toBe(at);
  // A hand that slips a little still presses.
  say("mousedown", 50, middleAt(1), rowOf("Issues"));
  say("mousemove", 53, middleAt(1) + 3);
  letGo(53, middleAt(1) + 3);
  click("Issues");
  await app.until("the page", () => window.location.pathname === "/tabs/coding/issues");
  await shows("Pull requests. 1 waiting for you", "Issues", "Projects", "Environments", "Connections", "Show more");
});

const touch = (type: string) => {
  const at = { clientX: 50, clientY: middleAt(0) };
  const event = new Event(type, { bubbles: true, cancelable: true });
  rowOf("Issues")?.dispatchEvent(Object.assign(event, { touches: type === "touchend" ? [] : [at] }));
};
const flies = () => document.querySelector(".cursor-grabbing") !== null;

it("leaves a page where it is under a finger, which opens its menu", async () => {
  touch("touchstart");
  expect(await Effect.runPromise(Effect.sync(flies).pipe(stays((isFlying) => !isFlying)))).toBe(false);
  touch("touchend");
});

it("puts a page behind “Show more”, which unfolds only for as long as it is dragged", async () => {
  await takePage("Environments");
  moveTo(60, middleAt(5));
  await app.until("“Show more” to give way", () => givesWay("Show more"));
  expect(rows()).not.toContain("Usage");
  await app.until("what is behind it", () => rows().includes("Usage"));
  expect(rows()).toContain("Show less");
  moveTo(60, middleAt(8));
  await app.until("it to give way", () => givesWay("Usage"));
  await drop(middleAt(8));
  await shows("Pull requests. 1 waiting for you", "Issues", "Projects", "Connections", "Show more");
  click("Show more");
  await shows(
    "Pull requests. 1 waiting for you",
    "Issues",
    "Projects",
    "Connections",
    "Show less",
    "Sandboxes",
    "Agents",
    "Usage",
    "Environments",
  );
});

it("brings a page out from behind “Show more”, which stays as the person has left it", async () => {
  await takePage("Environments");
  moveTo(60, middleAt(3));
  await app.until("“Show less” to give way", () => givesWay("Show less"));
  await drop(middleAt(3));
  expect(rowOf("Show less")?.getAttribute("aria-expanded")).toBe("true");
  await shows(
    "Pull requests. 1 waiting for you",
    "Issues",
    "Projects",
    "Environments",
    "Connections",
    "Show less",
    "Sandboxes",
    "Agents",
    "Usage",
  );
});

it("moves nothing when a page is let go of elsewhere, such as among the projects", async () => {
  const before = rows();
  const pinned = app.server.asked("projects.pin").length;
  for (const [x, y] of [
    [60, middleAt(before.length + 3)],
    [WIDE + 3 * HIGH, middleAt(3)],
  ] as const) {
    await takePage("Issues");
    moveTo(60, middleAt(3));
    await app.until("the others to give way", () => givesWay("Environments"));
    moveTo(x, y);
    await app.until("all in its place", () => !givesWay("Environments"));
    await drop(y, x);
    expect(await Effect.runPromise(Effect.sync(rows).pipe(stays((now) => now.join() === before.join())))).toEqual(
      before,
    );
  }
  expect(app.server.asked("projects.pin")).toHaveLength(pinned);
});
