import * as Thread from "@loft/domain/Thread";
import { STATUS_TOOL } from "@loft/domain/OwnTool";

import { answerIn, sinceMessage } from "../threads/lastWord.ts";

const ENDED = "Your turn has ended without `status`.";
const READ = `${ENDED} What you wrote has been read, so do not write it again. Call \`status\` with the \`state\` alone.`;
const UNSAID = `${ENDED} Nothing that you wrote has reached anyone. Call \`status\` with your whole answer in \`answer\`.`;

/** What is looked at to see how a turn ended: the result of `status` is the last of these, if it did with that. */
export const ENDS_WITH = ["Assistant", "ToolResult", ...Thread.MESSAGE_KINDS] as const;
export const isStatusSaid = (content: Thread.ItemContent): boolean =>
  content._tag === "ToolResult" && content.name === STATUS_TOOL && !content.isError;

/**
 * What to ask an agent whose turn is over, if it did not say how things stand. It is asked once: what it does then counts
 * as done, or as waiting where something of its own goes on.
 */
export const statusToAsk = (items: ReadonlyArray<Thread.Item>): string | undefined => {
  const last = sinceMessage(items);
  const end = last.findLast((content) => !Thread.isNote(content) && content._tag !== "Plugin");
  // One that ends with a result was not ended by the agent, but by the most steps that its profile allows.
  if (end?._tag !== "Assistant" || last.some(isStatusSaid) || last.some(Thread.isStatusAsked)) {
    return undefined;
  }
  const answer = answerIn(last);
  return answer?.nothing === true ? undefined : answer === undefined ? UNSAID : READ;
};
