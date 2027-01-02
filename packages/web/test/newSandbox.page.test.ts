import { openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

import { typeInto } from "./draw.ts";
import { Refused } from "./standInServer.ts";

// A sandbox is made by one press, wherever a new environment is offered.

const FOLDERS = ProviderId.make("folders");
const spec = {
  provider: FOLDERS,
  image: "node:26",
  cpus: 2,
  memoryMb: 2048,
  setup: "",
  folders: ["~/work"],
  retention: {},
} as const;
const template = (name: string): Template => ({
  id: TemplateId.make(name),
  name: TemplateName.make(name),
  zones: ALL_ZONES,
  ...spec,
});

let templates: ReadonlyArray<Template> = [];
let made: ReadonlyArray<{ readonly environment: Environment; readonly machine: Machine }> = [];
let refusal: string | undefined;
let isFull = false;
let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["harbor"], (loft) => {
    loft.answer("computers.waiting", () => []);
    loft.answer("machines.templates", () => templates);
    loft.answer("machines.providers", () => [
      {
        id: FOLDERS,
        name: "Folders",
        can: { suspend: false, keepsDisk: true },
        gives: [],
        copies: "always",
        made: 0,
        problem: null,
        since: null,
      },
    ]);
    loft.answer("environments.list", () => made.map(({ environment }) => environment));
    loft.answer("machines.list", () => made.map(({ machine }) => machine));
    loft.answer("machines.create", ({ templateId, projectId, anyway }) => {
      if (isFull && anyway !== true) {
        const reason = { _tag: "AtLimit", costs: "The others may become slower" } as const;
        throw new Refused(new Rejected({ reason, detail: "3 sandboxes are awake, and the limit is 3" }));
      }
      if (refusal !== undefined) {
        throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: refusal }));
      }
      const id = EnvironmentId.make(`${templateId}-${made.length + 1}`);
      const environment: Environment = {
        id,
        name: EnvironmentName.make(id),
        target: { _tag: "Made", templateId },
        zones: ALL_ZONES,
      };
      const machine: Machine = {
        environmentId: id,
        spec,
        fromTemplate: spec,
        projectId,
        kept: projectId === null,
        state: "requested",
        wanted: "hot",
        keepsPrograms: false,
        isAway: false,
        problem: null,
        archive: null,
        heldUntil: null,
        next: null,
      };
      made = [...made, { environment, machine }];
      return environment;
    });
  });
  await app.open("harbor");
});
beforeEach(() => {
  refusal = undefined;
  isFull = false;
});

const popup = () => document.querySelector("[data-slot=popover-popup]");
const rows = () => [...(popup()?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
const rowOf = (name: string) => rows().find(({ textContent }) => textContent.startsWith(name));
const openPicker = async () => {
  document.querySelector<HTMLElement>('main button[aria-label^="Equipment:"]')?.click();
  await app.until("the environments", () => rowOf("Over SSH…") !== undefined);
};
const closePicker = async () => {
  app.key("Escape");
  await app.until("no environments", () => popup() === null);
};
const press = (row: HTMLElement | undefined) => {
  flushSync(() => {
    row?.click();
  });
};
const makings = () => app.server.asked("machines.create");

it("makes a sandbox for the thread by a press on its template, whose row says how that goes", async () => {
  templates = [template("node"), template("python")];
  app.server.tell("changes.watch", [["machineTemplates"]]);
  await openPicker();
  await app.until("the templates", () => rowOf("node") !== undefined);
  expect(rows().map(({ textContent }) => textContent)).toEqual([
    "nodeSandbox",
    "pythonSandbox",
    "Over SSH…",
    "With Loft Link…",
  ]);
  press(rowOf("node"));
  await app.until("the row to say so", () => rowOf("node")?.textContent === "nodeCreating node-1");
  expect(makings()).toHaveLength(1);
  expect(makings()[0]).toMatchObject({ templateId: "node", threadId: "harbor" });
  // Nothing came between the rows, and a second press makes no second one.
  expect(rows()).toHaveLength(4);
  press(rowOf("node"));
  expect(makings()).toHaveLength(1);
  await closePicker();
});

it("says in the row why none could be made, and lets one try again", async () => {
  refusal = "Only 3 sandboxes at once";
  await openPicker();
  press(rowOf("python"));
  await app.until("why", () => rowOf("python")?.textContent.includes("Only 3 sandboxes at once") === true);
  refusal = undefined;
  press(rowOf("python"));
  await app.until("the sandbox", () => rowOf("python")?.textContent.startsWith("pythonCreating python-") === true);
  expect(makings()).toHaveLength(3);
  await closePicker();
});

it("makes one past the limit only after a second press, which says what that costs", async () => {
  templates = [template("deno")];
  app.server.tell("changes.watch", [["machineTemplates"]]);
  isFull = true;
  await openPicker();
  await app.until("the template", () => rowOf("deno") !== undefined);
  press(rowOf("deno"));
  await app.until("the way past it", () => rowOf("Create anyway") !== undefined);
  expect(rowOf("deno")?.textContent).toContain("the limit is 3. The others may become slower.");
  press(rowOf("Create anyway"));
  await app.until("the sandbox", () => rowOf("deno")?.textContent.startsWith("denoCreating deno-") === true);
  expect(makings().at(-1)).toMatchObject({ templateId: "deno", threadId: "harbor", anyway: true });
  await closePicker();
  made = made.slice(0, -1);
  app.server.tell("changes.watch", [["environments", "machines"]]);
});

it("searches many templates with the environments", async () => {
  templates = Array.from({ length: 12 }, (_, index) => template(`rack-${index + 1}`));
  app.server.tell("changes.watch", [["machineTemplates"]]);
  await openPicker();
  await app.until("the field", () => popup()?.querySelector("input") !== null);
  const field = popup()?.querySelector("input");
  if (field !== null && field !== undefined) {
    flushSync(() => {
      typeInto(field, "rack-12");
    });
  }
  await app.until("the one that is meant", () => rowOf("rack-1")?.textContent === "rack-12Sandbox");
  expect(rows().map(({ textContent }) => textContent)).toEqual(["rack-12Sandbox"]);
  await closePicker();
});

it("has sandboxes apart from what somebody added, in the picker", async () => {
  await openPicker();
  await app.until("the sandboxes", () => rowOf("node-1") !== undefined);
  const groups = [...(popup()?.querySelectorAll("[role=listbox] [role=group]") ?? [])];
  expect(groups.map(({ firstElementChild }) => firstElementChild?.textContent)).toEqual([
    "Sandboxes",
    "New environment",
  ]);
  await closePicker();
});

const entries = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
const entriesOf = async (section: string) => {
  await app.press(`Add to ${section}`);
  await app.until("the menu", () => entries().length > 0);
  return entries().map(({ textContent }) => textContent);
};
const closeMenu = async () => {
  app.key("Escape");
  await app.until("no menu", () => entries().length === 0);
};
const lists = (text: string) => document.querySelector("main")?.textContent.includes(text) === true;

it("makes more on the page that has them all, and none beside servers and computers", async () => {
  templates = [template("node")];
  app.server.tell("changes.watch", [["machineTemplates"]]);
  window.history.pushState(null, "", "/environments");
  await app.sees("2 sandboxes");
  expect(await entriesOf("Environments")).toEqual(["Over SSH…", "With Loft Link…"]);
  await closeMenu();
  window.history.pushState(null, "", "/sandboxes");
  await app.until("the sandbox of the thread", () => lists("harbor"));
  expect(await entriesOf("Sandboxes")).toEqual(["node"]);
  const before = made.length;
  press(entries()[0]);
  await app.until("another one", () => made.length > before);
  expect(makings().at(-1)).toMatchObject({ templateId: "node", projectId: null });
  await app.until("its row", () => lists("Kept for good"));
});

it("offers them with all other new ones while there are none", async () => {
  made = [];
  window.history.pushState(null, "", "/environments");
  app.server.tell("changes.watch", [["environments", "machines"]]);
  await app.until("no sandboxes", () => lists("No environments yet."));
  expect(await entriesOf("Environments")).toEqual(["node", "Over SSH…", "With Loft Link…"]);
  await closeMenu();
});
