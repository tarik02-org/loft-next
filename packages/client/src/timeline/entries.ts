import type { CallId } from "@loft/domain/CallId";
import type { ModelId } from "@loft/domain/Model";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import { endsQuietly, isNothingToTell } from "@loft/domain/quietEnd";
import { repliesIn, toAgentsOf } from "@loft/domain/replies";
import type * as Thread from "@loft/domain/Thread";
import * as Arr from "effect/Array";

import { makeCallEntries } from "#/timeline/callEntries.ts";
import type { Entry, Shown, Woken } from "#/timeline/entry.ts";
import { TITLES } from "#/timeline/failure.ts";
import { cameTo, choiceLabel, chosenAnew, couldNot, plainHandover } from "#/timeline/handoverWords.ts";
import { outcomeLabel } from "#/timeline/outcomes.ts";
import { leftOf, mailOf } from "#/timeline/mail.ts";
import * as RowId from "#/timeline/rowId.ts";
import { toldBy } from "#/timeline/surroundings.ts";
import type { Around } from "#/timeline/surroundings.ts";
import { rowCallLabel } from "#/timeline/toolLabels.ts";
import { callsIn } from "#/timeline/turnIndex.ts";

export const callIn = (turns: ReadonlyArray<Thread.Turn>) => (id: CallId) => callsIn(turns).latest.get(id);

const labelOf = (call: Thread.ToolCall) => rowCallLabel({ call, status: "done" });
/** Whether another call has begun since that is called just as this one that has ended. */
const isCalledAgain = (
  { callId }: Thread.OutcomeItem,
  before: ReadonlyArray<Thread.Item>,
  callOf: (callId: CallId) => Thread.ToolCall | undefined,
): boolean => {
  const own = callOf(callId);
  const calls = before.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []));
  const at = calls.findIndex((call) => call.callId === callId);
  return own !== undefined && at !== -1 && calls.slice(at + 1).some((call) => labelOf(call) === labelOf(own));
};

/** What was done says at whose word it was. */
const askedForBy = (entry: Entry, askedBy: ReadonlyArray<string>): Entry =>
  entry._tag === "Work" && entry.work.content._tag === "Call" ? { ...entry, work: { ...entry.work, askedBy } } : entry;

/** An answer of the agent. Without an item, it is still being written. */
const answerOf = (
  entriesOf: ReturnType<typeof makeCallEntries>,
  id: string,
  at: number,
  content: Thread.AssistantItem,
  item: Thread.ItemHead | undefined,
  goesOn: boolean,
  told: ReadonlyArray<string>,
): ReadonlyArray<Entry> => {
  const entries: Array<Entry> = [];
  if (content.thinking.trim() !== "") {
    const isThinking = item === undefined && content.text === "" && content.toolCalls.length === 0;
    entries.push({
      _tag: "Work",
      work: {
        id: RowId.part(id, "thought"),
        at,
        status: isThinking ? "running" : "done",
        item,
        content: { _tag: "Thought", text: content.thinking },
      },
    });
  }
  const left = leftOf(content, told);
  // Of a tag that is being written there is nothing to see.
  const isBegun = item !== undefined || repliesIn(content.text, false).length > 0;
  if (left !== undefined && left.text.trim() !== "" && isBegun) {
    entries.push({
      _tag: "Message",
      id: RowId.part(id, "text"),
      at,
      ...left,
      streaming: item === undefined,
      isSaid: content.toolCalls.some(({ name }) => name !== STATUS_TOOL),
      item,
      goesOn,
    });
  }
  if (item !== undefined) {
    entries.push(...content.toolCalls.flatMap((call, index) => entriesOf(call, index, item, at)));
  }
  if (content.error !== null && item !== undefined) {
    entries.push({
      _tag: "Error",
      id: RowId.part(id, "error"),
      at,
      title: TITLES.Assistant,
      text: content.error,
      item,
    });
  }
  return entries;
};

/** Has the errors at the end, which are tries of one request, and what goes on instead, be one line. */
function quieten(entries: Array<Entry>, insteadOf: ModelId): void {
  const end = entries.findLastIndex(({ _tag }) => _tag === "Error") + 1;
  const start = entries.findLastIndex(({ _tag }, index) => index < end && _tag !== "Error") + 1;
  const error = entries[end - 1];
  if (error?._tag !== "Error") {
    return;
  }
  const { id, at, text, item } = error;
  const next = entries[end];
  const isChoice = next?._tag === "Note" && next.item.content._tag === "Choice";
  const reason = couldNot(insteadOf, item.content, text);
  const choice = isChoice && next.choice !== undefined ? [reason, " · ", ...next.choice] : undefined;
  const label = choice === undefined ? reason : choiceLabel(choice);
  entries.splice(start, end - start + (isChoice ? 1 : 0), { _tag: "Note", id, at, label, text, item, choice });
}

/** A turn's items as entries. `live` is there for the one that goes on. */
export function shownTurn(
  { first, state, startedAt, endedAt, usage, isShared, askedBy: askers, items, files, compared }: Thread.Turn,
  around: Around,
  live: Thread.Live | undefined,
  callOf: (callId: CallId) => Thread.ToolCall | undefined,
): Shown {
  const entriesOf = makeCallEntries(items, around, live);
  const toldAt = (at: number | typeof RowId.LIVE, content: Thread.AssistantItem) =>
    (toAgentsOf(content)?.names ?? []).filter((name) => around.told.includes(toldBy(at, name)));
  const names = askers && Arr.dedupe(askers.map(({ name }) => name));
  const isQuiet = state === "done" && items[0]?.position === first && endsQuietly(items.map(({ content }) => content));

  const entries: Array<Entry> = [];
  let prompt: Thread.ItemHead | undefined;
  let woken: ReadonlyArray<Woken> = [];
  /** Whether the item before is an answer that no call followed. */
  let previous = around.previous;
  let isSaying = false;
  for (const [offset, item] of items.entries()) {
    const { position, createdAt: at, content } = item;
    const goesOn: boolean = isSaying;
    isSaying = content._tag === "Assistant" && content.toolCalls.every(({ name }) => name === STATUS_TOOL);
    const id = RowId.item(position);
    const isFirst = position === first;
    const note = (label: string, text?: string, folds = false) => {
      entries.push({ _tag: "Note", id, at, label, text, item, folds });
    };
    switch (content._tag) {
      case "User":
        if (content.asksStatus === true) {
          // It is between Loft and the agent. What was said before it stays the answer.
          isSaying = goesOn;
          break;
        }
        if (isFirst) {
          prompt = item;
        } else {
          entries.push({
            _tag: "Steer",
            id,
            at,
            message: item,
            mail: mailOf(item, around.answering, live, at, around.waits),
          });
        }
        break;
      case "Wake": {
        const all = content.happenings.map((happening, index) => ({
          id: RowId.happening(position, index),
          at,
          happening,
          item,
          index,
        }));
        if (isFirst) {
          woken = all;
        } else {
          entries.push(...all.map((one): Entry => ({ _tag: "Woken", woken: one })));
        }
        break;
      }
      case "Report": {
        const isShown = entries.some(
          (entry) => entry._tag === "Subagent" && entry.subagent.threadId === content.threadId,
        );
        const said = entries.at(-1);
        if (!isShown) {
          entries.push({ _tag: "Report", id, at, report: content });
        } else if (goesOn && said?._tag === "Message") {
          entries.splice(-1, 1, { ...said, isRest: true });
        }
        break;
      }
      case "Outcome":
        if (content.name === STATUS_TOOL) {
          // What was said until it was cut off stands above.
          break;
        }
        // The call has it itself, further up. Here it would be read as what the later one came to.
        if (content.state === "silent" || !isCalledAgain(content, items.slice(0, offset), callOf)) {
          note(outcomeLabel(content, callOf(content.callId)), undefined, isQuiet && content.state === "silent");
        }
        if (content.attachments !== undefined) {
          entries.push({ _tag: "Files", id: RowId.part(id, "files"), along: { attachments: content.attachments } });
        }
        if (content.cards !== undefined) {
          entries.push({ _tag: "Cards", id: RowId.part(id, "cards"), cards: content.cards });
        }
        break;
      case "Assistant": {
        // Some harnesses record an attempt while they are still trying to continue.
        const before = items[offset - 1]?.content;
        const next = items[offset + 1]?.content;
        const isAttempt =
          content.error !== null && content.text === "" && content.thinking === "" && content.toolCalls.length === 0;
        const continues = next === undefined ? live !== undefined : next._tag === "Assistant" && next.error === null;
        if (before?._tag === "Restart" && before.after === "failed" && isAttempt && continues) {
          isSaying = false;
          break;
        }
        entries.push(...answerOf(entriesOf, id, at, content, item, goesOn, toldAt(position, content)));
        break;
      }
      case "ToolResult":
        if (content.attachments !== undefined) {
          entries.push({ _tag: "Files", id: RowId.part(id, "files"), along: { attachments: content.attachments } });
        } else if (content.name === STATUS_TOOL && content.along !== undefined) {
          entries.push({ _tag: "Files", id: RowId.part(id, "files"), along: content.along });
        }
        if (content.cards !== undefined) {
          entries.push({ _tag: "Cards", id: RowId.part(id, "cards"), cards: content.cards });
        }
        break;
      case "Restart":
        // The note before it says what goes on.
        if (content.insteadOf !== undefined) {
          break;
        }
        note(
          content.after === undefined
            ? "Loft's server stopped, and Loft asked the agent to continue"
            : content.after === "transient"
              ? "Loft tried the same model again"
              : "You asked the agent to continue",
        );
        break;
      case "Compaction":
        note("Context compacted", content.summary);
        break;
      case "Instructions":
        note(
          content.cleared ? "Instructions cleared" : "Instructions updated",
          content.text === "" ? undefined : content.text,
        );
        break;
      case "Handover":
        note([plainHandover(content), ...cameTo(content)].join(" · "));
        break;
      case "Failure":
        if (content.goesOn) {
          break;
        }
        entries.push({
          _tag: "Error",
          id: RowId.part(id, "error"),
          at,
          title: TITLES.Failure,
          text: content.text,
          item,
        });
        break;
      case "Plugin":
        entries.push({ _tag: "Plugin", id, at, item, content });
        break;
      case "Choice": {
        const before = entries.at(-1);
        const from =
          typeof previous === "object" && previous.model === around.insteadOf
            ? previous
            : (around.insteadOf ?? previous);
        previous = content;
        if (before?._tag === "Note" && before.item.content._tag === "Handover" && before.choice === undefined) {
          const handoff = before.item.content;
          const choice = chosenAnew(content, from, around.models, handoff);
          const label = [choiceLabel(choice), ...cameTo(handoff)].join(" · ");
          entries.splice(-1, 1, { ...before, label, choice });
        } else {
          const choice = chosenAnew(content, from, around.models);
          entries.push({ _tag: "Note", id, at, item, label: choiceLabel(choice), text: undefined, choice });
        }
        break;
      }
      case "Environment":
        break;
    }
  }
  if (around.insteadOf !== undefined) {
    quieten(entries, around.insteadOf);
  }
  const last = items.at(-1)?.createdAt ?? startedAt;
  const answer = items.findLast(({ content }) => content._tag === "Assistant");
  if (live !== undefined && live.partial !== null) {
    const told = toldAt(RowId.LIVE, live.partial);
    entries.push(...answerOf(entriesOf, RowId.LIVE, last, live.partial, undefined, isSaying, told));
  }
  return {
    first,
    at: startedAt,
    files,
    compared,
    prompt,
    mail: prompt && mailOf(prompt, around.answering, live, last, around.waits),
    woken,
    entries: names === undefined ? entries : entries.map((entry) => askedForBy(entry, names)),
    askedBy: names,
    isWorking: live !== undefined,
    isStopped: state === "stopped",
    quietAt: isQuiet ? answer?.position : undefined,
    saidNothing: state === "done" && isNothingToTell(answer?.content),
    endedAt: endedAt ?? last,
    spent: { first, usage, isShared },
  };
}
