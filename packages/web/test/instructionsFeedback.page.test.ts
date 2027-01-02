import { agent, allHere, openApp, user } from "./app.ts";

import { GLANCE } from "@loft/domain/Glance";
import { ProjectId } from "@loft/domain/Project";
import { BranchId } from "@loft/domain/Thread";
import type { PendingInstructions, ThreadContext } from "@loft/domain/ThreadContext";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// Pending instruction updates stand in the thread and the Context tab until they are delivered or reverted. Once the agent
// has them, the same row in the thread says what it received.

const PROJECT = ProjectId.make("project of Harbour");
let pending: PendingInstructions | null = null;
let questions = 0;
const contextParts: ThreadContext["parts"] = [
  {
    place: "instructions",
    id: "loft/role",
    source: { kind: "loft", name: "Loft" },
    title: "How Loft works",
    size: 400,
    state: "here",
    problem: null,
    handover: null,
    toldAt: 1,
  },
];

const app = await openApp(["Harbour", "Coast", "Docks"], (server) => {
  server.answer("context.pendingInstructions", () => {
    questions += 1;
    return pending;
  });
  server.answer("context.follow", () => [{ branchId: BranchId.make("first"), position: 1 }]);
  server.answer("context.thread", () => ({
    parts: contextParts,
    conversation: [{ kind: "person", count: 1, size: 40 }],
    summedUp: 0,
  }));
  server.answer("context.part", () => "System instructions.");
  server.answer("usage.thread", () => ({
    context: 400,
    window: 200_000,
    dearerAbove: null,
    compactsAt: 160_000,
    canCompact: false,
    sumsUpFirstFrom: null,
    total: NOTHING_SPENT,
    subagents: NOTHING_SPENT,
  }));
});

const notifyProjectChange = () => {
  app.server.tell("changes.watch", [[{ topic: "projects", ids: [PROJECT] }]]);
};

const clickFound = async (what: string, find: () => HTMLElement | undefined) => {
  let found: HTMLElement | undefined;
  await app.until(what, () => {
    found = find();
    return found !== undefined;
  });
  flushSync(() => {
    found?.click();
  });
};

const note = () => app.rowSaying("Instructions updated");
const isAboveMessage = () => {
  const message = app.rowSaying("go on");
  const place = message && note()?.compareDocumentPosition(message);
  return place !== undefined && (place & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
};
const pressNote = () =>
  clickFound("the row of the instructions", () => note()?.querySelector<HTMLElement>("[role=button]") ?? undefined);

it("shows what goes with the next message in its place, to be read there, until it is put back", async () => {
  app.say("Harbour", "idle", [user("hello"), agent("hi")]);
  await app.open("Harbour");
  await app.sees("hi");
  expect(app.count("Instructions updated")).toBe(0);

  pending = { text: "Use spaces.", cleared: false };
  notifyProjectChange();
  await app.sees("With your next message");
  expect(app.count("Use spaces.")).toBe(0);
  await pressNote();
  await app.sees("Use spaces.");
  await pressNote();

  pending = null;
  notifyProjectChange();
  await app.misses("Instructions updated");
  await app.misses("Use spaces.");
});

it("keeps the row, open as it was, from before a message until the agent has it", async () => {
  app.slowDown("Harbour");
  pending = { text: "Use the Coast style.", cleared: false };
  app.moveUnder("Harbour", "Coast");
  await app.sees("With your next message");
  await pressNote();
  await app.sees("Use the Coast style.");
  const line = note()?.querySelector("[role=button]");

  await app.write("go on");
  await app.press("Send");
  await app.sees("Waits");
  expect(app.count("Instructions updated")).toBe(1);
  expect(note()?.querySelector("[role=button]")).toBe(line);
  expect(isAboveMessage()).toBe(true);

  // The server may say that nothing is pending any more before the thread has the note of it.
  const asked = questions;
  pending = null;
  notifyProjectChange();
  await app.until("the answer that nothing is pending", () => questions > asked);
  expect(app.count("Use the Coast style.")).toBe(1);

  app.takeAll("Harbour", "running", { _tag: "Instructions", text: "Use the Coast style." });
  await app.misses("Waits");
  expect(app.count("Instructions updated")).toBe(1);
  expect(app.count("Use the Coast style.")).toBe(1);
  expect(note()?.querySelector("[role=button]")).toBe(line);
  expect(isAboveMessage()).toBe(true);
});

it("renders an expandable delivered timeline note and shows pending state in the Context tab", async () => {
  app.say("Docks", "idle", [
    user("please follow the new style"),
    {
      _tag: "Instructions",
      text: "The instructions for this conversation have changed.\n\n## Instructions: project Harbour\n\nKeep commits small.",
    },
    agent("Will do."),
  ]);

  await app.open("Docks");
  await app.sees("Will do.");
  await app.sees("Instructions updated");
  expect(app.count("Keep commits small.")).toBe(0);

  await pressNote();
  await app.sees("Keep commits small.");

  // Pending state is also reflected in the Context tab with an inspectable preview.
  pending = {
    text: "The instructions for this conversation have changed.\n\n## Instructions: project Harbour\n\nPrefer pure functions.",
    cleared: false,
  };
  notifyProjectChange();

  await clickFound(GLANCE, () =>
    allHere("button").find((button) => button.getAttribute("aria-label")?.startsWith(GLANCE) === true),
  );
  await clickFound("Context row in Glance", () =>
    allHere("[data-slot=glance][data-open] button").find((button) => button.textContent.includes("Context")),
  );

  await app.sees("Will apply on the next turn");
  await clickFound("pending instructions row in Context", () => app.buttonsSaying("Instructions updated").at(-1));
  await app.sees("Prefer pure functions.");

  // Once delivered/reverted, the pending row disappears from Context.
  pending = null;
  notifyProjectChange();
  await app.misses("Will apply on the next turn");
});
