import { beOn, IPHONE } from "./devices.ts";
import { agent, allHere, calls, openApp, user } from "./app.ts";

import type { Ask } from "@loft/domain/Request";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { beforeAll, expect, it } from "vite-plus/test";

// Enter on the keyboard of an iPhone's screen begins a line in each field in which a real one sends, and a button sends.

const KEYBOARD = 336;

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  const cover = beOn(IPHONE);
  app = await openApp(["lines", "capital", "code", "list", "offered", "edited", "asked", "numbered", "forwarded"]);
  cover(KEYBOARD);
});

const field = () => allHere("main [contenteditable=true]")[0];
const lines = () => [...(field()?.children ?? [])].map(({ textContent }) => textContent);
const enter = (on: Element | null | undefined = field(), shiftKey = false) =>
  app.key("Enter", { on: on ?? null, code: "Enter", keyCode: 13, shiftKey });
const sentTo = (name: string) =>
  app.server.asked("threads.send").flatMap(({ threadId, message }) => (threadId === name ? [message.text] : []));
const answersTo = (name: string) =>
  app.server.asked("requests.answer").filter(({ requestId }) => requestId.startsWith(`${name} `));

async function writesIn(name: string, text: string) {
  await app.open(name);
  await app.until("its field", () => app.written() === "");
  app.focusMessage();
  await app.write(text);
}

it("begins a line in a message, which its button sends", async () => {
  await writesIn("lines", "one");
  expect(field()?.getAttribute("enterkeyhint")).toBe("enter");
  enter();
  await app.until("another line", () => lines().length === 2);
  await app.write("two");
  expect(sentTo("lines")).toEqual([]);
  await app.press("Send");
  await app.until("the message", () => sentTo("lines").length > 0);
  expect(sentTo("lines")).toEqual(["one\ntwo"]);
});

it("begins a line also with a capital letter up next, for which the keyboard says Shift", async () => {
  await writesIn("capital", "Done.");
  enter(field(), true);
  await app.until("another line", () => lines().length === 2);
  expect(sentTo("capital")).toEqual([]);
});

it("begins a line in a block of code", async () => {
  await writesIn("code", "```ts");
  enter();
  await app.until("the block", () => field()?.querySelector("pre") !== null);
  enter();
  await app.until("a line in it", () => field()?.querySelector("pre")?.textContent.includes("\n") === true);
  expect(sentTo("code")).toEqual([]);
});

it("goes on in a list until an item is empty", async () => {
  await writesIn("list", "one");
  // SAFETY: the editor writes itself onto its element.
  const { editor } = field() as TiptapEditorHTMLElement;
  editor?.commands.toggleBulletList();
  enter();
  await app.until("another item", () => field()?.querySelectorAll("li").length === 2);
  enter();
  await app.until("a line below the list", () => field()?.querySelector("ul + p") !== null);
  expect(sentTo("list")).toEqual([]);
});

it("takes what is offered", async () => {
  await writesIn("offered", "@capital");
  await app.until("what is offered", () => document.querySelector("[role=listbox] [role=option]") !== null);
  enter();
  await app.until("a mention", () => field()?.querySelector("[data-node-view-wrapper]") !== null);
  expect(lines()).toHaveLength(1);
});

it("begins a line in a message that is written anew", async () => {
  app.say("edited", "idle", [user("First."), agent("Its answer.")]);
  await app.open("edited");
  await app.sees("Its answer.");
  await app.press("Edit from here");
  await app.until("the message in its field", () => app.written() === "First.");
  app.focusMessage();
  enter();
  await app.until("another line", () => lines().length === 2);
  expect(app.server.asked("threads.edit")).toEqual([]);
  await app.write("Second.");
  await app.press("Send");
  await app.until("the message", () => app.server.asked("threads.edit").length > 0);
  expect(app.server.asked("threads.edit")).toMatchObject([{ message: { text: "First.\nSecond." } }]);
});

async function asks(name: string, ask: Ask) {
  app.say(name, "running", [user("Go on"), calls("call", "ask", {})]);
  app.ask(name, "call", ask);
  await app.open(name);
}

it("leaves the line of an answer in words to the browser", async () => {
  await asks("asked", {
    _tag: "Questions",
    isAwaited: true,
    questions: [{ name: "Name", question: "How is it called?", several: false, choices: [] }],
  });
  const words = await app.fill("How is it called?", "Harbor");
  expect(words.getAttribute("enterkeyhint")).toBe("enter");
  expect(enter(words)).toBe(false);
  expect(answersTo("asked")).toEqual([]);
  await app.press("Send");
  await app.until("the answer", () => answersTo("asked").length > 0);
});

it("does not answer a question from the empty message field", async () => {
  await asks("numbered", {
    _tag: "Questions",
    isAwaited: true,
    questions: [
      { name: "Which", question: "Which quay?", several: true, choices: [{ label: "North" }, { label: "South" }] },
    ],
  });
  await app.press("North");
  app.focusMessage();
  enter();
  await app.until("another line", () => lines().length === 2);
  expect(answersTo("numbered")).toEqual([]);
});

const search = () => document.querySelector("[role=dialog] [role=combobox]");
const comment = () => document.querySelector('main [aria-label="Comment on: Its answer."]');

it("chooses where to forward a message, and sends nothing with what is said of it there", async () => {
  app.say("forwarded", "idle", [user("First."), agent("Its answer.")]);
  await app.open("forwarded");
  await app.sees("Its answer.");
  app.server.answer("references.find", ({ threadId }) => ({
    threadId,
    position: 2,
    path: "/text",
    start: 0,
    end: 11,
    words: "Its answer.",
    who: "agent",
    at: 0,
  }));
  await app.touch("More for this message");
  await app.press("Forward…");
  await app.until("the first thread", () => search()?.hasAttribute("aria-activedescendant") === true);
  // A field of one line stays as it is.
  enter(search());
  await app.until("the comment", () => comment() !== null);
  expect(comment()?.getAttribute("enterkeyhint")).toBe("enter");
  enter(comment());
  expect(app.server.asked("threads.send").filter(({ message }) => message.text.includes("Its answer."))).toEqual([]);
});

it("begins a line in the message of a new thread, whose page has the button too", async () => {
  await app.touch("Back");
  await app.until("the threads", () => document.querySelector("h1")?.textContent === "Threads");
  await app.touch("New");
  await app.until("its page", () => document.querySelector("[data-start] [contenteditable=true]") !== null);
  app.focusMessage();
  await app.write("one");
  enter();
  await app.until("another line", () => lines().length === 2);
  expect(app.server.asked("threads.start")).toEqual([]);
  await app.write("two");
  await app.touch("Send");
  await app.until("the thread", () => app.server.asked("threads.start").length > 0);
  expect(app.server.asked("threads.start")).toMatchObject([{ message: { text: "one\ntwo" } }]);
});
