import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { PluginTopic } from "@loft/domain/Change";
import { ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import type { PullsOfAccount } from "@loft/plugin-coding/CodingRpcs";
import { LinkId } from "@loft/plugin-coding/Link";
import { AccountId, ForgeKind } from "@loft/plugin-coding/contract/Forge";
import type { MyPull } from "@loft/plugin-coding/contract/Forge";
import type { HostFound, HostSearch } from "@loft/plugin-coding/contract/finding";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The page with all open pull requests, on a wide window: what is on it, and what makes it fewer.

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
const pull = (accountId: AccountId, repository: string, number: number, why: MyPull["why"]): MyPull => ({
  ref: { accountId, repository, kind: "pull", number },
  url: "",
  title: `Change ${number}`,
  author: null,
  updatedAt: number,
  state: why === "own" ? "draft" : "open",
  head: null,
  labels: [],
  merging: "unknown",
  why,
});
const said = (accountId: AccountId, pulls: ReadonlyArray<MyPull>, more: Partial<PullsOfAccount> = {}) => ({
  accountId,
  items: pulls,
  isRead: true,
  isCurrent: true,
  isCut: false,
  isPartial: false,
  problem: null,
  ...more,
});
const annHas = said(ann.id, [
  pull(ann.id, "acme/app", 1, "other"),
  pull(ann.id, "acme/app", 2, "asked"),
  pull(ann.id, "sea/web", 3, "own"),
]);
const botHas = said(bot.id, [pull(bot.id, "acme/app", 4, "own")]);
let mine: ReadonlyArray<PullsOfAccount> = [annHas, botHas];

/** What was looked for on the host, and what each account finds there: one of the list, and one that is over. */
const lookedFor: Array<{ readonly accountId: AccountId } & HostSearch> = [];
const onHost = ({ accountId, by }: { readonly accountId: AccountId } & HostSearch): HostFound => ({
  total: 2,
  isPartial: false,
  unused: by.checks === undefined ? [] : ["checks"],
  items: [
    { number: 3, state: "open" as const },
    { number: 90, state: "merged" as const },
  ].map(({ number, state }) => ({
    ref: { accountId, repository: "sea/web", kind: "pull", number },
    url: "",
    title: `Change ${number}`,
    author: null,
    labels: [],
    updatedAt: 0,
    state,
  })),
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts"], (server) => {
    server.answer("zones.list", () => [HOME, WORK]);
    server.answer("credentials.list", () => ({
      stores: [],
      credentials: [
        { ref: ann.credential, kind: "secret", description: "", zones: onlyIn(HOME.id) },
        { ref: bot.credential, kind: "secret", description: "", zones: onlyIn(WORK.id) },
      ],
    }));
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [
        [
          {
            kind: ann.kind,
            name: "Fake",
            logo: "",
            address: HOST,
            pull: { name: "pull request", short: "PR", sign: "#" },
            pages: [],
            service: ServiceId.make("fake"),
            can: ["code" as const, "searches" as const],
          },
        ],
      ],
      accounts: () => ({ accounts: [ann, bot], sites: [] }),
      links: () => [
        {
          id: LinkId.make("link"),
          threadId: ThreadId.make("charts"),
          ref: { accountId: ann.id, repository: "Sea/Web", kind: "pull" as const, number: 3 },
          by: "agent" as const,
          isWatched: false,
          glance: null,
          problem: null,
        },
      ],
      opened: () => undefined,
      spoken: () => [],
      checkouts: () => [],
      mine: () => ({ accounts: mine }),
      lookAtMine: () => undefined,
      find: (wanted) => {
        lookedFor.push(wanted);
        return onHost(wanted);
      },
    });
  });
  app.enter("charts", HOME.id);
  window.history.pushState(null, "", "/tabs/coding/mine");
  await app.until("the list", () => listed().length > 0);
});

/** The numbers of what is in a section, with the thread that works on one. */
const rowsIn = (section: Element) =>
  [...section.querySelectorAll("[data-anchor]")].map((row) =>
    [row.getAttribute("data-anchor"), row.querySelector("[aria-label^=Thread]")?.getAttribute("aria-label")]
      .filter((part) => part !== undefined)
      .join(", "),
  );
/** By the headings. */
const listed = () =>
  [...document.querySelectorAll("main section")].map((section) =>
    [section.getAttribute("aria-label") ?? ""].concat(rowsIn(section)),
  );
const field = (name: string) => document.querySelector<HTMLElement>(`main [role=combobox][aria-label^="${name}"]`);
const choose = async (name: string, option: string) => {
  flushSync(() => {
    field(name)?.click();
  });
  const wanted = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === option);
  await app.until(option, () => wanted() !== undefined);
  flushSync(() => {
    wanted()?.click();
  });
  // One of several stays open.
  if (field(name)?.getAttribute("aria-expanded") === "true") {
    flushSync(() => {
      field(name)?.click();
    });
  }
  await app.until("the list closed", () => field(name)?.getAttribute("aria-expanded") !== "true");
};
const shows = async (...sections: ReadonlyArray<ReadonlyArray<string>>) => {
  await app.until(JSON.stringify(sections), () => JSON.stringify(listed()) === JSON.stringify(sections));
};
const showZone = async (zone: string) => {
  flushSync(() => {
    document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']")?.click();
  });
  const entry = () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((one) => one.textContent.startsWith(zone));
  await app.until("the zones", () => entry() !== undefined);
  entry()?.click();
};

const ALL = [
  ["Needs you", "acme/app 2"],
  ["In progress", "acme/app 4", "sea/web 3, Thread: charts"],
  ["Others", "acme/app 1"],
];

const heading = () => document.querySelector<HTMLButtonElement>('main section[aria-label="In progress"] h2 button');

it("counts the matching rows even while a group is folded", async () => {
  expect(heading()?.textContent).toContain("2");
  flushSync(() => heading()?.click());
  await shows(["Needs you", "acme/app 2"], ["In progress"], ["Others", "acme/app 1"]);
  expect(heading()?.getAttribute("aria-expanded")).toBe("false");
  await choose("Repository", "sea/web");
  await shows(["In progress"]);
  expect(heading()?.textContent).toContain("1");
  flushSync(() => heading()?.click());
  await shows(["In progress", "sea/web 3, Thread: charts"]);
  await choose("Repository", "All repositories");
  await shows(...ALL);
});

it("has them by what waits for the person, and fewer for some accounts or repositories", async () => {
  await shows(...ALL);
  await choose("Repository", "sea/web");
  await shows(["In progress", "sea/web 3, Thread: charts"]);
  await choose("Repository", "acme/app");
  await shows(...ALL);
  await choose("Repository", "acme/app");
  await choose("Filter", "bot on forge.example");
  await shows();
  expect(document.querySelector("main")?.textContent).toContain("No results");
  await choose("Repository", "All repositories");
  await shows(["In progress", "acme/app 4"]);
  await app.press("Remove filter Account: bot on forge.example");
  await shows(...ALL);
});

const words = () => document.querySelector<HTMLInputElement>('main input[aria-label="Search pull requests"]');
const write = (text: string) => {
  const input = words();
  if (input === null) {
    throw new Error("There is no search");
  }
  flushSync(() => {
    typeInto(input, text);
  });
  return input;
};
const press = (key: string) => {
  flushSync(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

it("finds by words at once and orders each group, without asking a host", async () => {
  write("sea chang");
  await shows(["In progress", "sea/web 3, Thread: charts"]);
  write("app#1");
  await shows(["Others", "acme/app 1"]);
  await app.press("Clear search");
  await choose("Order", "Least recently updated");
  await shows(
    ["Needs you", "acme/app 2"],
    ["In progress", "sea/web 3, Thread: charts", "acme/app 4"],
    ["Others", "acme/app 1"],
  );
  await choose("Order", "Recently updated");
  await shows(...ALL);
  expect(lookedFor).toEqual([]);
});

it("says what the list can't tell, rather than that there is none", async () => {
  await choose("Filter", "Failed");
  await app.until("no row", () => listed().length === 0);
  expect(document.querySelector("main")?.textContent).toContain("4 more aren’t shown");
  await app.press("Remove filter Checks: Failed");
  await shows(...ALL);
});

it("goes on to the host with Enter alone, and has there only what the list does not have", async () => {
  await choose("Filter", "Failed");
  await choose("Filter", "ann on forge.example");
  const input = write("change");
  input.focus();
  expect(lookedFor).toEqual([]);
  press("Enter");
  await shows(["Found on hosts", "sea/web 3, Thread: charts", "sea/web 90"]);
  expect(lookedFor).toEqual([
    { accountId: ann.id, kind: "pull", text: "change", repositories: [], by: { checks: ["failing"] } },
  ]);
  expect(document.querySelector("main")?.textContent).toContain("Fake can’t search by checks");
  // Who writes on and takes it back has asked for nothing, and who presses again wants to know how it is by now.
  write("changes");
  await app.until("nothing of the host", () => !listed().some(([name]) => name === "Found on hosts"));
  write("change");
  await shows(["Found on hosts", "sea/web 3, Thread: charts", "sea/web 90"]);
  expect(lookedFor).toHaveLength(1);
  press("Enter");
  await app.until("another search", () => lookedFor.length === 2);
  // Another filter is another search, and nobody has asked for that yet.
  await app.press("Remove filter Checks: Failed");
  await shows(["Needs you", "acme/app 2"], ["In progress", "sea/web 3, Thread: charts"], ["Others", "acme/app 1"]);
  expect(lookedFor).toHaveLength(2);
  press("Enter");
  await shows(
    ["Needs you", "acme/app 2"],
    ["In progress", "sea/web 3, Thread: charts"],
    ["Others", "acme/app 1"],
    ["Found on hosts", "sea/web 90"],
  );
  await app.press("Closed");
  await app.until("the closed ones", () => lookedFor.length === 4);
  expect(lookedFor.at(-1)).toMatchObject({ state: "closed", by: {} });
  await app.press("Clear search");
  await app.press("Remove filter Account: ann on forge.example");
  await shows(...ALL);
});

const rowWithFocus = () => document.activeElement?.closest("[data-anchor]")?.getAttribute("data-anchor");

it("is gone through with the keys: into the field, down the rows, and back", async () => {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  app.key("/");
  await app.until("the focus in the field", () => document.activeElement === words());
  press("ArrowDown");
  expect(rowWithFocus()).toBe("acme/app 2");
  press("ArrowDown");
  expect(rowWithFocus()).toBe("acme/app 4");
  press("ArrowUp");
  press("ArrowUp");
  expect(document.activeElement).toBe(words());
  press("ArrowDown");
  app.key("f", { ctrlKey: true });
  expect(document.activeElement).toBe(words());
});

it("has only those of the zone that is shown, and stays at the page as another one is", async () => {
  await showZone("work");
  await shows(["In progress", "acme/app 4"]);
  expect(field("Account")).toBeNull();
  await showZone("personal");
  await shows(["Needs you", "acme/app 2"], ["In progress", "sea/web 3, Thread: charts"], ["Others", "acme/app 1"]);
  expect(window.location.pathname).toBe("/tabs/coding/mine");
});

it("says what is missing, beside what was read last", async () => {
  mine = [{ ...annHas, isCut: true, isPartial: true, isCurrent: false, problem: "The host is down" }, botHas];
  app.server.tell("changes.watch", [[PluginTopic.make("coding/mine")]]);
  await app.until(
    "the problem",
    () => document.querySelector("main")?.textContent.includes("The host is down") === true,
  );
  expect(document.querySelector("main")?.textContent).toContain("ann on forge.example: only the 50 that changed last");
  expect(document.querySelector("main")?.textContent).toContain("ann on forge.example: some may be missing");
  expect(listed()).toHaveLength(3);
});

it("leads to the thread that works on one", async () => {
  await app.press("Thread: charts");
  await app.comesTo("charts");
  expect(window.location.pathname).toBe("/threads/charts");
});
