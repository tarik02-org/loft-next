import * as Tool from "@loft/engine/Tool";
import { mentionHref } from "@loft/domain/Mention";
import type { PluginTarget } from "@loft/domain/Mention";
import type { PluginId } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import type { PluginTool } from "@loft/plugin/server/PluginTool";
import * as Arr from "effect/Array";
import * as Equivalence from "effect/Equivalence";
import * as Effect from "effect/Effect";
import { memoize } from "effect/Function";

import { Access } from "../access/Access.ts";
import { SentCalls } from "../mcp/SentCalls.ts";
import { limitingIn } from "../history/Mark.ts";
import { Threads } from "../threads/Threads.ts";
import { calledAs, Plugins } from "../plugins/Plugins.ts";
import type { PluginOffer } from "../plugins/Plugins.ts";
import { usesByHost } from "../terminals/gitLogins.ts";
import type { CommandsForCall } from "./pluginCommands.ts";
import { makeSending } from "./sending.ts";
import { unlistedIn } from "./unlisted.ts";

export interface OfferedPlugin {
  readonly plugin: PluginId;
  /** The plugin's, for people. */
  readonly name: string;
  readonly toolsets: ReadonlyArray<Tool.Toolset>;
  /** With which of them are not listed. */
  readonly instructions: string;
}

/** The tools of plugins as one thread uses them. */
export const makeThreadPlugins = Effect.fn("makeThreadPlugins")(function* (
  { id: threadId, projectId, parent }: Pick<Thread.Thread, "id" | "projectId" | "parent">,
  refreshTools: Effect.Effect<void>,
  commands: CommandsForCall,
) {
  const access = yield* Access;
  const calls = yield* SentCalls;
  const threads = yield* Threads;
  const sending = yield* makeSending(threadId);
  const plugins = yield* Plugins;

  const isSubagent = parent !== null;

  const caller = Caller.of({ threadId, projectId, isSubagent });
  const calling = Caller.of({ threadId, projectId, isSubagent, refreshTools });

  const mustBeUsed = Effect.fnUntraced(function* (plugin: PluginId, name: string) {
    if (!(yield* plugins.isUsedIn(plugin, projectId, threadId))) {
      return yield* Tool.failed(`The person turned ${name} off here. Go on without it.`);
    }
    return undefined;
  });

  const run = Effect.fn("ThreadPlugins.call")(function* (
    { plugin, name, set }: PluginOffer,
    tool: PluginTool,
    given: unknown,
    call: Tool.ToolCall,
  ) {
    const id = { threadId, callId: call.callId };
    yield* Effect.annotateCurrentSpan("loft.plugin", plugin);
    // It was still there as the agent began to answer.
    yield* mustBeUsed(plugin, name);
    const { asks, shows } = tool;
    const mayRepeat = tool.category === "read" || tool.mayRepeat === true;
    const { input, letter, state } = yield* sending.begin(call, given, {
      target: `${set}/${tool.name}`,
      category: tool.category,
      mayBeUsual: tool.mayBeUsual,
      mayRepeat,
      shows: shows && ((said) => Effect.provideService(shows(said, { callId: call.callId }), Caller, caller)),
      asks: asks && {
        kind: asks.action.kind,
        mayBeForOthers: asks.mayBeForOthers,
        of: (said, isForOutside) =>
          Effect.provideService(asks.of(said, { callId: call.callId, isForOutside }), Caller, caller),
      },
    });
    if (!mayRepeat) {
      yield* yield* Tool.CallNeedsEnd;
    }
    yield* calls.sent(id);
    const output = yield* Effect.provideService(tool.run(input, { ...call, letter }), Caller, {
      ...calling,
      commands: commands(id, call, mayRepeat, state.isLost),
    });
    yield* sending.answered(call, Tool.outputOf(output).text);
    return output;
  });

  const readMention = Effect.fn("ThreadPlugins.readMention")(function* (target: PluginTarget, call: Tool.ToolCall) {
    const { plugin, kind, id } = target;
    const mentions = yield* plugins.mentioned(plugin, kind);
    if (mentions === undefined) {
      return yield* Tool.failed(
        `This is something of the plugin ${plugin}, which does not run now. The person can turn it on in Settings, under Plugins.`,
      );
    }
    yield* mustBeUsed(plugin, plugin);
    yield* access.check(
      { threadId, callId: call.callId },
      {
        kind: "tool.call",
        target: mentions.like,
        detail: mentionHref(target),
        of: { tool: mentions.like, category: "read" },
      },
    );
    return yield* Effect.provideService(mentions.read(id, call), Caller, caller).pipe(Effect.annotateLogs({ plugin }));
  });

  const insteadOfLogin = Effect.gen(function* () {
    const said = yield* Effect.forEach(
      yield* plugins.offers({ id: threadId, projectId }),
      ({ insteadOfLogin: asked = Effect.succeed([]) }) => Effect.provideService(asked, Caller, caller),
    );
    return usesByHost(said.flat());
  }).pipe(Effect.withSpan("ThreadPlugins.insteadOfLogin"));

  const offeredOf = (offer: PluginOffer): OfferedPlugin => {
    const toolsets = Tool.withRareApart({
      name: offer.set,
      description: `the ${offer.set} tools of Loft, ${offer.tools.length} of them`,
      tools: offer.tools.map((tool) => ({
        ...tool,
        name: calledAs(offer, tool),
        // It asks the person, and finds by itself how far it got.
        resumable: true,
        readOnly: tool.category === "read",
        run: (input, call) => Effect.annotateLogs(run(offer, tool, input, call), { plugin: offer.plugin }),
      })),
    });
    const rare = unlistedIn(toolsets);
    return {
      plugin: offer.plugin,
      name: offer.name,
      toolsets,
      instructions: [offer.instructions, ...(rare.length === 0 ? [] : [`Not listed: ${rare.join("; ")}.`])]
        .filter((text) => text !== "")
        .join("\n"),
    };
  };

  /** The same toolsets for the same offer, so that nothing is installed anew. */
  const areSame = Arr.makeEquivalence<PluginTool>(Equivalence.strictEqual());
  const offering = memoize((base: PluginOffer) => {
    const { moreTools } = base;
    let last = offeredOf(base);
    if (moreTools === undefined) {
      return Effect.succeed(last);
    }
    let previous: ReadonlyArray<PluginTool> = [];
    return Effect.map(Effect.provideService(moreTools, Caller, caller), (more) => {
      if (!areSame(previous, more)) {
        previous = more;
        const { toolsets } = offeredOf({ ...base, tools: [...base.tools, ...more] });
        last = { ...last, toolsets };
      }
      return last;
    });
  });

  const offer = Effect.gen(function* () {
    const all = yield* plugins.offers({ id: threadId, projectId });
    const isForOutside =
      all.some(({ areForPersonAlone }) => areForPersonAlone === true) &&
      limitingIn(yield* threads.markOfTurn(threadId)) !== null;
    const allowed = all.filter(({ areForPersonAlone }) => areForPersonAlone !== true || !isForOutside);
    const useful = yield* Effect.filter(allowed, ({ areUseful }) =>
      Effect.provideService(areUseful ?? Effect.succeed(true), Caller, caller),
    );
    return yield* Effect.forEach(useful, offering);
  });
  return {
    /** What the agent has of plugins from its next message on. */
    offer,
    /** Reads what a link of a plugin points to, for `read_mention`. */
    readMention,
    /** What the agent has of plugins in the place of logins for Git. */
    insteadOfLogin,
  };
});
