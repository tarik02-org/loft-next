import { asAgentWrites } from "@loft/domain/messageTags";
import { ModelId } from "@loft/domain/Model";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import * as Schema from "effect/Schema";

import { readMessage } from "./demoReading.ts";

const COMMAND = /^(?:@(?<at>[a-z0-9-]+)\s+)?\$\s*(?<command>.+)$/s;

const THEN = "\nthen ";
/** Before one more call of the same step. */
const AND = "\nand ";
/** What it thinks before the rest of a step. */
const THOUGHT = /^~ (?<thought>[^\n]+)\n?(?<rest>.*)$/s;
const TOOL = /^! (?<name>[\w-]+) (?<arguments>\{.*\})$/s;
const decodeArguments = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

const firstText = (content: string | ReadonlyArray<{ readonly type: string }>): string => {
  const [first] = typeof content === "string" ? [] : content;
  return typeof content === "string" ? content : first !== undefined && "text" in first ? String(first.text) : "";
};

export const DEMO = ModelId.make("demo/echo");

const END = 40;
/** How a tool is found that waits. */
const SEARCH = "tool_search";
/** With which it ends its turn. */
const STATUS = "status";
/** How it is asked for that alone. */
const READ = "What you wrote has been read";
/** The words that whoever wrote last, other than Loft of itself, wants to hear alone each time. */
const mumWords = (messages: Parameters<FauxResponseFactory>[0]["messages"]): string | undefined => {
  const last = messages
    .flatMap(({ role, content }) => (role === "user" ? [firstText(content)] : []))
    .findLast((text) => !text.startsWith("<note>"));
  return last?.startsWith("== ") === true ? last.slice(3) : undefined;
};

/**
 * A model without a model, to try the app at no cost: `$ ls` or `@nimbus $ ls` runs the command, each line `& task`
 * gives the task to a subagent, `! name {json}` calls any tool, which it finds first if that is not listed, a line `and ! name {json}` below it one more in the same step, a line `then ! name {json}` one more after that, `?` is answered with all messages that the model is given, `end?` with the end of what the last tool answered, `images?` with how many it
 * sees, `effort?` with how hard it is to think, `refuse?` with an error, `= words` with these words alone, and anything else with itself. A line `~ words` before any of these it thinks first. The note of what woke it may be `= words` or a tool too.
 * Where it has `status`, it gives its answers with that, but not with `= words`, after which it says only how things stand once it is asked; behind `== words` it does so not even when it is asked. If it is told that the work is not done, it says that it waits.
 */
export function demoProvider(window: number, tokensPerSecond: number) {
  /** What the answer that is made now begins with. */
  let thought: string | undefined;
  const thinking = (...[context, options]: Parameters<FauxResponseFactory>): AssistantMessage => {
    // One response is taken per request, so each queues the next.
    faux.appendResponses([thinking]);
    const message = answer(context, options);
    return thought === undefined ? message : { ...message, content: [fauxThinking(thought), ...message.content] };
  };
  const answer = (
    context: Parameters<FauxResponseFactory>[0],
    options: Parameters<FauxResponseFactory>[1],
  ): AssistantMessage => {
    thought = undefined;
    const last = context.messages.findLast((message) => message.role === "user" || message.role === "toolResult");
    const saidAt = context.messages.findLastIndex(({ role }) => role === "user");
    const said = context.messages[saidAt];
    const parts = typeof said?.content === "string" ? [] : (said?.content ?? []);
    // Later texts are notes on images.
    const [first] = parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
    const {
      text: whole,
      files,
      captures,
      place,
      woken,
      notes,
    } = readMessage(typeof said?.content === "string" ? said.content : (first ?? ""));
    const listed = new Set(
      context.messages.flatMap((message) =>
        message.role === "system" ? (message.toolsAdded ?? []).map(({ name }) => name) : [],
      ),
    );
    const hasStatus = listed.has(STATUS);
    const mum = mumWords(context.messages);
    const finishes = hasStatus && mum === undefined;
    const answered = (words: string) =>
      finishes
        ? fauxAssistantMessage([fauxToolCall(STATUS, { state: "done", answer: words })], {
            stopReason: "toolUse",
          })
        : fauxAssistantMessage(words);
    /** Whoever wrote it somewhere else hears of it there. */
    const say = (words: string) => (place === undefined ? words : asAgentWrites("reply", words, { to: place }));
    const isSearchAsked = whole.includes(`! ${SEARCH} `);
    // A step behind `then ` comes after the results of those above it. To find its tool is a part of it.
    const done = context.messages
      .slice(saidAt + 1)
      .filter(
        (message) =>
          message.role === "assistant" &&
          message.content.some((part) => part.type === "toolCall" && (isSearchAsked || part.name !== SEARCH)),
      ).length;
    // What woke it has no words of its own, but may have a tool in its note.
    const asked = whole === "" ? (notes.find((note) => note.startsWith("! ")) ?? "") : whole;
    const step = asked.split(THEN)[done];
    if (last?.role === "toolResult" && last.toolName === STATUS) {
      return fauxAssistantMessage([fauxToolCall(STATUS, { state: "waiting" })], { stopReason: "toolUse" });
    }
    if (last?.role === "toolResult" && (step === undefined || last.isError)) {
      return answered(say(last.isError ? "The command failed." : "Done. The output is above."));
    }
    const written = step ?? whole;
    const thinks = THOUGHT.exec(written)?.groups;
    thought = thinks?.["thought"];
    const text = thinks?.["rest"] ?? written;
    if (text === "" && woken.length > 0) {
      const wanted = notes.find((note) => note.startsWith("= "))?.slice(2);
      return wanted !== undefined ? fauxAssistantMessage(wanted) : answered(`This woke me: ${woken.join(", ")}`);
    }
    if (text.startsWith("<conversation>") || text.startsWith("<record>")) {
      return fauxAssistantMessage("A demo says little, and this is the summary of it.");
    }
    if (finishes && text.includes(READ)) {
      return fauxAssistantMessage([fauxToolCall(STATUS, { state: "done" })], { stopReason: "toolUse" });
    }
    const alone = mum ?? (text.startsWith("= ") ? text.slice(2) : undefined);
    if (alone !== undefined) {
      return fauxAssistantMessage(alone);
    }
    if (text === "?") {
      const messages = context.messages.flatMap(({ role, content }) => (role === "user" ? [firstText(content)] : []));
      return answered(`I know: ${messages.join(" | ")}`);
    }
    if (text === "end?") {
      const result = context.messages.findLast(({ role }) => role === "toolResult");
      const words = typeof result?.content === "string" ? [] : (result?.content ?? []);
      const output = words.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
      return answered(`It ended with: ${output.slice(-END)}`);
    }
    if (text === "images?") {
      const images = context.messages.flatMap(({ content }) =>
        typeof content === "string" ? [] : content.filter(({ type }) => type === "image"),
      );
      return answered(`I see: ${images.length}`);
    }
    if (text === "effort?") {
      return answered(`I think: ${options?.reasoning ?? "as usual"}`);
    }
    if (text === "refuse?") {
      return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Not today" });
    }
    const tasks = text.split("\n").flatMap((line) => (line.startsWith("& ") ? [line.slice(2)] : []));
    if (tasks.length > 0) {
      return fauxAssistantMessage(
        tasks.map((task) => fauxToolCall("delegate", { title: task.slice(0, 40), task })),
        { stopReason: "toolUse" },
      );
    }
    const several = text.split(AND).flatMap((line) => {
      const { name, arguments: given } = TOOL.exec(line.trim())?.groups ?? {};
      return name === undefined ? [] : [fauxToolCall(name, decodeArguments(given))];
    });
    if (several.length > 1) {
      return fauxAssistantMessage(several, { stopReason: "toolUse" });
    }
    const tool = TOOL.exec(text.trim())?.groups;
    if (tool !== undefined) {
      const { name = "" } = tool;
      // One that waits is not there before it was found.
      const isToFind =
        !listed.has(name) && listed.has(SEARCH) && !(last?.role === "toolResult" && last.toolName === SEARCH);
      return fauxAssistantMessage(
        [isToFind ? fauxToolCall(SEARCH, { query: name }) : fauxToolCall(name, decodeArguments(tool["arguments"]))],
        { stopReason: "toolUse" },
      );
    }
    const command = COMMAND.exec(text.trim())?.groups;
    if (command === undefined) {
      const images = parts.filter((part) => part.type === "image").length;
      const seen = files.length === 0 ? "" : `\n\nWith ${files.join(", ")}; I see ${images} of them as images.`;
      const taken = captures.map((title) => `\n\nWith a capture of ${title}.`).join("");
      const told = woken.length === 0 ? "" : `\n\nMeanwhile: ${woken.join(", ")}.`;
      return answered(say(`You said: **${text}**${taken}${seen}${told}\n\nTry \`$ uname -a\` to run a command.`));
    }
    const at = command["at"] === undefined ? {} : { at: command["at"] };
    return fauxAssistantMessage(
      [fauxText(say("Running it.")), fauxToolCall("bash", { command: command["command"] ?? "", ...at })],
      { stopReason: "toolUse" },
    );
  };
  const faux = fauxProvider({
    provider: "demo",
    models: [{ id: "echo", name: "Echo", contextWindow: window }],
    tokensPerSecond,
  });
  faux.setResponses([thinking]);
  return { provider: faux.provider, model: faux.getModel() };
}
