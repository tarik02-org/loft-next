import { CallId } from "@loft/domain/CallId";
import { expect, it } from "vite-plus/test";

import { makeAnswerBuffer } from "./answerBuffer.ts";
import type { Assistant } from "./said.ts";

type Block = Assistant["message"]["content"][number];
const text = (words: string): Block => ({ type: "text", text: words });
const thinking = (words: string): Block => ({ type: "thinking", thinking: words });
const call = (id: string): Block => ({ type: "tool_use", id, name: "mcp__loft__echo", input: { of: "pears" } });
const line = (uuid: string, answer: string, content: ReadonlyArray<Block>, aborted?: true): Assistant => ({
  type: "assistant",
  uuid,
  message: { id: answer, content },
  ...(aborted === undefined ? {} : { aborted }),
});
const said = (words: string, more: object = {}) => ({
  _tag: "Assistant",
  text: words,
  thinking: "",
  toolCalls: [],
  error: null,
  ...more,
});

it("puts an answer together from its lines, by the name of the last one, once something else comes", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.line(line("1", "a", [thinking("Hm.")]))).toEqual([]);
  expect(buffer.line(line("2", "a", [text("Hello ")]))).toEqual([]);
  expect(buffer.line(line("3", "a", [text("there")]))).toEqual([]);
  expect(buffer.line(line("4", "b", [text("Next")]))).toEqual([
    { uuid: "3", content: said("Hello there", { thinking: "Hm." }) },
  ]);
  expect(buffer.finish()).toEqual([{ uuid: "4", content: said("Next") }]);
  expect(buffer.finish()).toEqual([]);
});

it("is told up to its calls at once, by Loft's names of the tools", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(line("1", "a", [text("Look:")]));
  const toolCalls = [{ callId: "c1", name: "echo", arguments: { of: "pears" } }];
  expect(buffer.line(line("2", "a", [call("c1")]))).toEqual([{ uuid: "2", content: said("Look:", { toolCalls }) }]);
  // Another call of the same answer is one more thing that was said.
  expect(buffer.line(line("3", "a", [call("c2")]))).toMatchObject([{ uuid: "3", content: { text: "" } }]);
  expect(buffer.resultOf(CallId.make("c1"))).toBe("echo");
  expect(buffer.resultOf(CallId.make("c1"))).toBe("");
  expect(buffer.giveUpCalls()).toEqual([{ callId: "c2", name: "echo" }]);
  expect(buffer.giveUpCalls()).toEqual([]);
});

it("shows what comes in beside what was said, and nothing twice", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.partial()).toBeNull();
  buffer.grows({ thinking: "H" });
  buffer.grows({ thinking: "m" });
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm" }));
  buffer.line(line("1", "a", [thinking("Hm.")]));
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm." }));
  buffer.grows({ text: "Hel" });
  expect(buffer.partial()).toEqual(said("Hel", { thinking: "Hm." }));
  buffer.blockEnded();
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm." }));
});

it("shows what the agent says with a call while it is written, and of other calls nothing until they are whole", () => {
  const buffer = makeAnswerBuffer();
  const begins = (name: string) => buffer.blockBegins({ type: "tool_use", id: "c1", name: `mcp__loft__${name}` });
  const shown = (given: object) => said("", { toolCalls: [{ callId: "c1", name: "finish", arguments: given }] });
  begins("finish");
  expect(buffer.partial()).toBeNull();
  buffer.grows({ input: '{"status":"completed","answer":"The ti' });
  expect(buffer.partial()).toEqual(shown({ status: "completed", answer: "The ti" }));
  buffer.grows({ input: "de\\" });
  expect(buffer.partial()).toEqual(shown({ status: "completed", answer: "The tide" }));
  buffer.grows({ input: 'n is high"}' });
  expect(buffer.partial()).toEqual(shown({ status: "completed", answer: "The tide\n is high" }));
  buffer.line(line("1", "a", [call("c1")]));
  expect(buffer.partial()).toBeNull();
  begins("finish");
  buffer.grows({ input: "no JSON" });
  expect(buffer.partial()).toBeNull();
  begins("echo");
  buffer.grows({ input: '{"of":"pe' });
  expect(buffer.partial()).toBeNull();
});

it("forgets what was said in vain as the connection broke", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(line("1", "a", [text("Hel")]));
  buffer.grows({ text: "lo" });
  buffer.beginsAnew();
  expect(buffer.partial()).toBeNull();
  buffer.line(line("2", "b", [text("Hello")]));
  expect(buffer.finish()).toEqual([{ uuid: "2", content: said("Hello") }]);
});

it("keeps what was said of an answer that a person stopped, and nothing of an empty one", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.line(line("1", "a", [text("Hel")], true))).toEqual([
    { uuid: "1", content: said("Hel", { stopped: true }) },
  ]);
  buffer.line(line("2", "b", [text("Once")]));
  expect(buffer.finish(true)).toEqual([{ uuid: "2", content: said("Once", { stopped: true }) }]);
  expect(buffer.line(line("3", "c", [text("")], true))).toEqual([]);
});

it("has a progress update as words of the agent once its call has come, and as a thought until then", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(line("1", "a", [thinking("Hm.")]));
  buffer.line(line("2", "a", [thinking("I look.")]));
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm.I look." }));
  expect(buffer.line(line("3", "a", [call("c1")]))).toMatchObject([
    { uuid: "3", content: { text: "I look.", thinking: "Hm." } },
  ]);
});

/** Thinking that nobody may read. */
const HIDDEN: Block = { type: "other" };
const saying = (id: string): Block => ({ type: "tool_use", id, name: "mcp__loft__say", input: { text: "I look." } });

it.each([
  ["after a thought that came empty", [thinking(""), thinking("I look."), call("c1")], "I look.", ""],
  ["beside text", [text("On"), text("e."), thinking("Hm."), thinking("Two."), call("c1")], "One.\n\nTwo.", "Hm."],
  ["not in a block alone", [thinking("I look."), call("c1")], "", "I look."],
  ["not in one behind text", [thinking("Hm."), text("One."), thinking("Two."), call("c1")], "One.", "Hm.Two."],
  ["not in one behind which more is thought", [thinking("Hm."), thinking("Two."), HIDDEN, call("c1")], "", "Hm.Two."],
  ["not where the agent says it itself", [thinking("Hm."), thinking("I look."), saying("c1")], "", "Hm.I look."],
])("finds a progress update %s", (_, blocks, words, thoughts) => {
  expect(makeAnswerBuffer().line(line("1", "a", blocks))).toMatchObject([
    { content: { text: words, thinking: thoughts } },
  ]);
});
