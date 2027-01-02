import { agent, oneHere, openApp, user } from "./app.ts";

import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { NotFound } from "@loft/domain/error";
import { linkTo } from "@loft/client/thread/references";
import { MARKED_MILLISECONDS } from "@loft/plugin/client/wanted";
import * as PercentCode from "@loft/utils/PercentCode";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

// Where somebody is in a conversation, and what is looked for in it. `threadPage.test.ts` has the rest of its page.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp([
    "reading",
    "visited",
    "asking",
    "sent-from-above",
    "older",
    "searched",
    "searched-far-up",
    "searched-at-once",
    "slow-search",
    "search-ended",
    "slow-place",
    "failed-place",
    "let-go",
    "found-let-go",
    "far",
    "left-far-up",
    "pointed-at",
    "pointing",
    "quoting",
    "elsewhere",
  ]);
});
afterEach(() => {
  app.server.giveNow("search.inThread");
  app.server.giveNow("threads.window");
  const { unknown } = app.server;
  if (unknown.size > 0) {
    throw new Error(`The stand-in has no answer to ${[...unknown].join(", ")}`);
  }
});
const of =
  (name: string) =>
  ({ threadId }: { readonly threadId: string }) =>
    threadId === name;

/** So many questions with their answers, where some answers say more. */
const talk = (length: number, more: Readonly<Record<number, string>> = {}) =>
  Array.from({ length }, (_, index) => [
    user(`Question ${index + 1}.`),
    agent(`Answer ${index + 1}. ${more[index + 1] ?? ""}`),
  ]).flat();

/** Whether somebody types into the field that is called so. */
const isIn = (name: string) => () => document.activeElement?.getAttribute("aria-label") === name;

const isSearching = () => oneHere("[role=search] [aria-label=Searching]") !== null;
/** Whether the bar says how many there are, and not only keeps the room for it. */
const countShown = () => {
  const count = oneHere("[role=search] [aria-live]");
  return /\d\/\d/.test(count?.textContent ?? "") && count?.querySelector(".invisible") === null;
};

/** The marks of all threads on the page are in one list, so one that stays open would have its own there. */
const closeFind = () => app.key("Escape", { on: oneHere("[role=search] input") ?? document.body });

/** The page of a tab that the dock has not shown yet. */
const hidden = () => oneHere("main .dv-render-overlay[style*='visibility: hidden']");

/** Opens a long thread, and goes to the middle of it. */
async function readMiddle(name: string) {
  app.say(name, "idle", talk(40));
  await app.open(name);
  await app.comesIntoSight("Answer 40.");
  app.scrollTo(0.5);
  await app.comesIntoSight("Answer 22.");
}

it("opens at the end, and leaves who reads further up where they are while more comes", async () => {
  await readMiddle("reading");
  const [inSight, before] = [app.rowsInSight(), app.countRows()];
  app.say("reading", "idle", [user("One more."), agent("And its answer.")]);
  await app.until("the new rows", () => app.countRows() > before);
  expect(app.rowsInSight()).toEqual(inSight);
  await app.press("Scroll to end");
  await app.comesIntoSight("And its answer.");
});

it("asks at the end, moves nobody who reads further up, and shows it to who comes to the thread anew", async () => {
  await readMiddle("asking");
  const inSight = app.rowsInSight();
  app.ask("asking", "call", {
    _tag: "Approval",
    action: { kind: "tool.call", target: "harbor/publish", detail: "Version 2" },
  });
  await app.until("the card", () => app.rowSaying("Allow the agent to call harbor/publish?") !== undefined);
  expect(app.rowsInSight()).toEqual(inSight);
  await app.open("elsewhere");
  await app.open("asking");
  await app.comesIntoSight("Allow the agent to call harbor/publish?");
});

it("comes back to where somebody was in a thread, after another one", async () => {
  await readMiddle("visited");
  const inSight = app.rowsInSight();
  await app.open("elsewhere");
  await app.open("visited");
  await app.comesIntoSight("Answer 22.");
  expect(app.rowsInSight()).toEqual(inSight);
});

it("goes to the end with who sends a message, wherever they were reading", async () => {
  await readMiddle("sent-from-above");
  await app.write("And now?");
  app.send();
  await app.comesIntoSight("And now?");
  expect(app.rowsInSight().join()).toContain("Answer 40.");
});

it("reads what is older once somebody comes near it", async () => {
  app.say("older", "idle", talk(60));
  app.tellInPages("older", 20);
  await app.open("older");
  await app.comesIntoSight("Answer 60.");
  expect(app.server.asked("threads.window", of("older"))).toEqual([]);
  app.scrollTo(0);
  await app.until("what is older", () => app.countRows() >= 80);
  // It comes above what somebody reads, and moves that nowhere.
  await app.comesIntoSight("Question 41.");
});

it("finds words from where somebody is, goes from one to the next, and marks them until it is closed", async () => {
  app.say("searched", "idle", talk(40, { 3: "A needle.", 30: "Needles in a needle box." }));
  await app.open("searched");
  await app.comesIntoSight("Answer 40.");
  app.scrollTo(0.4);
  await app.comesIntoSight("Answer 18.");
  app.focusMessage();
  expect(app.key("f", { ctrlKey: true })).toBe(true);
  const field = await app.fill("Find in the thread", "needle");
  await app.sees("2/3");
  await app.comesIntoSight("Answer 30.");
  await app.until("the mark", () => app.marked("current")[0] === "Needle");
  expect(app.marked()).toEqual(["Needle", "needle"]);
  app.key("Enter", { on: field });
  await app.sees("3/3");
  await app.until("the other mark", () => app.marked("current")[0] === "needle");
  // After the last comes the first, far up.
  app.key("Enter", { on: field });
  await app.sees("1/3");
  await app.comesIntoSight("Answer 3.");
  app.key("Enter", { on: field, shiftKey: true });
  await app.sees("3/3");
  await app.comesIntoSight("Answer 30.");
  app.key("Escape", { on: field });
  await app.misses("3/3");
  expect([...app.marked("current"), ...app.marked()]).toEqual([]);
  // Who has looked for something writes on, and is still where that was.
  await app.until("the message field", isIn("Message"));
  expect(app.rowsInSight().join()).toContain("Answer 30.");
});

it("says that it is still looking, and has no count, mark or step for other words than it has", async () => {
  app.say("slow-search", "idle", talk(9, { 2: "A reed.", 4: "Reeds.", 6: "Red reeds." }));
  await app.open("slow-search");
  await app.comesIntoSight("Answer 9.");
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "reed");
  await app.until("the count", countShown);

  app.server.withhold("search.inThread");
  await app.fill("Find in the thread", "red");
  await app.until("the sign that it is looking", isSearching);
  expect(countShown()).toBe(false);
  expect(app.marked()).toEqual([]);
  expect(oneHere("[role=search] [aria-label='Next match']:disabled")).not.toBeNull();
  app.server.giveNow("search.inThread");
  await app.sees("1/1");
  expect(isSearching()).toBe(false);
  await app.until("the mark", () => app.marked("current")[0] === "Red");
  closeFind();
});

it("has the server end the search for other words than somebody has written by now", async () => {
  app.say("search-ended", "idle", talk(9, { 2: "A reed.", 4: "Reeds." }));
  await app.open("search-ended");
  await app.comesIntoSight("Answer 9.");
  const awaited = () => app.server.awaited("search.inThread").map(({ words }) => words);
  app.server.withhold("search.inThread");
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "ree");
  await app.until("the first search", () => awaited().join() === "ree");
  await app.fill("Find in the thread", "reeds");
  await app.until("only the second search", () => awaited().join() === "reeds");
  closeFind();
  await app.until("no search", () => awaited().length === 0);
  expect(app.server.asked("search.inThread", of("search-ended")).map(({ words }) => words)).toEqual(["ree", "reeds"]);
});

it("says so too while it reads the place that it goes to", async () => {
  app.say("slow-place", "idle", talk(60, { 4: "The needle." }));
  app.tellInPages("slow-place", 10);
  await app.open("slow-place");
  await app.comesIntoSight("Answer 60.");
  app.server.withhold("threads.window");
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "needle");
  await app.until("the sign that it is looking", isSearching);
  app.server.giveNow("threads.window");
  await app.comesIntoSight("The needle.");
  await app.until("the count", countShown);
  expect(isSearching()).toBe(false);
  closeFind();
});

it("reads the place that it goes to once more for who goes there again after that failed", async () => {
  app.say("failed-place", "idle", talk(60, { 4: "The needle." }));
  app.tellInPages("failed-place", 10);
  await app.open("failed-place");
  await app.comesIntoSight("Answer 60.");
  let isBroken = true;
  app.server.refuse(
    "threads.window",
    new NotFound({ entity: "Thread", id: "failed-place" }),
    ({ threadId }) => isBroken && threadId === "failed-place",
  );
  app.key("f", { ctrlKey: true });
  const field = await app.fill("Find in the thread", "needle");
  await app.until("the sign that it is looking", isSearching);
  isBroken = false;
  app.key("Enter", { on: field });
  await app.comesIntoSight("The needle.");
  await app.until("the count", countShown);
  expect(isSearching()).toBe(false);
  closeFind();
});

it("takes the words of who looks for something before the page is seen, and lets them write once it is closed", async () => {
  app.say("searched-at-once", "idle", talk(3));
  // A page that comes to the front is hidden until the next frame, and keys may come before that.
  const frames = new Map<number, FrameRequestCallback>();
  let last = 0;
  const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => {
    frames.set((last += 1), run);
    return last;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frame) => {
    frames.delete(frame);
  });
  window.history.pushState(null, "", "/threads/searched-at-once");
  await app.until(
    "the page that is not seen yet",
    () =>
      hidden()?.textContent.includes("Answer 3.") === true &&
      hidden()?.querySelector("[contenteditable=true]") !== null &&
      app.tabs().some((title) => title.includes("searched-at-once")),
  );
  const isTaken = app.key("f", { ctrlKey: true });
  request.mockRestore();
  cancel.mockRestore();
  for (const run of frames.values()) {
    run(performance.now());
  }
  expect(isTaken).toBe(true);
  await app.until("the field of the search", isIn("Find in the thread"));
  app.key("Escape");
  await app.until("the message field", isIn("Message"));
});

it("lets go of what is far away, but not under a selection, and has it again for who comes back", async () => {
  app.say("let-go", "idle", talk(120));
  await app.open("let-go");
  await app.comesIntoSight("Answer 120.");
  app.scrollTo(0.8);
  await app.comesIntoSight("Answer 98.");
  const last = () => app.rowSaying("Answer 120.");
  const selection = document.getSelection();
  selection?.selectAllChildren(last() ?? document.body);
  app.scrollTo(0);
  await app.comesIntoSight("Question 1.");
  expect(last()).toBeDefined();
  selection?.removeAllRanges();
  app.scrollTo(0.1);
  await app.until("the end to be let go", () => last() === undefined);
  expect(app.countRows()).toBe(240);
  await app.press("Scroll to end");
  await app.comesIntoSight("Answer 120.");
});

it("goes back to a row that was let go for the next words that are found in it", async () => {
  app.say("found-let-go", "idle", talk(120, { 120: "A needle, and Needles." }));
  await app.open("found-let-go");
  await app.comesIntoSight("Answer 120.");
  app.key("f", { ctrlKey: true });
  const field = await app.fill("Find in the thread", "needle");
  await app.sees("1/2");
  await app.until("the mark", () => app.marked("current")[0] === "needle");
  app.scrollTo(0.8);
  await app.comesIntoSight("Answer 98.");
  app.scrollTo(0);
  await app.comesIntoSight("Question 1.");
  await app.until("the row to be let go", () => app.rowSaying("Answer 120.") === undefined);
  app.key("Enter", { on: field });
  await app.sees("2/2");
  await app.comesIntoSight("Answer 120.");
  await app.until("the other mark", () => app.marked("current")[0] === "Needle");
  expect(app.rowsInSight().join()).toContain("Needles.");
});

it("finds what is so far up that it was not read yet", async () => {
  app.say("searched-far-up", "idle", talk(60, { 4: "The needle." }));
  app.tellInPages("searched-far-up", 10);
  await app.open("searched-far-up");
  await app.comesIntoSight("Answer 60.");
  app.key("f", { ctrlKey: true });
  await app.fill("Find in the thread", "needle");
  await app.comesIntoSight("The needle.");
  await app.sees("1/1");
  expect(app.server.asked("threads.window", of("searched-far-up"))).toContainEqual({
    threadId: "searched-far-up",
    around: 8,
  });
});

it("goes far up without all that is between, and reads on from there in both directions", async () => {
  app.say("far", "idle", talk(200));
  app.tellInPages("far", 10);
  await app.open("far");
  await app.comesIntoSight("Answer 200.");
  await app.openAt("far", 101);
  await app.comesIntoSight("Question 51.");
  expect(app.countRows()).toBeLessThan(120);
  // On to what comes after, without a jump.
  const inSight = app.rowsInSight();
  await app.until("what is above and below", () => app.countRows() > 60);
  // Where the room of the gap was in sight there are rows now, and all others are where they were.
  expect(app.rowsInSight().slice(-inSight.length)).toEqual(inSight);
  await app.press("Scroll to end");
  await app.comesIntoSight("Answer 200.");
});

it("comes back to a place far up at once, and reads nothing else but what is around it", async () => {
  app.say("left-far-up", "idle", talk(200));
  app.tellInPages("left-far-up", 10);
  await app.open("left-far-up");
  await app.comesIntoSight("Answer 200.");
  await app.openAt("left-far-up", 101);
  await app.comesIntoSight("Question 51.");
  await app.until("what is above and below", () => app.countRows() > 60);
  const inSight = app.rowsInSight();
  // Its project is not kept over so many others, and is made anew.
  const others = [
    "elsewhere",
    "visited",
    "older",
    "searched",
    "reading",
    "asking",
    "sent-from-above",
    "searched-far-up",
  ];
  for (const name of others) {
    await app.open(name);
  }
  await app.open("left-far-up");
  await app.until("the same rows", () => app.rowsInSight().join() === inSight.join());
  expect(app.countRows()).toBeLessThan(120);
});

it("puts a citation where the link to it was pasted, and not where somebody has come to since", async () => {
  const [threadId, words] = [ThreadId.make("quoted-from"), "Mind the reef"];
  const fragment = { threadId, position: 2, path: "/text", start: 0, end: 13 };
  app.server.answer("references.read", () => ({
    reference: { ...fragment, words, who: "agent", at: 0 },
    place: { _tag: "Text", position: fragment.position },
    nth: 0,
    isWhole: false,
    branchId: null,
  }));
  app.say("quoting", "idle", [user("First.")]);
  await app.open("quoting");
  // Both before the server answers.
  await Promise.all([app.write(linkTo(fragment, window.location.origin)), app.write(" and the buoys")]);
  await app.until("the citation before the words", () => /Mind the reef.*and the buoys/.test(app.written()));
  expect(app.written()).not.toContain("http");
});

it("leads to a place in another thread", async () => {
  const [threadId, words] = [ThreadId.make("pointed-at"), "Here it is."];
  const fragment = { threadId, position: 6, path: "/text", start: 0, end: 10 };
  app.say("pointed-at", "idle", talk(40, { 3: words }));
  app.server.answer("references.read", () => ({
    reference: { ...fragment, words, who: "agent", at: 0 },
    place: { _tag: "Text", position: fragment.position },
    nth: 0,
    isWhole: false,
    branchId: null,
  }));
  // It is marked only for a while, and a busy machine may take that long for one look: here it stays.
  const start = globalThis.setTimeout;
  const timers = vi
    .spyOn(globalThis, "setTimeout")
    .mockImplementation((run, length, ...more) =>
      start(run, length === MARKED_MILLISECONDS ? 1000 * MARKED_MILLISECONDS : length, ...more),
    );
  app.say("pointing", "idle", [user(`See [@that answer](loft:message/${PercentCode.encode(fragmentId(fragment))})`)]);
  await app.open("pointing");
  await app.press("that answer");
  await app.comesTo("pointed-at");
  await app.comesIntoSight(words);
  await app.until("the mark", () => app.marked().length > 0);
  expect(app.marked()).toEqual([words]);
  timers.mockRestore();
});
