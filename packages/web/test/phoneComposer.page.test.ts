import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { EnvironmentId } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { RepositoryId } from "@loft/domain/Repository";
import { ProviderId } from "@loft/domain/Template";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// The message field of a phone: one line until somebody writes, and what the thread works with behind its "+".

const machine: Machine = {
  environmentId: EnvironmentId.make("nimbus"),
  spec: {
    provider: ProviderId.make("folders"),
    image: "debian",
    cpus: 2,
    memoryMb: 2048,
    setup: "",
    folders: ["~/work"],
    retention: {},
  },
  fromTemplate: {
    provider: ProviderId.make("folders"),
    image: "debian",
    cpus: 2,
    memoryMb: 2048,
    setup: "",
    folders: ["~/work"],
    retention: {},
  },
  projectId: null,
  kept: true,
  state: "cold",
  wanted: "cold",
  keepsPrograms: false,
  isAway: false,
  problem: null,
  archive: null,
  heldUntil: null,
  next: null,
};

let app: Awaited<ReturnType<typeof openApp>>;
let isWaking = false;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides"], (server) => {
    server.answer("machines.list", () => [isWaking ? { ...machine, wanted: "hot" } : machine]);
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      checkouts: () => [
        {
          id: RepositoryId.make("chart"),
          path: "/work/chart",
          environmentId: EnvironmentId.make("nimbus"),
          environment: "nimbus",
          isMain: true,
        },
      ],
      changes: () => ({ branch: "main", base: null, ahead: 0, behind: 0, files: [], isCut: false }),
    });
  });
  app.workOn("tides", "nimbus");
  app.trust("nimbus");
  await app.touch("tides");
  await app.comesTo("tides");
});

const field = () => document.querySelector("[aria-label=Attach]")?.closest("[data-takes-tabs]");
const row = () => document.querySelector("[aria-label=Attach]")?.parentElement;
const names = (within: Element | null | undefined) =>
  [...(within?.querySelectorAll("button") ?? [])].map(
    (button) => button.getAttribute("aria-label") ?? button.textContent.trim(),
  );
const sheets = () =>
  [...document.querySelectorAll("[role=dialog]")].map((sheet) => sheet.getAttribute("aria-label") ?? "");

it("has nothing in its row but the plus, the model and the button to send", async () => {
  app.focusMessage();
  await app.until("the open field", () => field()?.querySelector("[data-at-rest]") === null);
  expect(names(row())).toEqual(["Attach", "Model: Echo, permission level Standard", "Send"]);
  app.leaveField();
  await app.until("one line", () => field()?.querySelector("[data-at-rest]") !== null);
  expect(names(row())).toEqual(["Attach", "Model: Echo, permission level Standard", "Send"]);
});

it("has what the thread works with behind the plus, each a step to go back from", async () => {
  await app.touch("Attach");
  await app.until("the rows", () => names(document.querySelector("[role=dialog]")).includes("Equipment: nimbus"));
  expect(names(document.querySelector("[role=dialog]")).slice(0, 4)).toEqual([
    "Files…",
    "Credential…",
    "Move to stash",
    "Stash…",
  ]);
  await app.touch("Equipment: nimbus");
  await app.until("what agents can use", () => sheets().includes("Equipment"));
  window.history.back();
  await app.until("the first sheet alone", () => sheets().join() === "Attach");
  // What is chosen now is at the end of its row.
  await app.until("the branch", () => names(document.querySelector("[role=dialog]")).includes("mainChanges"));
  [...document.querySelectorAll<HTMLElement>("[role=dialog] button")]
    .find(({ textContent }) => textContent === "mainChanges")
    ?.click();
  await app.until("the changes", () => app.tabs().some((tab) => tab.includes("Changes")));
  await app.until("no sheet over them", () => sheets().length === 0);
  await app.touch("Back");
  await app.comesTo("tides");
});

it("says above the field that an environment is on its way", async () => {
  expect(app.count("nimbus: waking up")).toBe(0);
  isWaking = true;
  app.server.tell("changes.watch", [["machines"]]);
  await app.sees("nimbus: waking up");
});
