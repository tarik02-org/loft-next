import { oneHere, openApp, user } from "./app.ts";
import { preset, setPresets } from "./settingsServer.ts";

import { MadeLevelId } from "@loft/domain/LevelId";
import { Rejected } from "@loft/domain/error";
import { offerOf } from "@loft/client/commands/offers";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { ThreadId } from "@loft/domain/Thread";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { ALL_ZONES } from "@loft/domain/Zones";
import { beforeAll, expect, it } from "vite-plus/test";

// A command at the beginning of a message is done from the field, and the agent never hears of it.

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
/** What the list has, by its headings. */
const offered = () =>
  Object.fromEntries(
    [...document.querySelectorAll("[role=listbox] [role=group]")].map((group) => [
      group.getAttribute("aria-label"),
      Array.from(group.querySelectorAll("[role=option]"), (one) => one.querySelector("span")?.textContent),
    ]),
  );
const isOffering = (count: number) => () => Object.keys(offered()).length === count;
let app: Awaited<ReturnType<typeof openApp>>;
const sent = () => app.server.asked("threads.send").map(({ threadId, message: { text } }) => [threadId, text]);
const say = async (text: string) => {
  await app.write(text);
  app.send();
};

/** Not while it goes on. */
const canSumUp = () => app.until("what can be done", () => offerOf("thread.compact", false) !== undefined);

beforeAll(async () => {
  app = await openApp(["tides", "harbour"], (server) => {
    server.answer("settings.get", () => ({ hiddenLevels: ["ask"] }));
    server.answer("levels.list", () => [
      {
        id: MadeLevelId.make("12345678-4321-4987-8234-123456789021"),
        name: "Ask first 2",
        lines: [],
        replacedBy: null,
      },
    ]);
    server.answer("usage.thread", () => ({
      context: 90_000,
      window: 200_000,
      dearerAbove: null,
      compactsAt: null,
      canCompact: true,
      sumsUpFirstFrom: null,
      total: NOTHING_SPENT,
      subagents: NOTHING_SPENT,
    }));
    server.answer("threads.compact", () => true);
    server.answer("projectCommands.list", () => [
      {
        word: "tides:check",
        about: "Checks a harbour",
        takes: "[harbour]",
        text: "Look at $0, and only there.",
        first: 0,
      },
      { word: "compact", about: "Another one", takes: "", text: "Be short.", first: 1 },
    ]);
    server.answer("equipment.list", () => ["compact", "model-tides"].map(skill));
  });
  app.say("tides", "idle", [user("When is high water?")]);
  await app.open("tides");
  await app.sees("When is high water?");
  // Only once the page knows how large the conversation is.
  await canSumUp();
});

it("sums the conversation up with what the person wants kept, and lists skills of the same name beside it", async () => {
  await app.write("/comp");
  await app.until("the list", isOffering(2));
  expect(offered()).toEqual({ Commands: ["compact"], Skills: ["compact"] });
  app.send();
  await app.until("what it takes", () => document.querySelector("[data-takes='what to keep']") !== null);
  expect(app.server.asked("threads.compact")).toEqual([]);
  await say("the tide table");
  await app.until("the summary", () => app.server.asked("threads.compact").length === 1);
  expect(app.server.asked("threads.compact")).toEqual([{ threadId: "tides", keep: "the tide table" }]);
  await app.until("an empty field", () => app.written() === "");
  expect(sent()).toEqual([]);
});

it("does one at once whose word is written out", async () => {
  await app.write("/compact");
  await app.until("the list", isOffering(2));
  app.send();
  await app.until("the summary", () => app.server.asked("threads.compact").length === 2);
  expect(app.server.asked("threads.compact").at(-1)).toEqual({ threadId: "tides" });
  expect(app.written()).toBe("");
});

it("has the words in the field again if it was refused", async () => {
  await canSumUp();
  app.server.refuse(
    "threads.compact",
    new Rejected({ reason: { _tag: "Unavailable" }, detail: "Not now." }),
    () => true,
  );
  await say("/compact and keep this");
  await app.until("why", () => document.body.textContent.includes("Not now."));
  await app.until("the words", () => app.written() === "/compact and keep this");
  await canSumUp();
  app.server.answer("threads.compact", () => true);
  app.send();
  await app.until("an empty field", () => app.written() === "");
  expect(app.server.asked("threads.compact").slice(-2)).toEqual([
    { threadId: "tides", keep: "and keep this" },
    { threadId: "tides", keep: "and keep this" },
  ]);
});

it("chooses the level that is named", async () => {
  await say("/level colleague");
  await app.until("the choice", () => app.server.asked("threads.update").length === 1);
  expect(app.server.asked("threads.update")).toEqual([{ threadId: "tides", level: "colleague" }]);
});

it("sends what only looks like a command, and offers none within a message", async () => {
  await say("/usr/bin is full");
  await app.until("the message", () => sent().length === 1);
  await app.write("Try /comp");
  await app.until("the list", isOffering(1));
  expect(offered()).toEqual({ Loft: ["compact"] });
  app.focusMessage();
  app.key("Escape");
  await app.until("no list", isOffering(0));
  app.send();
  await app.until("the message", () => sent().length === 2);
  expect(sent()).toEqual([
    ["tides", "/usr/bin is full"],
    ["tides", "Try /comp"],
  ]);
});

it("sends what a command of the project stands for, filled in", async () => {
  const before = sent().length;
  await app.write("/che");
  await app.until("the list", () => offered()["Commands"]?.includes("tides:check") === true);
  app.send();
  await app.until("what it takes", () => document.querySelector("[data-takes='[harbour]']") !== null);
  await say('"the old pier" now');
  await app.until("the message", () => sent().length > before);
  expect(sent().slice(before)).toEqual([["tides", "Look at the old pier, and only there."]]);
  await app.until("an empty field", () => app.written() === "");
});

it("starts no second thread with a command of the project while the first one is started", async () => {
  app.server.withhold("threads.start");
  window.history.pushState(null, "", "/projects/project of harbour?draft=true");
  await app.until("the new thread", () => oneHere("[data-start] [contenteditable=true]") !== null);
  await app.write("Sound the bell");
  app.send();
  await app.until("an empty field", () => app.written() === "");
  await app.until("the server to be asked", () => app.server.asked("threads.start").length > 0);
  await app.write("/che");
  await app.until("the list", () => offered()["Commands"]?.includes("tides:check") === true);
  app.send();
  await app.until("what it takes", () => document.querySelector("[data-takes='[harbour]']") !== null);
  await say("the pier");
  await app.until("the words", () => app.written().includes("the pier"));
  expect(app.server.asked("threads.start")).toHaveLength(1);
  await app.open("tides");
  await canSumUp();
});

it("forks the thread, and sends the message there", async () => {
  const before = sent().length;
  await say("/fork And at the other harbour?");
  await app.until("the message", () => sent().length > before);
  expect(app.server.asked("threads.fork")).toMatchObject([{ threadId: "tides" }]);
  expect(sent().slice(before)).toEqual([[ThreadId.make("fork-of-tides"), "And at the other harbour?"]]);
  await app.comesTo("Fork of tides");
});

it("does not switch to a copy when the exact level is hidden", async () => {
  const before = app.server.asked("threads.update").length;
  await say("/level Ask first");
  await app.until(
    "the menu or a change",
    () => oneHere("[role=menu]") !== null || app.server.asked("threads.update").length !== before,
  );
  expect(app.server.asked("threads.update")).toHaveLength(before);
  app.key("Escape");
});

it("shows the enforced level instead of changing it by name", async () => {
  setPresets(app.server, [preset({ level: "full" })]);
  await app.button("Model: Echo, permission level Full access");

  const before = app.server.asked("threads.update").length;
  await say("/level Read only");
  await app.until("an empty field", () => app.written() === "");
  await app.until("the level menu", () => oneHere("[role=menu]") !== null);
  expect(app.server.asked("threads.update")).toHaveLength(before);
  expect(oneHere("[role=menu]")?.textContent).toContain("Full access is from preset “Office” · Enforced");
});
