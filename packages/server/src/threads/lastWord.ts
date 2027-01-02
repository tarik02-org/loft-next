import { labelOf } from "@loft/domain/Citation";
import type { Along, Citation } from "@loft/domain/Citation";
import { mentionsIn } from "@loft/domain/Mention";
import { STATUS_TOOL, ownCall } from "@loft/domain/OwnTool";
import { isNothingToTell, isStatusAlone } from "@loft/domain/quietEnd";
import { agentName, answerIn as addressedIn, withoutAnswers } from "@loft/domain/replies";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import type { History } from "../history/History.ts";
import type { Telling } from "../history/told.ts";
import type { HandedOn } from "./Forwards.ts";

/** For an agent that asked, where it has nothing. */
const NOTHING_TOLD = "It had nothing to tell.";
const NOT_ANSWERED = { state: "stopped", text: "It was stopped before it answered." } as const;

interface LastWord {
  readonly state: Thread.ReportState;
  readonly text: string;
  /** What it quotes and hands on. */
  readonly handed?: HandedOn;
}

const handedIn = (within: ReadonlyArray<Citation> = [], along: Along = {}): { readonly handed?: HandedOn } => {
  const { citations = [], captures = [], attachments = [] } = along;
  // It may hand on what its text quotes too: that has its place there, and its files once.
  const apart = within.filter(({ id }) => !citations.some((one) => one.id === id));
  const files = [...attachments, ...apart.flatMap((one) => one.files ?? [])];
  return within.length + citations.length + captures.length + files.length === 0
    ? {}
    : {
        handed: {
          // What it quotes within its text has its place there.
          lines: citations
            .filter(({ id }) => !within.some((one) => one.id === id))
            .map(({ id, words, files: came = [] }) => ({
              kind: "message",
              id,
              label: labelOf(words === "" ? came.map(({ name }) => name).join(", ") : words),
              comment: "",
            })),
          citations: [...apart, ...citations],
          captures,
          attachments: files,
        },
      };
};

/**
 * The items as somebody with limits is told them, from which the last word can still be read: told is not what a call was
 * given, and that is how it ended.
 */
const asTold = (items: ReadonlyArray<Thread.Item>, told: ReadonlyArray<Thread.Item>): ReadonlyArray<Thread.Item> => {
  const calls = new Map(
    items.flatMap(({ position, content }) =>
      content._tag === "Assistant" ? [[position, content.toolCalls] as const] : [],
    ),
  );
  return told.map((item) =>
    item.content._tag === "Assistant"
      ? { ...item, content: { ...item.content, toolCalls: calls.get(item.position) ?? [] } }
      : item,
  );
};

/** Whether an agent goes on after it with what it had, as after a restart. */
const goesOnAfter = (content: Thread.ItemContent) => content._tag === "Restart" || Thread.isStatusAsked(content);

/** All since something was said to the agent last. */
export const sinceMessage = (items: ReadonlyArray<Thread.Item>): ReadonlyArray<Thread.ItemContent> =>
  items
    .slice(items.findLastIndex(({ content }) => Thread.isMessage(content) && !goesOnAfter(content)) + 1)
    .map(({ content }) => content);

/** The same, and no more than that, for a thread that may be long. */
export const itemsSinceMessage = Effect.fnUntraced(function* (
  history: Pick<History["Service"], "itemsAfter" | "itemsBefore">,
  id: Thread.ThreadId,
) {
  // Two, as Loft asks no more than once how things stand.
  const last = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, {
    kinds: ["User", "Wake", "Report", "Outcome"],
    most: 2,
  });
  const message = last.findLast(({ content }) => !goesOnAfter(content));
  return yield* history.itemsAfter(id, message?.position ?? 0);
});

/** The last words that were an answer, with a call that ends the turn or with none. What was said between calls is none. */
export const answerIn = (contents: ReadonlyArray<Thread.ItemContent>): Thread.AssistantItem | undefined =>
  contents.findLast(
    (content): content is Thread.AssistantItem =>
      content._tag === "Assistant" &&
      content.error === null &&
      (content.text.trim() !== "" || content.nothing === true) &&
      content.toolCalls.every(({ name }) => name === STATUS_TOOL),
  );

/** What the agent of a thread ended its work with, by `status`, since something was said to it last. */
export function finishedIn(items: ReadonlyArray<Thread.Item>): LastWord | undefined {
  const last = sinceMessage(items);
  const taken = new Map(
    last.flatMap((content) =>
      content._tag === "ToolResult" && content.name === STATUS_TOOL && !content.isError
        ? [[content.callId, content.along] as const]
        : [],
    ),
  );
  for (const [index, content] of [...last.entries()].toReversed()) {
    const calls = content._tag === "Assistant" ? content.toolCalls.filter(({ callId }) => taken.has(callId)) : [];
    const ended = calls.at(-1);
    const call = ended === undefined ? undefined : ownCall(ended.name, ended.arguments);
    if (content._tag === "Assistant" && ended !== undefined && call?.tool === "status") {
      const { state } = call.given;
      const answer = answerIn(last.slice(0, index + 1));
      return state === "waiting"
        ? undefined
        : {
            state,
            text: answer === undefined || answer.nothing === true ? NOTHING_TOLD : answer.text,
            ...handedIn(answer?.citations, taken.get(ended.callId)),
          };
    }
  }
  return undefined;
}

/** Whether it has no words of the agent, but only how things stand. */
const isOfStatus = (content: Thread.ItemContent): boolean =>
  Thread.isStatusAsked(content) ||
  (content._tag === "Assistant" && isStatusAlone(content)) ||
  (content._tag === "ToolResult" && content.name === STATUS_TOOL && !content.isError);

/** The last item of these kinds, but for what is only about how things stand. */
export const lastSaidOf = (
  history: Pick<History["Service"], "itemsBefore">,
  id: Thread.ThreadId,
  kinds: ReadonlyArray<Thread.ItemContent["_tag"]>,
) =>
  Effect.map(history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds, most: 4 }), (found) =>
    found.findLast(({ content }) => !isOfStatus(content)),
  );

/** What the agent of a thread said last, or why it said nothing, once its turn is over. */
export function lastWordOf(items: ReadonlyArray<Thread.Item>, failed: boolean): LastWord {
  // What Loft itself or a plugin says there, such as another model, is no word of its agent.
  const last = items
    .map(({ content }) => content)
    .findLast((content) => !Thread.isNote(content) && content._tag !== "Plugin" && !isOfStatus(content));
  if (failed) {
    const end = items.at(-1)?.content;
    if (end?._tag === "Failure" && end.isFailover) {
      return { state: "failed", text: end.text };
    }
    const error = last?._tag === "Assistant" ? last.error : null;
    return { state: "failed", text: error ?? "It failed before it could answer." };
  }
  const finished = finishedIn(items);
  if (finished !== undefined) {
    return finished;
  }
  if (isNothingToTell(last)) {
    return { state: "done", text: NOTHING_TOLD };
  }
  const isAnswer = last?._tag === "Assistant" && last.toolCalls.every(({ name }) => name === STATUS_TOOL);
  return isAnswer && last.error === null && last.text !== ""
    ? { state: "done", text: last.text, ...handedIn(last.citations) }
    : NOT_ANSWERED;
}

const idsIn = (text: string) => new Set(mentionsIn(text).map(({ id }) => id));

/** Of what is quoted, only what these words quote: the rest of it was said to others. */
const quotedIn = (text: string, citations: ReadonlyArray<Citation> = []) => {
  const ids = idsIn(text);
  return citations.filter(({ id }) => ids.has(id));
};

/** What the agent told another one that asked, since a position; nothing if it addressed no words to it. */
export function answerTo(
  items: ReadonlyArray<Thread.Item>,
  asker: Thread.ThreadId,
  since: number,
): LastWord | undefined {
  const said = items.flatMap(({ position, content }) =>
    position > since && content._tag === "Assistant" ? [content] : [],
  );
  const last = said.at(-1);
  const answers = said.flatMap((content) => {
    const isCutOff = content.stopped === true || content.error !== null;
    // An agent that goes on after that says it anew.
    const text = isCutOff && content !== last ? "" : addressedIn(content.text, agentName(asker), { isCutOff });
    return text === "" ? [] : [{ text, citations: quotedIn(text, content.citations) }];
  });
  return answers.length === 0
    ? undefined
    : {
        state: "done",
        text: answers.map(({ text }) => text).join("\n\n"),
        ...handedIn(answers.flatMap(({ citations }) => citations)),
      };
}

/** What one who asked gets of a last word that is not, or not wholly, told to them: nothing of what it told others. */
export function wordFor(word: LastWord, asker: Thread.ThreadId, isStopped: boolean): LastWord {
  const own = addressedIn(word.text, agentName(asker));
  if (own !== "" && isStopped) {
    return NOT_ANSWERED;
  }
  const text = own === "" ? withoutAnswers(word.text) : own;
  if (text === word.text) {
    return word;
  }

  const { handed } = word;
  const kept = idsIn(text);
  const gone = new Set([...idsIn(word.text)].filter((id) => !kept.has(id)));
  const files = new Set(handed?.citations.flatMap(({ id, files: of = [] }) => (gone.has(id) ? of : [])));
  return {
    state: word.state,
    text: text === "" ? NOTHING_TOLD : text,
    ...(handed && {
      handed: {
        ...handed,
        citations: handed.citations.filter(({ id }) => !gone.has(id)),
        attachments: handed.attachments.filter((file) => !files.has(file)),
      },
    }),
  };
}

export const lastAnswer = Effect.fnUntraced(function* (
  history: History["Service"],
  thread: Thread.Thread,
  tell: Telling,
) {
  const items = yield* history.itemsAfter(thread.id, 0);
  return lastWordOf(asTold(items, yield* tell(items)), thread.state === "failed");
});
