import { allHere, oneHere, openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { ENV, refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { ALL_ZONES } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// Under the message field one menu has the environments and all else that agents can use.

const skill = (name: string): Instance => ({
  ref: refOf(SKILL, name),
  kindName: "Skill",
  about: `About ${name}`,
  zones: ALL_ZONES,
  problem: null,
  usual: null,
  place: { page: "skills", row: name },
  canBeMain: false,
  canRename: false,
  isTemporary: false,
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbour"], (server) => {
    server.answer("equipment.list", () => ["charts", "nimbus-logs", "tides"].map(skill));
  });
  app.know("harbour", { equipment: [{ ref: refOf(SKILL, "tides"), isHere: true, by: "person" }] });
  app.workOn("harbour", "nimbus", "studio");
  await app.open("harbour");
});

const CONTROL = 'main button[aria-label^="Equipment:"]';
const field = () => document.querySelector<HTMLInputElement>("[aria-label='Search equipment']");
const rows = () => allHere("[role=option]").map(({ textContent }) => textContent);
const highlighted = () => document.querySelector("[role=option][data-highlighted]")?.textContent ?? "";
const search = (words: string) => {
  const into = field();
  if (into !== null) {
    flushSync(() => {
      typeInto(into, words);
    });
  }
};

beforeEach(async () => {
  if (field() !== null) {
    app.key("Escape");
    await app.until("no menu", () => field() === null);
  }
});

it("says in one button where work is done, and how much else there is", async () => {
  await app.until("the skill", () => oneHere(CONTROL)?.textContent === "nimbus+11");
  expect(oneHere(CONTROL)?.getAttribute("aria-label")).toBe("Equipment: nimbus, studio, tides");
  expect(allHere('main button[aria-label^="Environments:"]')).toEqual([]);
});

it("names the default environment before others", async () => {
  app.server.answer("settings.get", () => ({ mains: { env: refOf(ENV, "studio") } }));
  app.server.tell("changes.watch", [["settings"]]);
  await expect.poll(() => oneHere(CONTROL)?.textContent).toBe("studio+11");
});

it("finds environments and the rest by one search", async () => {
  oneHere(CONTROL)?.click();
  await app.until("the menu", () => rows().length > 3);
  expect(highlighted()).toContain("nimbus");
  search("nimbus");
  await app.until("what is found", () => rows().length === 2);
  expect(rows()[1]).toContain("nimbus-logs");
  app.key("ArrowDown", { on: field() });
  expect(highlighted()).toContain("nimbus-logs");
});

it("begins with what can be added besides environments where the command for it opens it", async () => {
  await app.write("/add");
  app.send();
  await app.until("the menu", () => field() !== null);
  await app.until("the first of them", () => highlighted().includes("tides"));
  expect(rows()[0]).toContain("nimbus");
});
