import { PHONE, sizePage } from "./page.ts";
import { agent, allHere, oneHere, openApp, user } from "./app.ts";

import { citedBelow } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const question = "When is high water?";
const answer = "At noon today.";
const reference = (threadId: ThreadId, position: number) => {
  const words = position === 1 ? question : answer;
  return {
    threadId,
    position,
    path: "/text",
    words,
    start: 0,
    end: words.length,
    who: position === 1 ? "person" : "agent",
    at: 0,
  } as const;
};

const app = await openApp(["tides", "harbour", "pier"], (server) => {
  server.answer("references.find", ({ threadId, place }) => reference(threadId, place.position));
  server.answer("references.read", ({ threadId, position }) => ({
    reference: reference(threadId, position),
    place: { _tag: "Text", position },
    nth: 0,
    isWhole: true,
    branchId: null,
  }));
});

const SEARCH = "Find a thread or a project";
const choices = () => allHere("[role=dialog] [role=option]").map(({ textContent }) => textContent);
/** Whether the person writes what they say of these words next. */
const isSayingOf = (words: string) =>
  oneHere(`main [aria-label="Comment on: ${words}"]`)?.contains(document.activeElement) === true;

it("adds the messages of several threads to what is written in another one, and sends all of it once the person does", async () => {
  await app.open("pier");
  await app.write("What do you say?");
  for (const [thread, words] of [
    ["tides", question],
    ["harbour", answer],
  ] as const) {
    app.say(thread, "idle", [user(question), agent(answer)]);
    await app.open(thread);
    await app.sees(answer);
    const action = (label: string) =>
      app.rowSaying(words)?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    const reply = action("Reply");
    const forward = action("Forward…");
    expect(reply).toBeTruthy();
    expect(forward).toBeTruthy();
    flushSync(() => reply?.click());
    await app.until("the comment on the whole message", () => oneHere(`[aria-label="Comment on: ${words}"]`) !== null);
    flushSync(() => forward?.click());
    await app.until("the search", () => document.activeElement?.getAttribute("aria-label") === SEARCH);
    expect(choices().every((one) => !one.startsWith(thread))).toBe(true);
    await app.fill(SEARCH, "pier");
    await app.until("what was found", () => choices()[0]?.startsWith("pier") === true);
    app.key("Enter");
    await app.comesTo("pier");
    await app.until("the quote, with room for a comment", () => isSayingOf(words));
  }
  expect(app.server.asked("threads.send")).toEqual([]);
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length === 1);
  const { threadId, message } = app.server.asked("threads.send")[0] ?? {};
  const { body, citations } = citedBelow(message?.text ?? "");
  expect([threadId, body]).toEqual(["pier", "What do you say?"]);
  expect(citations.map(({ id, label }) => [id, label])).toEqual([
    [fragmentId(reference(ThreadId.make("tides"), 1)), question],
    [fragmentId(reference(ThreadId.make("harbour"), 2)), answer],
  ]);
});

it("begins a thread in a project with what is forwarded", async () => {
  app.moveUnder("harbour", "pier");
  await app.open("tides");
  await app.press("Forward…");
  await app.until("the projects", () => allHere('[role=group][aria-label="New thread in"] [role=option]').length > 0);
  flushSync(() => allHere('[role=group][aria-label="New thread in"] [role=option]')[0]?.click());
  await app.sees("What else?");
  await app.until("the quote", () => isSayingOf(answer));
  expect(app.server.asked("threads.start")).toEqual([]);
});

it("takes the choice back with Escape, and goes on from the button that was pressed", async () => {
  await app.open("tides");
  // The page that was opened takes the focus once it is in sight.
  await app.until("the field", () => document.activeElement?.getAttribute("aria-label") === "Message");
  const button = await app.button("Forward…");
  button.focus();
  flushSync(() => {
    button.click();
  });
  await app.until("the search", () => document.activeElement?.getAttribute("aria-label") === SEARCH);
  app.key("Escape");
  await app.until("no list", () => !app.asksSomething());
  expect(document.activeElement).toBe(button);
});

it("focuses the message during a tap on Cite on a phone and keeps focus as the menu closes", async () => {
  sizePage(PHONE);
  app.say("pier", "idle", [user(question), agent(answer)]);
  await app.open("pier");
  await app.sees(answer);
  await app.press("More for this message");
  const cite = await app.button("Cite");
  cite.focus();
  app.server.withhold("references.find");
  const field = oneHere('main [aria-label="Message"]');
  expect(field).toBeTruthy();

  flushSync(() => {
    cite.click();
    expect(document.activeElement === field).toBe(true);
  });

  await app.until("the menu to close", () => oneHere('[role="menu"]') === null);
  expect(document.activeElement === field).toBe(true);

  app.server.giveNow("references.find");
  await app.until("the comment on the answer", () => oneHere(`[aria-label="Comment on: ${answer}"]`) !== null);
});
