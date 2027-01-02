import { allHere, calls, openApp, user } from "./app.ts";
import { haveDrags, pickUp, roomInDock } from "./dragEvents.ts";
import { coding } from "./runningPlugin.ts";
import { letGo, moveTo, placeRows, say } from "./sidebarRows.ts";
import { preset, setPresets } from "./settingsServer.ts";

import { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { projectOf } from "@loft/domain/testing/threads";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { mentionsIn, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import { ProviderId, TemplateId } from "@loft/domain/Template";
import type { MachineSpec } from "@loft/domain/Template";
import { TerminalId } from "@loft/domain/Terminal";
import type { Terminal } from "@loft/domain/Terminal";
import { ThreadId } from "@loft/domain/Thread";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { NO_ZONE } from "@loft/domain/Zones";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { BrowserId, ServerId } from "@loft/plugin-aperture/Browser";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId, RepositoryName } from "@loft/plugin-coding/contract/Forge";
import type { ItemRef } from "@loft/plugin-coding/contract/Forge";
import { LinkId } from "@loft/plugin-coding/Link";
import type { Link } from "@loft/plugin-coding/Link";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// Rows of the card beside a thread, which here lies over that. Its blocks are one below the other, for who moves them.

const [WORK, HOME] = [ZoneId.make("work"), ZoneId.make("home")];
const ZONES: ReadonlyArray<Zone> = [
  { id: WORK, name: "Work", isUsual: true, settings: {} },
  { id: HOME, name: "Home", isUsual: false, settings: {} },
];
const aperture = PluginId.make("aperture");
const tides = ThreadId.make("tides");
const since = Date.now() - 60_000;

const builder = EnvironmentId.make("builder");
// A link to a file has the ID of its project, which can have no spaces.
const projectId = ProjectId.make("harbor");
const PROJECTS = [
  projectOf(projectId, { zoneId: WORK, environmentIds: [builder] }),
  projectOf("elsewhere", { zoneId: HOME }),
];
const spec: MachineSpec = {
  provider: ProviderId.make("microsandbox:1"),
  image: "debian",
  cpus: 2,
  memoryMb: 4096,
  setup: "",
  folders: ["~/work"],
  retention: {},
};
const machine: Machine = {
  environmentId: builder,
  spec,
  fromTemplate: spec,
  projectId: null,
  kept: true,
  state: "hot",
  wanted: "hot",
  keepsPrograms: true,
  isAway: false,
  problem: null,
  heldUntil: null,
  archive: null,
  next: null,
};
const terminal = (id: string, title: string, callId: string | null): Terminal => ({
  id: TerminalId.make(id),
  environmentId: builder,
  projectId,
  threadId: callId === null ? null : tides,
  callId: callId === null ? null : CallId.make(callId),
  title,
  state: "running",
  exitCode: null,
});
const checkout = (id: string, path: string) => ({
  id: RepositoryId.make(id),
  path,
  environmentId: builder,
  environment: "builder",
  isMain: true,
});
const item = (kind: ItemRef["kind"], number: number): ItemRef => ({
  accountId: AccountId.make("mira"),
  repository: RepositoryName.make("acme/tides"),
  kind,
  number,
});
const link = (number: number, title: string): Link => ({
  id: LinkId.make(`link ${number}`),
  threadId: tides,
  ref: item("pull", number),
  by: "agent",
  isWatched: true,
  problem: null,
  glance: {
    title,
    url: `https://forge.example/acme/tides/pull/${number}`,
    state: "open",
    head: "work",
    checked: null,
    reviewed: null,
    hasConflicts: false,
  },
});
const WAITS: ReadonlyArray<WaitsFor> = [
  { _tag: "Thread", name: "charts", since, threadId: ThreadId.make("charts") },
  { _tag: "OfPlugin", name: "acme/tides#38", since, plugin: coding.id, id: "link 38", kind: "listens" },
];

haveDrags();
roomInDock();

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("projects.list", () => PROJECTS);
    server.answer("projects.some", ({ projectIds }) => PROJECTS.filter(({ id }) => projectIds.includes(id)));
    server.answer("environments.status", () => ({ os: "linux", arch: "x64", home: "/home/mira" }));
    server.answer("zones.list", () => ZONES);
    server.answer("environments.list", () => [
      {
        id: builder,
        name: EnvironmentName.make("builder"),
        target: { _tag: "Made", templateId: TemplateId.make("t") },
        zones: NO_ZONE,
      },
    ]);
    server.answer("machines.list", () => [machine]);
    server.answer("threads.waits", () => [{ threadId: tides, waits: WAITS }]);
    server.answer("terminals.shells", () => [terminal("shell", "studio", null)]);
    server.answer("terminals.commands", () => [terminal("site", "pnpm dev", "dev")]);
    server.answer("usage.thread", () => ({
      context: 5000,
      window: 100_000,
      dearerAbove: null,
      compactsAt: null,
      canCompact: false,
      sumsUpFirstFrom: null,
      total: { ...NOTHING_SPENT, output: 100 },
      subagents: NOTHING_SPENT,
    }));
    server.answer("settings.change", () => ({}));
    server.answer("plugins.watch", () => [
      [coding, { ...coding, id: aperture, name: "Aperture", description: "Browsers." }],
    ]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[]],
      accounts: () => ({ accounts: [], sites: [] }),
      links: () => [link(38, "Winter prices")],
      spoken: () => [{ threadId: tides, at: since, ref: item("issue", 7) }],
      speakers: () => [],
      opened: () => undefined,
      checkouts: () => [checkout("one", "/work/loft"), checkout("two", "/work/loft.theme-sketches")],
    });
    server.answerFor("aperture", ApertureRpcs, {
      servers: () => [
        {
          id: ServerId.make("home"),
          name: "aperture/home",
          address: "https://aperture.example.com",
          credential: CredentialRef.make("loft/aperture"),
          account: "mira",
          place: null,
        },
      ],
      browsers: () => [
        {
          id: BrowserId.make("first"),
          serverId: ServerId.make("home"),
          projectId,
          sessionId: "first",
          label: "Browser 1",
          isMade: true,
          goes: true,
        },
      ],
      tabs: () => [],
      ports: () => [
        {
          environmentId: builder,
          name: "builder",
          isMain: true,
          ports: [{ port: 5173, program: "vite", isListening: true, isOwn: true, isOpen: false, addresses: [] }],
        },
      ],
    });
  });
  app.know("tides", { projectId });
  app.know("charts", {});
  app.know("helper", { parent: { threadId: tides, callId: CallId.make("task") }, state: "running" });
  app.fork("tides");
  app.know("roses", {
    projectId: ProjectId.make("elsewhere"),
    forkedFrom: { threadId: tides, position: 0 },
  });
  app.say("tides", "running", [user("Go"), calls("dev", "bash", { command: "pnpm dev", description: "Run the site" })]);
  await app.open("tides");
});

const card = () => allHere("[data-slot=glance][data-open]")[0];
/** All that lies over the thread: the card, and what one of its rows has opened. */
const rows = () => allHere("[data-slot=glance][data-open] button, [data-slot=popover-popup][data-open] button");
const find = (name: string) =>
  rows().find((row) => row.textContent === name || row.getAttribute("aria-label") === name);
const rowOf = async (name: string): Promise<HTMLElement> => {
  await app.until(`the row ${name}`, () => find(name) !== undefined);
  return find(name) ?? document.body;
};
const press = async (name: string) => {
  const row = await rowOf(name);
  flushSync(() => {
    row.click();
  });
};
const openCard = async () => {
  if (card() === undefined) {
    flushSync(() => {
      allHere("button[aria-label^=Glance]")[0]?.click();
    });
    await app.until("the card", () => card() !== undefined);
  }
};
const fields = () =>
  allHere("main .dv-render-overlay [data-takes-tabs] [contenteditable=true]").filter(
    (field) => field.closest<HTMLElement>(".dv-render-overlay")?.style.visibility !== "hidden",
  );
const field = () => fields()[0] ?? document.body;
/** Drags a row into the message, if it can be dragged. */
const drop = async (name: string, target = field()) => {
  const drag = pickUp(await rowOf(name));
  drag?.letGo(target);
  return drag !== undefined;
};
const sent = () => app.server.asked("threads.send").map(({ message }) => message.text);

it("shows the wake limit only when raised, not for a temporary mute", async () => {
  const until = Date.now() + 3_600_000;
  app.know("tides", { settings: { settings: { isQuiet: true, eventWakesPerHour: 90 }, until } });
  await openCard();
  await press("2 more things");
  await app.until("the temporary limit", () => card()?.textContent.includes("Higher wake-up limit") === true);
  app.know("tides", { settings: { settings: { isQuiet: true }, until } });
  await app.until(
    "a mute without a raised limit",
    () => card()?.textContent.includes("Higher wake-up limit") === false,
  );
  expect(find("acme/tides#38")).toBeDefined();
});

it("puts whatever a message can speak of into it, as it is spoken of from elsewhere", async () => {
  await openCard();
  await press("2 more running");
  const dragged: ReadonlyArray<readonly [string, Mention]> = [
    ["loft", { kind: "file", id: `${projectId}/repository:one/`, label: "loft" }],
    ["loft.theme-sketches", { kind: "file", id: `${projectId}/repository:two/`, label: "loft.theme-sketches" }],
    ["builder", { kind: "environment", id: "builder", label: "builder" }],
    ["Winter prices", { plugin: coding.id, kind: "pull", id: "mira/acme/tides/38", label: "#38 Winter prices" }],
    ["Browser 1", { plugin: aperture, kind: "browser", id: "first", label: "Browser 1" }],
    ["charts", { kind: "thread", id: "charts", label: "charts" }],
    ["acme/tides#38", { plugin: coding.id, kind: "pull", id: "mira/acme/tides/38", label: "#38 Winter prices" }],
    ["Fork of tides", { kind: "thread", id: "fork-of-tides", label: "Fork of tides" }],
    ["helper", { kind: "thread", id: "helper", label: "helper" }],
    ["Run the site", { kind: "terminal", id: "site", label: "terminal pnpm dev" }],
    ["studio", { kind: "terminal", id: "shell", label: "terminal studio" }],
  ];
  await app.until("the terminal of the command", () => find("Run the site")?.closest("[draggable=true]") !== null);
  for (const [name] of dragged) {
    expect([name, await drop(name)]).toEqual([name, true]);
  }
  await press("Also mentioned");
  await drop("Open#7acme/tides");
  await app.until("the last one", () => app.written().includes("#7"));
  expect(card()).toBeDefined();
  app.send();
  await app.until("the message", () => sent().length === 1);
  const spoken: ReadonlyArray<Mention> = [
    ...dragged.map(([, mention]) => mention),
    { plugin: coding.id, kind: "issue", id: "mira/acme/tides/7", label: "#7" },
  ];
  expect(
    mentionsIn(sent()[0] ?? "")
      .map(renderMention)
      .toSorted(),
  ).toEqual(spoken.map(renderMention).toSorted());
});

it("leaves what no message can speak of where it is", async () => {
  await openCard();
  for (const name of ["Context", "Cost", "Also mentioned", "5173vite"]) {
    expect([name, await drop(name)]).toEqual([name, false]);
  }
});

it("does not drag with a finger, which opens the menu of a row", async () => {
  await openCard();
  expect(pickUp(await rowOf("Browser 1"), "touch")).toBeUndefined();
});

const passes = () => card()?.classList.contains("pointer-events-none");

it("is out of the way of what is dragged from it, and stays for the next one", async () => {
  await openCard();
  const drag = pickUp(await rowOf("Browser 1"));
  await app.until("the card to give way", () => passes() === true);
  drag?.over(field());
  drag?.letGo(null);
  await app.until("the card to be back", () => passes() === false);
  expect(app.written()).toBe("");
});

it("does not put what is in another zone into a message", async () => {
  await openCard();
  expect(await drop("roses")).toBe(true);
  expect(await drop("Browser 1")).toBe(true);
  await app.until("the one from here", () => app.written().includes("Browser 1"));
  expect(app.written().trim()).toBe("Browser 1");
  expect(field().closest("[data-takes-tabs]")?.querySelector(".ring-ring")).toBeNull();
});

const menu = () => allHere("[role=menu][data-open]")[0];

it("opens the menu of an environment by a press, and not as the button goes down", async () => {
  await openCard();
  const row = await rowOf("builder");
  say("mousedown", 0, 0, row);
  say("mouseup", 0, 0, row);
  expect(menu()).toBeUndefined();
  await press("builder");
  await app.until("the menu", () => menu() !== undefined);
  app.key("Escape", { on: menu() ?? null });
  await app.until("no menu", () => menu() === undefined);
});

/** Has the next press open what it opens beside what is there, as with `Alt`. */
const pressBeside = () => {
  const chooser = document.body.appendChild(document.createElement("input"));
  chooser.setAttribute("role", "combobox");
  chooser.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true }));
  chooser.remove();
};

it("opens a row by a press, and reaches the messages of all tabs in sight", async () => {
  await openCard();
  const row = await rowOf("Fork of tides");
  pressBeside();
  flushSync(() => {
    row.click();
  });
  await app.until("two messages", () => fields().length === 2);
  await openCard();
  const missing = () => fields().filter(({ textContent }) => !textContent.includes("loft.theme-sketches"));
  expect(missing()).toHaveLength(2);
  await drop("loft.theme-sketches", fields()[0]);
  await app.until("it in the one", () => missing().length === 1);
  await openCard();
  await drop("loft.theme-sketches", fields()[1]);
  await app.until("it in the other", () => missing().length === 0);
});

const sections = () => [...(card()?.querySelectorAll<HTMLElement>("section") ?? [])];
const names = () => sections().map((section) => section.getAttribute("aria-label"));

// The last one: for a moment after it, dnd-kit keeps the page from hearing of a press.
it("orders the blocks by their handles, and puts none into a message by that", async () => {
  await openCard();
  const [TOP, HIGH] = [100, 40];
  placeRows((element) =>
    element.matches("section") && card()?.contains(element) === true
      ? new DOMRect(1200, TOP + sections().findIndex((one) => one === element) * HIGH, 270, HIGH)
      : undefined,
  );
  const [before, written] = [names(), app.written()];
  const [from, to] = [before.indexOf("Browsers"), before.indexOf("Context")];
  expect([from > to, to]).toEqual([true, 0]);
  const middle = (index: number) => TOP + (index + 0.5) * HIGH;
  say("mousedown", 1205, middle(from), await rowOf("Browsers: move or hide"));
  say("mousemove", 1205, middle(from) - 10);
  await app.until("it to fly", () => document.querySelector(".cursor-grabbing") !== null);
  moveTo(1205, middle(to));
  await app.until("the first to give way", () => (sections()[0]?.style.transform ?? "") !== "");
  letGo(1205, middle(to));
  await app.until("another order", () => names()[0] === "Browsers");
  expect(names()).toEqual(["Browsers", ...before.filter((name) => name !== "Browsers")]);
  await app.until("the server to be told", () => app.server.asked("settings.change").length === 1);
  expect(app.written()).toBe(written);
});

it("does not offer to move or hide a block locked by a preset", async () => {
  await openCard();
  setPresets(app.server, [preset({ glance: { order: [], hidden: ["context"] } })]);
  await app.until("the preset's order", () => !names().includes("Context"));
  expect(find("Browsers: move or hide")).toBeUndefined();
  expect(find("Browsers: menu")).toBeDefined();
});
