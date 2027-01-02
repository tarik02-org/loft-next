import type { PluginAction } from "@loft/domain/Access";
import type { CallId } from "@loft/domain/CallId";
import type { Category } from "@loft/domain/Category";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import type { Intent, Shown } from "@loft/plugin/server/PluginTool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import type { Intended } from "../access/Access.ts";
import { SentCalls } from "../mcp/SentCalls.ts";
import type { SentCallId } from "../mcp/SentCalls.ts";
import { Ceilings } from "../threads/Ceilings.ts";

/** A built-in call that may wait for permission or a machine, but must never repeat what comes next. */
export const makeBeginOnce = Effect.fn("makeBeginOnce")((threadId: ThreadId) =>
  Effect.map(SentCalls, (calls) =>
    Effect.fnUntraced(function* (callId: CallId) {
      const id = { threadId, callId };
      if ((yield* calls.state(id)).isLost) {
        return yield* Tool.failed(Tool.CUT_OFF);
      }
      yield* yield* Tool.CallNeedsEnd;
      yield* calls.sent(id);
    }),
  ),
);

/** Of the arguments of a call that a person is asked about. */
const MAX_DETAIL = 20_000;

const Input = Schema.Record(Schema.String, Schema.Json);
type Input = typeof Input.Type;
const isInput = Schema.is(Input);
const encodeInput = Schema.encodeSync(Schema.fromJsonString(Input, { space: 2 }));

const CHANGED = Tool.failed(
  "What this would do is something else by now, and the person was asked about what it was. Look at how things are, and call it again.",
);

/** What else is checked out may change while the person thinks. */
const asAgreed = ({ repository, ...shown }: Shown) => ({ ...shown, repository: repository?.name });

/** What a tool says itself that it is about to do. */
interface OwnWord extends Pick<PluginAction, "kind"> {
  /** As `PluginTool` has it. */
  readonly mayBeForOthers?: true | undefined;
  readonly of: (input: Input, isForOutside: boolean) => Effect.Effect<ReadonlyArray<Intent>, Tool.ToolFailure>;
}

interface Meant {
  /** By its set: `tracker/create_issue`. */
  readonly target: string;
  /** What people call that, where it is something else. */
  readonly called?: string | undefined;
  readonly category: Category;
  /** As `PluginTool` has it. */
  readonly mayBeUsual?: true | undefined;
  /** Whether it does no harm that it was done already. */
  readonly mayRepeat: boolean;
  /** Makes of the arguments what is sent, which is also what a person is asked about. */
  readonly restore?: (given: Input) => Input;
  /** Fails if whoever is called is not there any more, before a person is asked. */
  readonly isThere?: Effect.Effect<unknown, Tool.ToolFailure>;
  /** What the call is in the first place. What is said of the tool counts besides only where it says so. */
  readonly within?: (
    id: SentCallId,
  ) => Effect.Effect<{ readonly action: Omit<Intended, "detail">; readonly isTool: boolean }>;
  /** What the person should know of it besides. */
  readonly shows?: ((input: Input) => Effect.Effect<Shown, Tool.ToolFailure>) | undefined;
  /** It is decided about each of these then, and not about the call itself. */
  readonly asks?: OwnWord | undefined;
}

/**
 * What goes for each call of a thread that goes to somebody else, an MCP server or a plugin: whether it may be made at
 * all, whether the person has to say so, and that none is made twice which may have been done.
 */
export const makeSending = Effect.fn("makeSending")(function* (threadId: ThreadId) {
  const access = yield* Access;
  const calls = yield* SentCalls;
  const ceilings = yield* Ceilings;
  const askAbout = Effect.fnUntraced(function* (
    id: SentCallId,
    input: Input,
    {
      target: tool,
      category,
      mayBeUsual,
      kind,
      mayBeForOthers,
      of,
    }: Pick<Meant, "target" | "category" | "mayBeUsual"> & OwnWord,
  ) {
    const intended = Effect.flatMap(ceilings.of(id), (ceiling) => of(input, ceiling !== undefined));
    const intents = yield* intended;
    const each = Math.floor(MAX_DETAIL / Math.max(1, intents.length));
    const { letter } = yield* access.checkAll(
      id,
      intents.map(
        ({
          target,
          does,
          detail,
          about,
          doubt,
          pictures,
          group,
          isForPerson,
          isAnswer,
          letter: sent,
          category: own = category,
        }) => ({
          kind,
          // An approver has to see all of it.
          mayBeForOthers: detail.length > each ? undefined : mayBeForOthers,
          target,
          ...(does === undefined ? {} : { does }),
          detail: Excerpt.counted(detail, each),
          of: { tool, category: own, group },
          mayBeUsual,
          about,
          doubt,
          pictures,
          isForPerson,
          isAnswer,
          letter: sent,
        }),
      ),
    );
    // The person has agreed to this, and to nothing that it became while they thought.
    if (intents.length > 0 && !Equal.equals(yield* intended, intents)) {
      return yield* CHANGED;
    }
    return letter;
  });
  return {
    /**
     * To be asked before anything is sent. Answers with what to send, how far the call got before a restart, and what the
     * person made of what is sent as them, if they changed it. Say
     * `sent` of `SentCalls` right before it goes out.
     */
    begin: Effect.fnUntraced(function* (
      { callId }: Pick<Tool.ToolCall, "callId">,
      given: unknown,
      { target, called, category, mayBeUsual, mayRepeat, restore, isThere = Effect.void, within, shows, asks }: Meant,
    ) {
      if (!isInput(given)) {
        return yield* Tool.failed("The arguments are not a JSON object");
      }
      const input = restore?.(given) ?? given;
      const id = { threadId, callId };
      const state = yield* calls.state(id);
      if (state.isLost && !mayRepeat) {
        return yield* Tool.failed(
          `Loft stopped while this ran, and nobody knows whether ${target} was done. It was not called again: look at how things are before you do.`,
        );
      }
      yield* isThere;
      if (asks !== undefined) {
        const letter = yield* askAbout(id, input, { ...asks, target, category, mayBeUsual });
        return { input, state, letter };
      }
      const detail = Object.keys(input).length === 0 ? "" : Excerpt.counted(encodeInput(input), MAX_DETAIL);
      if (within !== undefined) {
        const { action, isTool } = yield* within(id);
        const tool = { kind: "tool.call", target, of: { tool: target, category }, detail, isPartOf: true } as const;
        yield* access.checkAll(id, [{ ...action, detail }, ...(isTool ? [tool] : [])]);
        return { input, state, letter: undefined };
      }
      const looked = shows?.(input) ?? Effect.succeed<Shown>({});
      const known = yield* looked;
      yield* access.check(id, {
        kind: "tool.call",
        target,
        ...(called === undefined ? {} : { called }),
        of: { tool: target, category },
        mayBeUsual,
        detail,
        ...known,
      });
      if (!Equal.equals(asAgreed(yield* looked), asAgreed(known))) {
        return yield* CHANGED;
      }
      return { input, state, letter: undefined };
    }),
    /** Cut the preview only after hiding secrets, which a script may not have handed over yet. */
    answered: ({ callId, inScript }: Pick<Tool.ToolCall, "callId" | "inScript">, text: string) =>
      inScript ? calls.answered({ threadId, callId }, text) : Effect.void,
  };
});
