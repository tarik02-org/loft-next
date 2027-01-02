import { allHere, calls, openApp, user } from "./app.ts";

import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { Citation } from "@loft/domain/Citation";
import { renderMention, withCitations } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import type { AssistantItem } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

// Words of somebody look the same wherever an agent puts them, and are never only what it calls them.

const app = await openApp(["delegated", "decided", "answers", "reported", "asks", "sent", "handed"], (server) => {
  // The person may read all of it, and the agent that writes a link may not.
  server.answer("references.read", ({ threadId, position, path, start, end }) => ({
    reference: { threadId, position, path, start, end, words: "Not for that agent", who: "person", at: 0 },
    place: { _tag: "Text", position },
    nth: 0,
    isWhole: true,
    branchId: null,
  }));
  server.answer("files.states", ({ ids }) =>
    ids.map((id) => ({ id, state: "Here" as const, size: 14, link: null, path: null })),
  );
});
const WORDS = "Take the second database";
const place = (position: number) =>
  fragmentId({ threadId: ThreadId.make("decided"), position, path: "/text", start: 0, end: WORDS.length });
const file = { id: AttachmentId.make("tides"), name: "tides.csv", mimeType: "text/csv", size: 14 };
const at = Date.UTC(2026, 0, 1, 10, 20);
const step = (position: number, title: string, who: "agent" | "person") => ({
  _tag: "Thread" as const,
  id: place(position),
  title,
  who,
  at,
});
const cited: Citation = { id: place(1), words: WORDS, who: "person", at, thread: "Pier", files: [file] };
const link = (id: string) => renderMention({ kind: "message", id, label: "Drop both" });
const saying = (text: string, citations: ReadonlyArray<Citation>): AssistantItem => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
  citations,
});
const quotes = () => allHere("main blockquote").map(({ textContent }) => textContent);
const tip = () => allHere("main blockquote button[aria-description]")[0]?.getAttribute("aria-description");
const row = () => allHere('main [role=button][aria-label="Wrote to another thread: Go on"]')[0];

it("shows in an answer what was said, and takes a link to nowhere for words of the agent", async () => {
  const text = `I go by this:\n\n${link(place(1))}\n\nAnd not by ${link(place(9))}.`;
  app.say("answers", "idle", [user("Go on"), saying(text, [cited])]);
  await app.open("answers");
  await app.sees(WORDS);
  await app.sees("And not by Drop both.");
  expect(quotes()).toHaveLength(1);
  expect(quotes()[0]).toContain("You · Pier");
  expect(quotes()[0]).toContain("tides.csv");
  expect(quotes()[0]).not.toContain("Drop both");
});

it("keeps the quotation and its file in the thread that answered, not under its report", async () => {
  const lines = [{ kind: "message" as const, id: cited.id, label: WORDS, comment: "" }];
  const deleted = fragmentId({ threadId: ThreadId.make("deleted"), position: 3, path: "/text", start: 0, end: 9 });
  const way = [step(1, "Pier", "person"), { ...step(3, "Harbour", "agent"), id: deleted }];
  const chart = { ...file, id: AttachmentId.make("chart"), name: "chart.csv" };
  const along = { citations: [{ ...cited, way }], attachments: [file, chart] };
  app.say("decided", "idle", [
    user("What did we decide?"),
    calls("done", "status", { state: "done", answer: "It is settled" }),
    { _tag: "ToolResult", callId: CallId.make("done"), name: "status", text: "", isError: false, along },
  ]);
  app.say("reported", "running", [
    user("Ask them"),
    {
      _tag: "Report",
      threadId: ThreadId.make("decided"),
      isThread: true,
      title: "Harbour",
      state: "done",
      text: withCitations("It is settled", lines),
      ...along,
    },
  ]);
  await app.open("reported");
  await app.sees("It is settled");
  expect(app.count("chart.csv")).toBe(0);
  expect(app.count("tides.csv")).toBe(0);
  await app.press("Open Harbour");
  await app.sees("What did we decide?");
  expect(app.count("chart.csv")).toBe(1);
  expect(quotes()).toHaveLength(1);
  expect(app.count("tides.csv")).toBe(1);
  expect(quotes()[0]).toContain("You · Pier");
  await app.until("the thread between that is gone", () => tip()?.endsWith("The thread was deleted") === true);
  expect(tip()).toMatch(/^You · Pier\nHanded on: The agent · Harbour, /);
});

it("shows what somebody said of words as theirs, and the words once, within that", async () => {
  const quotedAt = place(3).replace("/text/", "/citations/0/words/");
  const said = { ...step(3, "Pier", "person"), id: quotedAt, comment: "Only after the tide" };
  const own: Citation = { id: place(3), words: "Two things", who: "person", at, thread: "Pier" };
  const quoted: Citation = { ...cited, id: quotedAt, who: "agent", way: [step(1, "Pier", "agent"), said] };
  const lines = [own, quoted].map(({ id, words }) => ({ kind: "message" as const, id, label: words, comment: "" }));
  app.say("handed", "idle", [
    {
      ...user(withCitations("Go on with it", lines)),
      from: "agent",
      by: { threadId: ThreadId.make("sent"), title: "Harbour", isAwaited: false },
      citations: [own, quoted],
    },
  ]);
  await app.open("handed");
  await app.sees("Go on with it");
  app.rowSaying("Go on with it")?.querySelector<HTMLButtonElement>("button[aria-expanded=false]")?.click();
  await app.until("the quotations", () => quotes().length > 0);
  const [outer, inner] = quotes();
  expect(outer).toMatch(/^You · Pier.*Only after the tide.*The agent.*Take the second database/);
  expect(inner).toMatch(/^The agent·.*Take the second database/);
  expect(inner).not.toContain("Only after the tide");
  expect(quotes()).toHaveLength(2);
});

it("shows the file once when the agent shows what its subagent returned", async () => {
  const threadId = ThreadId.make("helper");
  app.know(threadId, { parent: { threadId: ThreadId.make("delegated"), callId: CallId.make("task") } });
  app.say("delegated", "running", [
    user("Get the table"),
    calls("task", "delegate", { title: "helper", task: "Find the tides" }),
    { _tag: "Report", threadId, title: "helper", state: "done", text: "Found the table", attachments: [file] },
    calls("show", "save_attachment", { path: "tides.csv" }),
    {
      _tag: "ToolResult",
      callId: CallId.make("show"),
      name: "save_attachment",
      text: "",
      isError: false,
      attachments: [{ ...file, id: AttachmentId.make("shown") }],
    },
  ]);
  await app.open("delegated");
  await app.sees("Found the table");
  expect(allHere("main li[data-part]").map((item) => item.dataset["part"])).toEqual(["shown"]);
});

it("puts it above a question", async () => {
  const question = { name: "First", question: "For how long?", choices: [], several: false };
  app.say("asks", "running", [user("Go on"), calls("call", "ask_person", {})]);
  app.ask("asks", "call", {
    _tag: "Questions",
    isAwaited: true,
    questions: [{ ...question, along: { citations: [cited], attachments: [file] } }],
  });
  await app.open("asks");
  await app.sees("For how long?");
  const [quote] = allHere("main form blockquote");
  const title = allHere("main form h3").find(({ textContent }) => textContent.includes("For how long?"));
  expect(quote?.textContent).toContain(WORDS);
  expect(title && quote && quote.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("shows it in the call that handed it on, whatever the agent named it by", async () => {
  app.say("sent", "running", [
    user("Tell them"),
    calls("call", "tell_thread", { thread: "loft:thread/decided", message: "Go on", forward: ["Take the…"] }),
    {
      _tag: "ToolResult",
      callId: CallId.make("call"),
      name: "tell_thread",
      text: "Sent",
      isError: false,
      along: { citations: [cited], attachments: [file] },
    },
  ]);
  await app.open("sent");
  await app.until("the work", () => app.buttonsSaying("Wrote to").length > 0);
  app.buttonsSaying("Wrote to")[0]?.click();
  await app.until("the call", () => row() !== undefined);
  row()?.click();
  await app.until("the quotation", () => quotes().length > 0);
  expect(quotes()).toEqual([expect.stringMatching(/You · Pier.*Take the second database.*tides\.csv/)]);
});
