import { allHere, calls, oneHere, openApp, user } from "./app.ts";

import { queryClient } from "@loft/client/connection/client";
import { KEYS } from "@loft/client/connection/keys";
import type { Agent } from "@loft/domain/Agent";
import { AgentId } from "@loft/domain/AgentId";
import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { Rejected } from "@loft/domain/error";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { PLACE } from "@loft/domain/settingsPages";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { PHONE, sizePage, WIDE } from "./page.ts";
import { Refused } from "./standInServer.ts";

const REVIEWER: Agent = {
  id: AgentId.make("reviewer"),
  name: "Reviewer",
  description: "Reads charts and says what is wrong",
  uses: ["thread", "subagent"],
  settings: { level: "read" },
};
const PAGE = `/agents/${REVIEWER.id}`;
let agents: ReadonlyArray<Agent> = [];
const change = (agentId: AgentId, to: (agent: Agent) => Agent) => {
  agents = agents.map((one) => (one.id === agentId ? to(one) : one));
};

const app = await openApp(["Tides", "Harbour", "Buoys"], (server) => {
  server.answer("agents.list", () => agents);
  server.answer("agents.create", ({ newId: _newId, ...made }) => {
    const one = { ...made, id: REVIEWER.id };
    agents = [one];
    return one;
  });
  server.answer("agents.update", ({ agentId, name, description, uses }) => {
    if (name === "Taken") {
      throw new Refused(new Rejected({ reason: { _tag: "NameTaken" }, detail: "There is one." }));
    }
    change(agentId, (one) => ({
      ...one,
      ...(uses === undefined ? {} : { uses }),
      ...(name === undefined ? {} : { name }),
      ...(typeof description === "string" ? { description } : {}),
    }));
  });
  server.answer("agents.configure", ({ agentId, settings }) => {
    change(agentId, (one) => ({ ...one, settings: changedBy(one.settings, settings) }));
  });
  server.answer("agents.remove", ({ agentId }) => {
    agents = agents.filter(({ id }) => id !== agentId);
  });
});

const aFrame = () =>
  new Promise((done) => {
    requestAnimationFrame(done);
  });
const levels = () => allHere("[role=menuitemradio]").map(({ textContent }) => textContent);
const pickers = () => allHere('main [aria-label^="Agent: "]');
const goTo = (path: string) => {
  window.history.pushState(null, "", path);
};
const isAt = (path: string) => app.until(path, () => window.location.pathname === path);
const dialogs = () => allHere("[role=dialog]");
const shown = () => dialogs()[0]?.textContent ?? "";
const rows = () => allHere("[role=option]");
const linksToBuoys = () =>
  allHere("[role=dialog] button").filter(({ textContent }) => textContent === "From project Buoys");
const menuItem = (name: string) => allHere("[role=menuitem]").find(({ textContent }) => textContent === name);
const address = () => new URLSearchParams(window.location.search);
const pick = async (name: string) => {
  await app.until(`the row ${name}`, () => rows().some(({ textContent }) => textContent.startsWith(name)));
  rows()
    .find(({ textContent }) => textContent.startsWith(name))
    ?.click();
};

it("looks as without agents until there is one, which is made by a name alone and set up in its dialog", async () => {
  await app.open("Tides");
  await app.button("Model: Echo, permission level Standard");
  expect(pickers()).toHaveLength(0);

  goTo("/agents");
  await app.sees("No agents yet.");
  await app.press("Add to Agents");
  await app.fill("Name", REVIEWER.name);
  await app.press("Create");
  await isAt(PAGE);
  expect(app.server.asked("agents.create").at(-1)).toMatchObject({
    name: REVIEWER.name,
    uses: ["thread", "subagent"],
    settings: {},
  });

  await app.fill("When to use it", "Reads charts and says what is wrong");
  app.leaveField();
  await app.until("what it is", () => agents[0]?.description === REVIEWER.description);
  expect(app.server.asked("agents.update").at(-1)).toEqual({
    agentId: REVIEWER.id,
    description: REVIEWER.description,
  });
  await app.press("Permission level, at most");
  await pick("Read only");
  await app.until("its limit", () => agents[0]?.settings.level === "read");
  expect(app.server.asked("agents.configure").at(-1)).toEqual({
    agentId: REVIEWER.id,
    settings: { level: "read" },
  });

  app.key("Escape");
  await isAt("/agents");
  await app.until("nothing above the list", () => dialogs().length === 0);
  await app.sees("Reads charts and says what is wrong");
  await app.sees("Read only");
});

it("says nothing of what it leaves alone, shows only what it changes, and takes that back field by field", async () => {
  goTo(PAGE);
  await app.button("Reset Permission level, at most");
  expect(shown()).toContain("As where it works");
  expect(shown()).not.toContain("On demand");
  expect(allHere('[role=dialog] [aria-label^="Reset "]')).toHaveLength(1);

  await app.press("Changed");
  await app.misses("When to use it");
  await app.misses("Instructions");
  await app.press("Reset Permission level, at most");
  await app.sees("No settings changed here.");
  expect(app.server.asked("agents.configure").at(-1)).toEqual({ agentId: REVIEWER.id, settings: { level: null } });

  await app.press("Show all settings");
  await app.sees("When to use it");
  expect(shown()).toContain("No limit of its own");
  await app.press("Permission level, at most");
  await pick("Read only");
  await app.button("Reset Permission level, at most");
});

it("sends each change once, and says of one that failed what was wrong also after the next", async () => {
  goTo(PAGE);
  await app.button("Can be used for");
  const before = app.server.asked("agents.update").length;
  app.server.withhold("agents.update");
  await app.fill("Name", "Taken");
  app.leaveField();
  await app.press("Can be used for");
  await pick("Subagents");
  await app.until("the first one", () => app.server.asked("agents.update").length === before + 1);
  app.server.giveNow("agents.update");

  await app.until("the second one", () => agents[0]?.uses.length === 1);
  // Without the name, which would be refused again, or said over what somebody else has said since.
  expect(app.server.asked("agents.update").at(-1)).toEqual({ agentId: REVIEWER.id, uses: ["subagent"] });
  await app.sees("There is one.");
  expect(agents[0]?.name).toBe(REVIEWER.name);

  await app.fill("Name", REVIEWER.name);
  app.leaveField();
  await app.press("Can be used for");
  await pick("Threads and subagents");
  await app.until("both again", () => agents[0]?.uses.length === 2);
  await app.misses("There is one.");
});

it("takes its instructions back, and leads to the row of the project that a value is from", async () => {
  goTo(PAGE);
  await app.fill("Instructions", "Read the chart first.");
  app.leaveField();
  await app.until("them", () => agents[0]?.settings.instructions !== undefined);
  await app.press("Changed");
  await app.press("Reset Instructions");
  await app.until("none", () => agents[0]?.settings.instructions === undefined);
  await app.press("Changed");

  const projectId = ProjectId.make("project of Buoys");
  const settings: Settings = { equipment: { "*": "off" }, plugins: { clock: false } };
  const projects = queryClient.getQueryData<ReadonlyArray<Project>>(KEYS.projects) ?? [];
  app.server.answer("projects.list", () => projects.map((one) => (one.id === projectId ? { ...one, settings } : one)));
  change(REVIEWER.id, (one) => ({ ...one, projectId }));
  app.server.tell("changes.watch", [["projects", "agents"]]);
  await app.until("where its values are from", () => linksToBuoys().length > 0);
  linksToBuoys()[0]?.click();
  await app.until("its settings", () => address().get("row") === PLACE.equipment.id);
  expect(address().get("projectSettings")).toContain(projectId);

  change(REVIEWER.id, ({ projectId: _projectId, ...one }) => one);
  app.server.answer("projects.list", () => projects);
  app.server.tell("changes.watch", [["projects", "agents"]]);
});

it("is chosen beside the model of a thread, which then offers no level that goes further", async () => {
  await app.open("Tides");
  await app.press("Agent: none");
  await pick("Reviewer");
  await app.until("the change", () => app.server.asked("threads.update").at(-1)?.agentId === REVIEWER.id);
  app.know("Tides", { agent: { id: REVIEWER.id, name: REVIEWER.name, level: "read" } });
  await app.press("Model: Echo, permission level Read only");
  await app.press("Permissions: Read only");
  await app.until("its levels", () => levels().length > 0);
  expect(levels()).toHaveLength(1);
  expect(oneHere("[role=menu]")?.textContent).toContain("Reviewer goes no further than Read only");
  app.key("Escape");
  app.key("Escape");

  await app.press("Agent: Reviewer");
  await pick("No agent");
  await app.until("nobody", () => app.server.asked("threads.update").at(-1)?.agentId === null);
});

it("goes along with a new thread, found and chosen with the keys", async () => {
  await app.open("Harbour");
  await app.pressNew();
  const shows = (name: string) => () => pickers()[0]?.getAttribute("aria-label") === `Agent: ${name}`;
  await app.until("the choice", shows("none"));
  // The message field takes the focus a frame after it is there.
  await aFrame();
  await aFrame();
  pickers()[0]?.click();
  await app.until("its field", () => document.activeElement?.getAttribute("aria-label") === "Search agents");
  await app.fill("Search agents", "charts");
  await app.until("one that Enter takes", () => rows().length === 1 && rows()[0]?.dataset["highlighted"] !== undefined);
  app.key("Enter");
  await app.until("who was found", shows("Reviewer"));
  expect(oneHere('main [aria-label^="Model: "]')?.getAttribute("aria-label")).toContain("Read only");
  await app.write("Look over the chart");
  app.send();
  await app.until("the start", () => app.server.asked("threads.start").length === 1);
  expect(app.server.asked("threads.start")[0]).toMatchObject({ agentId: REVIEWER.id });
});

it("leaves nothing open above the page that it leads to, also on a phone", async () => {
  await app.open("Harbour");
  await app.press("Agent: none");
  await app.touch("Manage agents");
  await isAt("/agents");
  await app.until("nothing above the page", () => dialogs().length === 0);

  sizePage(PHONE);
  await app.open("Harbour");
  await app.press("Attach");
  await app.press("Agent: none");
  await app.touch("Manage agents");
  await isAt("/agents");
  await app.until("nothing above the page", () => dialogs().length === 0);
  sizePage(WIDE);
  expect(new URLSearchParams(window.location.search).has("settings")).toBe(false);
});

it("opens over its list, which stays, and goes back to it step by step without losing what was typed", async () => {
  goTo("/agents");
  await app.sees("Reads charts and says what is wrong");
  const list = oneHere("main [aria-label='Agents']");
  await app.touch("Reviewer");
  await isAt(PAGE);
  await app.button("Reset Permission level, at most");
  expect(oneHere("main [aria-label='Agents']")).toBe(list);

  await app.fill("When to use it", "Reads the charts");
  // As the pointer does that presses what comes next.
  app.leaveField();
  await app.press("Change where it is available");
  await app.until("one above the other", () => dialogs().length === 2);
  app.key("Escape");
  await app.until("the agent again", () => dialogs().length === 1);
  expect(window.location.pathname).toBe(PAGE);
  await app.until("what was typed", () => agents[0]?.description === "Reads the charts");

  await app.fill("Instructions", "Read the legend first.");
  app.key("Escape");
  await isAt("/agents");
  await app.until("its instructions", () => agents[0]?.settings.instructions === "Read the legend first.");

  window.history.forward();
  await isAt(PAGE);
  await app.button("Reset Instructions");
  window.history.back();
  await isAt("/agents");
  await app.until("nothing above the list", () => dialogs().length === 0);
});

it("has a page of its own on a phone", async () => {
  sizePage(PHONE);
  goTo(PAGE);
  await app.button("Reset Permission level, at most");
  expect(dialogs()).toHaveLength(0);
  expect(oneHere("main [aria-label='Agents']")).toBeNull();
  await app.press("Back");
  await isAt("/agents");
  sizePage(WIDE);
});

it("names who does the work of a subagent, by the name that it had then", async () => {
  app.know("check", {
    title: "Check the chart",
    state: "idle",
    parent: { threadId: ThreadId.make("Buoys"), callId: CallId.make("sub") },
    agent: { id: REVIEWER.id, name: "Chart reader", level: "read" },
  });
  app.say("Buoys", "idle", [user("Have the chart checked"), calls("sub", "delegate", { title: "Check the chart" })]);
  await app.open("Buoys");
  await app.sees("Chart reader");
  await app.press("Open Check the chart");
  expect(await app.button("Agent: Chart reader")).toHaveProperty("disabled", true);
});

it("is gone from the list once it is deleted in its dialog", async () => {
  goTo(PAGE);
  await app.button("Reset Permission level, at most");
  oneHere("[role=dialog] [aria-label='More for Reviewer']")?.click();
  await app.until("its menu", () => menuItem("Delete…") !== undefined);
  menuItem("Delete…")?.click();
  await app.press("Delete");
  await isAt("/agents");
  await app.sees("No agents yet.");
  expect(app.server.asked("agents.remove")).toEqual([{ agentId: REVIEWER.id }]);
  goTo(PAGE);
  await app.sees("This agent doesn't exist");
});
