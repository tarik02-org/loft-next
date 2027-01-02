import { STATUS_TOOL } from "./OwnTool.ts";
import { toAgentsOf } from "./replies.ts";
import { writerOf } from "./Speaker.ts";
import { isSilence } from "./Thread.ts";
import type { AssistantItem, ItemContent } from "./Thread.ts";

/**
 * An agent that was only woken ends its turn with this alone where a person need not be told of it. Nobody but its model
 * ever sees it: it is taken out of what the agent says before that is stored or shown.
 */
export const NOTHING = "<nothing />";
/** By itself in the last line. Models put marks around what they were given in code, and a period behind it. */
const AT_END = /(?:^|\n)[ \t`*_"]*<nothing\s*(?:\/>|>(?:\s*<\/nothing\s*>)?)[. \t`*_"]*\s*$/i;

/** Where the last line begins, if that may still become it. Marks alone may only where nothing stands before them. */
function begunAt(text: string): number | undefined {
  const start = text.lastIndexOf("\n") + 1;
  const line = text
    .slice(start)
    .replace(/^[ \t`*_"]+/, "")
    .toLowerCase();
  const isBegun =
    line === "" ? text.trim() !== "" && start === 0 : "<nothing".startsWith(line) || /^<nothing[\s/]*$/.test(line);
  return isBegun ? start : undefined;
}

/** An answer without it. One that is still being written has nothing of it either, so that it does not come and go. */
export function withoutNothing(answer: AssistantItem, isWhole = true): AssistantItem {
  const { text } = answer;
  if (AT_END.test(text)) {
    const left = text.replace(AT_END, "").trimEnd();
    return { ...answer, text: left, ...(left === "" ? { nothing: true } : {}) };
  }
  const at = isWhole ? undefined : begunAt(text);
  return at === undefined ? answer : { ...answer, text: text.slice(0, at) };
}

export const isNothingToTell = (answer: ItemContent | undefined): boolean =>
  answer?._tag === "Assistant" &&
  answer.nothing === true &&
  answer.error === null &&
  answer.toolCalls.every(({ name }) => name === STATUS_TOOL);

const isAnswer = (content: ItemContent): content is AssistantItem =>
  content._tag === "Assistant" &&
  content.error === null &&
  content.stopped !== true &&
  content.toolCalls.every(({ name }) => name === STATUS_TOOL);

/** Whether it only says how things stand: what was said before that is the answer. */
export const isStatusAlone = (content: AssistantItem): boolean =>
  isAnswer(content) && content.toolCalls.length > 0 && content.text === "" && content.nothing !== true;

/** Whether all that it says is for agents that asked. */
export const isForAgents = (answer: ItemContent | undefined): boolean =>
  answer !== undefined && isAnswer(answer) && toAgentsOf(answer)?.isAll === true;

/**
 * Whether a turn ended with nothing for a person. Who answers an agent at its end may have answered something else before,
 * as that asked only then.
 */
export const hasNothingForPerson = (contents: ReadonlyArray<ItemContent>): boolean => {
  const last = contents.findLast((one) => one._tag === "Assistant" && !isStatusAlone(one));
  return (
    isNothingToTell(last) ||
    (isForAgents(last) && !contents.some((one) => isAnswer(one) && one.text !== "" && !isForAgents(one)))
  );
};

/** Whether it came from what goes on beside the thread, and nobody waits for an answer to it. */
const isBeside = (content: ItemContent): boolean =>
  content._tag === "Wake" ||
  isSilence(content) ||
  (content._tag === "Report" && content.isThread === true) ||
  (content._tag === "User" && ["otherAgent", "plugin"].includes(writerOf(content)));

/** Whether a turn with these items, the first one first, ended with nothing for a person. */
export const endsQuietly = (contents: ReadonlyArray<ItemContent>): boolean => {
  const [first] = contents;
  return (
    first !== undefined &&
    isBeside(first) &&
    contents.every((content) => content._tag !== "User" || isBeside(content)) &&
    hasNothingForPerson(contents)
  );
};
