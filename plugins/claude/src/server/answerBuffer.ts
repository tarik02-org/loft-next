import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse } from "partial-json";

import { ownName } from "./isolation.ts";
import type { Assistant, Streamed } from "./said.ts";

/** In the order in which the model wrote them. */
type Block = Exclude<Assistant["message"]["content"][number], { readonly type: "tool_use" }>;

/** What was said and is not told yet. */
interface Unfinished {
  /** The API's ID of the answer, whose parts come one by one. */
  readonly answerId: string;
  readonly uuid: string;
  readonly blocks: ReadonlyArray<Block>;
}
/** All of an answer up to its next calls, which is one thing that was said, by the name of its last line. */
interface Finished {
  readonly uuid: string;
  readonly content: Thread.AssistantItem;
}

type Begun = Extract<Streamed["event"], { readonly type: "content_block_start" }>["content_block"];

interface Coming {
  readonly text: string;
  readonly thinking: string;
  /** Of a call with which the agent speaks: what it says there is read while it is written, as any other words. */
  readonly call?: Pick<Thread.ToolCall, "callId" | "name">;
  /** The arguments of that call, as JSON without its end. */
  readonly input: string;
}
const NOTHING: Coming = { text: "", thinking: "", input: "" };

/** With these calls the agent speaks itself, and a note before one would say the same once more. */
const SPEAKS: ReadonlySet<string> = new Set(["say", "status"]);

/** What a piece adds to it. */
interface Growth {
  readonly text?: string | undefined;
  readonly thinking?: string | undefined;
  readonly input?: string | undefined;
}

const decodeArguments = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));
/** What is there of them by now. The API checks nothing of what it sends in pieces, so it may be no JSON at all. */
const argumentsIn = Option.liftThrowable((input: string): unknown => parse(input));
/** How the program hands over arguments that end too early, as those of an answer that got as long as it may. */
const decodeUnparsed = Schema.decodeUnknownOption(
  Schema.Struct({ __unparsedToolInput: Schema.Struct({ raw: Schema.String }) }),
);
const argumentsOf = (name: string, input: Thread.ToolCall["arguments"]): Thread.ToolCall["arguments"] =>
  (SPEAKS.has(name) ? decodeUnparsed(input) : Option.none()).pipe(
    Option.flatMap(({ __unparsedToolInput: { raw } }) => argumentsIn(raw)),
    Option.flatMap(decodeArguments),
    Option.getOrElse(() => input),
  );
const callIn = ({ call, input }: Coming): ReadonlyArray<Thread.ToolCall> =>
  call === undefined
    ? []
    : argumentsIn(input).pipe(
        Option.flatMap(decodeArguments),
        Option.map((given) => ({ ...call, arguments: given })),
        Option.toArray,
      );

/**
 * What the agent says and what it thinks in the blocks before its next calls.
 *
 * Claude writes notes to the person while it works: what it found, and what it does next. The API sends these progress
 * updates as thinking, and nothing in the block says so. But it puts them behind the thoughts, right before the call
 * that they introduce: so of two blocks of thinking before a call, the last is a note. One alone may be either, and is
 * taken for a thought.
 * https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates/reference
 */
const wordsIn = (blocks: ReadonlyArray<Block>, [next]: ReadonlyArray<Thread.ToolCall> = []) => {
  const text = blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  const thoughts = blocks.flatMap((block) => (block.type === "thinking" ? [block.thinking] : []));
  const lastTwo = blocks.slice(-2).filter(({ type }) => type === "thinking");
  const hasNote = lastTwo.length === 2 && next !== undefined && !SPEAKS.has(next.name);
  const note = hasNote ? (thoughts.pop() ?? "") : "";
  return { text: [text, note].filter((words) => words !== "").join("\n\n"), thinking: thoughts.join("") };
};

/** Puts answers together from their parts, and knows the calls in them that have no result yet. */
export const makeAnswerBuffer = () => {
  let unfinished: Unfinished | undefined;
  /** The block that comes in now. */
  let coming = NOTHING;
  /** By what they call. */
  const calls = new Map<CallId, string>();

  const finish = (toolCalls: ReadonlyArray<Thread.ToolCall> = [], isStopped = false): ReadonlyArray<Finished> => {
    // No line ever comes of a call that is cut off, but what it says was seen.
    const cutOff = callIn(coming);
    const uuid = unfinished?.uuid ?? cutOff.map(({ callId }) => `cut-off:${callId}`)[0];
    const { text, thinking } = wordsIn(unfinished?.blocks ?? [], toolCalls);
    unfinished = undefined;
    coming = NOTHING;
    const all = [...toolCalls, ...cutOff];
    const stopped = isStopped || cutOff.length > 0 ? { stopped: true as const } : {};
    return uuid === undefined || (text === "" && thinking === "" && all.length === 0)
      ? []
      : [{ uuid, content: { _tag: "Assistant", text, thinking, toolCalls: all, error: null, ...stopped } }];
  };

  return {
    /** Another answer begins. What came before it was said in vain: the connection broke. */
    beginsAnew: (): void => {
      unfinished = undefined;
      coming = NOTHING;
    },
    /** The block that came in is in a line by now. A call that is not was cut off: no line comes of it. */
    blockEnded: (): void => {
      coming = coming.call === undefined ? NOTHING : coming;
    },
    blockBegins: (block: Begun): void => {
      const name = block.type === "tool_use" ? ownName(block.name) : "";
      coming =
        block.type === "tool_use" && SPEAKS.has(name)
          ? { ...NOTHING, call: { callId: CallId.make(block.id), name } }
          : NOTHING;
    },
    grows: ({ text = "", thinking = "", input = "" }: Growth): void => {
      coming = {
        ...coming,
        text: `${coming.text}${text}`,
        thinking: `${coming.thinking}${thinking}`,
        input: coming.call === undefined ? "" : `${coming.input}${input}`,
      };
    },
    /** A line has some of an answer. Answers what is finished by that: the answer before it, and all up to calls in it. */
    line: ({ uuid, message, aborted = false }: Assistant): ReadonlyArray<Finished> => {
      if (!aborted) {
        coming = NOTHING;
      }
      const before = unfinished?.answerId === message.id ? [] : finish();
      const said = message.content.filter((block) => block.type !== "tool_use");
      unfinished = { answerId: message.id, uuid, blocks: [...(unfinished?.blocks ?? []), ...said] };
      const toolCalls = message.content.flatMap((block) => {
        if (block.type !== "tool_use") {
          return [];
        }
        const name = ownName(block.name);
        return [{ callId: CallId.make(block.id), name, arguments: argumentsOf(name, block.input) }];
      });
      toolCalls.forEach(({ callId, name }) => calls.set(callId, name));
      return toolCalls.length > 0 || aborted ? [...before, ...finish(toolCalls, aborted)] : before;
    },
    finish: (isStopped = false) => finish([], isStopped),
    /** A call has a result. Answers with what it called. */
    resultOf: (callId: CallId): string => {
      const name = calls.get(callId) ?? "";
      calls.delete(callId);
      return name;
    },
    /** Those that will have none, as nobody was asked for one. */
    giveUpCalls: (): ReadonlyArray<{ readonly callId: CallId; readonly name: string }> => {
      const left = [...calls].map(([callId, name]) => ({ callId, name }));
      calls.clear();
      return left;
    },
    /** What comes in, and is not told yet. */
    partial: (): Thread.AssistantItem | null => {
      const said = wordsIn(unfinished?.blocks ?? []);
      const text = `${said.text}${coming.text}`;
      const thinking = `${said.thinking}${coming.thinking}`;
      const toolCalls = callIn(coming);
      return text === "" && thinking === "" && toolCalls.length === 0
        ? null
        : { _tag: "Assistant", text, thinking, toolCalls, error: null };
    },
  };
};
