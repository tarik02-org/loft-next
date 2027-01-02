import { openApp, user } from "./app.ts";

import type { ThreadId } from "@loft/domain/Thread";
import { bash, resultAt, says } from "@loft/client/testing/turns";
import { expect, it, vi } from "vite-plus/test";

// What a person sees of a thought while it goes on.

const app = await openApp(["ebb", "flood", "slack", "tide", "sound"]);
const of =
  (name: string) =>
  ({ threadId }: { readonly threadId: ThreadId }) =>
    threadId === name;
/** So far the agent of a thread has thought. */
const thinks = (name: string, thinking: string) => {
  const live = { partial: { ...says("", [], thinking), toolCalls: [] }, tools: [] };
  app.server.tell("threads.events", [{ _tag: "Live", live }], of(name));
};
const PARTS = ["**Reading the table**", "It counts from midnight.", "Summer is an hour more.", "Who takes that hour?"];

it("shows the last lines of a thought as it comes, and over what the agent does by it until it says something", async () => {
  app.say("ebb", "running", [user("Why an hour?")]);
  await app.open("ebb");
  // Without its marks also before its end is there.
  thinks("ebb", "**Reading the");
  await app.sees("Reading the");
  thinks("ebb", PARTS.join("\n\n"));
  await app.sees("Who takes that hour?");
  await app.sees("Reading the table");
  expect(app.count("**")).toBe(0);
  thinks("ebb", [...PARTS, "The page does."].join("\n\n"));
  await app.sees("The page does.");
  expect(app.count("Reading the table")).toBe(0);
  app.say("ebb", "running", [says("", [bash("a", "tide --zone")], [...PARTS, "The page does."].join("\n\n"))]);
  await app.sees("tide");
  await app.sees("The page does.");
  const thought = [...PARTS, "The page does."].join("\n\n");
  app.say("ebb", "running", [says("", [bash("a", "tide --zone")], thought), says("It is the page")]);
  await app.sees("It is the page");
  await app.misses("The page does.");
});

it("has a thought in sight that came as a whole just before the call", async () => {
  app.say("slack", "running", [user("And between?")]);
  await app.open("slack");
  await app.sees("Thinking");
  thinks("slack", "It stands still for a while.");
  app.say("slack", "running", [says("", [bash("a", "tide --still")], "It stands still for a while.")]);
  await app.sees("tide");
  await app.sees("It stands still for a while.");
  // What goes on stands under it.
  expect(app.buttonsSaying("It stands still for a while.")[0]?.textContent).toMatch(/while\..*tide/);
});

it("shows all of it to who has opened the steps", async () => {
  app.say("flood", "running", [user("And now?")]);
  await app.open("flood");
  const thought = [...PARTS, "The page does."].join("\n\n");
  thinks("flood", thought);
  await app.sees("The page does.");
  app.buttonsSaying("The page does.")[0]?.click();
  await app.sees("1 step");
  thinks("flood", `${thought}\n\n**Asking the page**`);
  await app.sees("Asking the page");
  // All of it is there, and not only its end.
  expect(app.count("Reading the table")).toBe(1);
  expect(app.count("It counts from midnight.")).toBe(1);
});

it("gives the placeholder's place to a live retry and then to the answer", async () => {
  const name = "tide";
  app.say(name, "running", [user("How high?")]);
  await app.open(name);
  await app.sees("Thinking");
  const row = app.rowSaying("Thinking");
  expect(row?.querySelector('[role="status"] .sr-only')?.textContent).toBe("Thinking");

  const waits = (id: string, ms: number) => {
    const live = { partial: null, tools: [], retry: { id, until: Date.now() + ms } };
    app.server.tell("threads.events", [{ _tag: "Live", live }], of(name));
  };
  app.server.answer("threads.retryNow", () => {
    const live = { partial: { ...says("Six feet."), toolCalls: [] }, tools: [] };
    app.server.tell("threads.events", [{ _tag: "Live", live }], of(name));
  });

  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    waits("first", 1500);
    await vi.waitFor(() => expect(app.count("Retrying in 2s")).toBe(1));
    expect(app.rowSaying("Retry now")).toBe(row);
    expect(Array.from(row?.querySelectorAll("[role=status]") ?? [], (one) => one.textContent)).toEqual(["Retrying"]);
    vi.advanceTimersByTime(500);
    await vi.waitFor(() => expect(app.count("Retrying in 1s")).toBe(1));
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(app.count("Retry now")).toBe(0));
    expect(app.server.asked("threads.retryNow")).toEqual([]);
  } finally {
    vi.useRealTimers();
  }

  waits("second", 60_000);
  await app.press("Retry now");
  await app.sees("Six feet.");
  expect(app.server.asked("threads.retryNow")).toEqual([{ threadId: name, id: "second" }]);
  expect(app.rowSaying("Six feet.")).toBe(row);
});

it("keeps the steps beside a retry but not its button when the live connection ends", async () => {
  const name = "sound";
  app.say(name, "running", [
    user("Check the tide"),
    says("", [bash("a", "tide --zone")], "Checking the zone."),
    resultAt(3, "a").content,
  ]);
  await app.open(name);
  await app.sees("2 steps");
  const work = app.rowSaying("2 steps");
  const live = { partial: null, tools: [], retry: { id: "waiting", until: Date.now() + 60_000 } };
  app.server.tell("threads.events", [{ _tag: "Live", live }], of(name));
  await app.button("Retry now");
  expect(app.rowSaying("Retry now")).toBe(work);
  expect(work?.textContent).toContain("tide");
  expect(work?.textContent).toContain("2 steps");

  app.server.isAway = true;
  app.server.lose();
  await app.misses("Retry now");
});
