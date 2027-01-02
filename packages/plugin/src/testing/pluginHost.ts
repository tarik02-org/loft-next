import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import type { PluginItem, PutAwayBy, Thread, ThreadId } from "@loft/domain/Thread";
import { NotFound } from "@loft/domain/error";
import { threadOf } from "@loft/domain/testing/threads";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as Statement from "effect/sql/Statement";

import { makeAdded } from "../Opening.ts";
import { Self } from "../Self.ts";
import { Caller } from "../server/Caller.ts";
import { Equipment } from "../server/Equipment.ts";
import type { InstanceHere } from "../server/Equipment.ts";
import { Mentions } from "../server/Mentions.ts";
import type { PluginMentions } from "../server/Mentions.ts";
import { People } from "../server/People.ts";
import type { PluginTool, Shown } from "../server/PluginTool.ts";
import { Threads } from "../server/Threads.ts";
import type { Checkout } from "../server/Threads.ts";
import { Told } from "../server/Told.ts";
import type { At, PluginContext, Spoken, ToldLast } from "../server/Told.ts";
import { Tools } from "../server/Tools.ts";
import type { PluginTools } from "../server/Tools.ts";

/** What a thread was told by the plugin. */
export interface Added {
  readonly item: PluginItem;
  /** Whether its agent is woken for it. */
  readonly wakes: boolean;
}
export interface Used extends Pick<Tool.ToolOutput, "text"> {
  readonly isError: boolean;
}

/** One that a thread has, or one that its agent could only take. */
type Instance = InstanceHere & { readonly isOnlyReachable?: true };

const by = ({ id: threadId, projectId, parent }: Thread) =>
  Effect.provideService(Caller, { threadId, projectId, isSubagent: parent !== null });

const noDatabase = (): never => {
  throw new Error("There is no database here");
};

/** What an agent gets of a call, whether it was done or refused. */
const answered = (said: Effect.Effect<string | Tool.ToolOutput, Tool.ToolFailure, Caller>) =>
  said.pipe(
    Effect.map((output) => {
      const { text, images } = Tool.outputOf(output);
      return { text, isError: false, ...(images === undefined ? {} : { images }) };
    }),
    Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed({ text: message, isError: true })),
  );

const newId = () => crypto.randomUUID();
const DONE = { inScript: false, output: () => {}, resumes: () => false };

/**
 * What Loft is for a plugin, in memory: threads, what they work with, and what the plugin adds for agents. No policy is
 * asked, no person and no model: an agent is whoever calls `use`. What is missing here fails as it is asked, and is added
 * once a test needs it.
 */
export const makePluginHost = Effect.fnUntraced(function* (plugin: string) {
  const threads = new Map<ThreadId, Thread>();
  const items = new Map<ThreadId, Map<string, Added>>();
  const checkouts = new Map<ProjectId, ReadonlyArray<Checkout>>();
  const equipment = new Map<ProjectId, ReadonlyArray<Instance>>();
  const putAway = new Map<ThreadId, PutAwayBy>();
  const firsts = new Map<ThreadId, string>();
  const putAways = yield* PubSub.unbounded<void>();
  // A test may be at its first thread before the plugin listens.
  const settled = yield* PubSub.unbounded<ThreadId>({ replay: Infinity });
  const [tools, told, mentions] = [
    yield* makeAdded<PluginTools>(),
    yield* makeAdded<PluginContext>(),
    yield* makeAdded<PluginMentions>(),
  ];
  let calls = 0;

  const reachable = (id: ProjectId) =>
    Effect.sync(() =>
      (equipment.get(id) ?? []).toSorted(
        (one, other) => Number(other.isMain) - Number(one.isMain) || one.name.localeCompare(other.name),
      ),
    );

  /** The tool that agents call `pulls__read`, if the thread has it. */
  const toolOf = Effect.fnUntraced(function* (thread: Thread, name: string) {
    for (const { thing } of yield* tools.all) {
      const matches = (one: PluginTool) => `${thing.set ?? plugin}__${one.name}` === name;
      const found =
        thing.tools.find(matches) ?? (yield* (thing.moreTools ?? Effect.succeed([])).pipe(by(thread))).find(matches);
      if (found !== undefined && (yield* (thing.areUseful ?? Effect.succeed(true)).pipe(by(thread)))) {
        return found;
      }
    }
    return undefined;
  });
  const needed = (thread: Thread, name: string): Effect.Effect<PluginTool> =>
    toolOf(thread, name).pipe(
      Effect.flatMap(Effect.fromNullishOr),
      Effect.catch(() => Effect.die(new Error(`The thread has no ${name}`))),
    );
  const nextCall = Effect.sync((): Tool.ToolCall => ({ ...DONE, callId: CallId.make(`call-${(calls += 1)}`) }));

  return {
    layer: Layer.mergeAll(
      Layer.succeed(Self, { id: PluginId.make(plugin), name: plugin, tell: () => Effect.void }),
      Layer.succeed(Tools, { add: tools.add }),
      Layer.succeed(Told, { add: told.add }),
      Layer.succeed(Mentions, { add: mentions.add }),
      Layer.mock(People, { written: (text) => Effect.succeed(text) }),
      Layer.mock(Equipment, {
        here: (id) => Effect.map(reachable(id), (all) => all.filter(({ isOnlyReachable }) => !isOnlyReachable)),
        reachable,
      }),
      Layer.mock(Threads, {
        get: (id) =>
          Effect.suspend(() => {
            const thread = threads.get(id);
            return thread === undefined ? Effect.fail(new NotFound({ entity: "Thread", id })) : Effect.succeed(thread);
          }),
        some: (ids) => Effect.sync(() => [...threads.values()].filter((one) => ids.includes(one.id))),
        startedBy: (id) =>
          Effect.sync(() => [...threads.values()].flatMap((one) => (one.startedBy?.threadId === id ? [one.id] : []))),
        line: noDatabase,
        isShown: noDatabase,
        zones: Statement.fragment([]),
        settled: Stream.fromPubSub(settled),
        putAway: (ids) => Effect.sync(() => new Map([...putAway].filter(([id]) => ids.includes(id)))),
        putAways: Stream.fromPubSub(putAways),
        leadOf: (id) =>
          Effect.sync(
            () =>
              [...threads.values()].find((one) => one.projectId === id && one.parent === null && !putAway.has(one.id))
                ?.id,
          ),
        said: (id) =>
          Effect.sync(() => {
            const first = firsts.get(id);
            return first === undefined ? undefined : { line: first, first, last: [] };
          }),
        // Nobody has said anything here.
        quoted: () => Effect.undefined,
        checkouts: (id) => Effect.sync(() => checkouts.get(id) ?? []),
        add: (id, all, { wakes, remember }) =>
          Effect.suspend(() => {
            const there = items.get(id);
            if (there === undefined) {
              return Effect.void;
            }
            for (const { key, item } of all.filter((one) => !there.has(one.key))) {
              there.set(key, { item, wakes });
            }
            return remember;
          }),
      }),
    ),

    /** A new thread, in a project of its own if none is said. */
    thread: (more: Partial<Thread> = {}) =>
      Effect.sync((): Thread => {
        const thread = threadOf(newId(), { projectId: ProjectId.make(newId()), title: "Tides", ...more });
        threads.set(thread.id, thread);
        items.set(thread.id, new Map());
        return thread;
      }),
    /** What a thread begins with. */
    begin: ({ id }: Pick<Thread, "id">, first: string) => Effect.sync(() => void firsts.set(id, first)),
    /** What the plugin has put into a thread, in its order. */
    itemsOf: ({ id }: Pick<Thread, "id">) => Effect.sync(() => [...(items.get(id)?.values() ?? [])]),
    /** Its agent has just come to an end with what it did. */
    settle: ({ id }: Pick<Thread, "id">) => Effect.asVoid(PubSub.publish(settled, id)),
    /** Somebody closed it or settled its project, or it is back. */
    putAway: ({ id }: Pick<Thread, "id">, why: PutAwayBy | undefined) =>
      Effect.suspend(() => {
        const thread = threads.get(id);
        if (why === undefined) {
          putAway.delete(id);
        } else {
          putAway.set(id, why);
        }
        if (thread !== undefined) {
          threads.set(id, { ...thread, closedAt: why === "thread" ? 1 : null });
        }
        return PubSub.publish(putAways, undefined);
      }),
    checkOut: (id: ProjectId, all: ReadonlyArray<Checkout>) => Effect.sync(() => void checkouts.set(id, all)),
    /** What the threads of a project work with from now on. */
    equip: (id: ProjectId, ...all: ReadonlyArray<Instance>) => Effect.sync(() => void equipment.set(id, all)),

    hasTool: (thread: Thread, name: string) => Effect.map(toolOf(thread, name), (found) => found !== undefined),
    /** What its agent has in the place of logins for Git. */
    insteadOfLogin: Effect.fnUntraced(function* (thread: Thread) {
      const said = yield* Effect.forEach(yield* tools.all, ({ thing: { insteadOfLogin } }) =>
        insteadOfLogin === undefined ? Effect.succeed([]) : insteadOfLogin.pipe(by(thread)),
      );
      return said.flat();
    }),
    /** Has the agent of the thread call a tool. `letter` is what the person made of what is sent as them. */
    use: Effect.fnUntraced(function* (
      thread: Thread,
      name: string,
      input: object = {},
      letter?: string,
    ): Effect.fn.Return<Used> {
      const tool = yield* needed(thread, name);
      return yield* answered(tool.run(input, { ...(yield* nextCall), letter })).pipe(by(thread));
    }),
    /** The same from a script, which gets a value and no words. */
    value: Effect.fnUntraced(function* (thread: Thread, name: string, input: object = {}) {
      const tool = yield* needed(thread, name);
      const said = yield* Effect.orDie(tool.run(input, { ...(yield* nextCall), inScript: true })).pipe(by(thread));
      return Tool.outputOf(said).value;
    }),
    /** What the person is shown of such a call before they decide. */
    shown: Effect.fnUntraced(function* (thread: Thread, name: string, input: object = {}) {
      const { shows } = yield* needed(thread, name);
      return shows === undefined ? ({} satisfies Shown) : yield* shows(input, yield* nextCall).pipe(by(thread));
    }),
    /** Whether the person may let others ask for it. */
    isForOthers: (thread: Thread, name: string) =>
      Effect.map(needed(thread, name), ({ asks }) => asks?.mayBeForOthers === true),
    /** What such a call says itself that it is about to do. The person is asked about it as they want it. */
    intended: Effect.fnUntraced(function* (thread: Thread, name: string, input: object = {}, isForOutside = false) {
      const { asks } = yield* needed(thread, name);
      const { callId } = yield* nextCall;
      return asks === undefined ? [] : yield* asks.of(input, { callId, isForOutside }).pipe(by(thread));
    }),
    /** Has the agent call a tool that the person says yes to, once this has happened. Answers with what they were asked. */
    agreed: Effect.fnUntraced(function* <R = never>(
      thread: Thread,
      name: string,
      input: object,
      meanwhile: Effect.Effect<unknown, never, R>,
    ) {
      const tool = yield* needed(thread, name);
      const call = yield* nextCall;
      const intents =
        tool.asks === undefined
          ? []
          : yield* tool.asks.of(input, { callId: call.callId, isForOutside: false }).pipe(by(thread));
      yield* meanwhile;
      return { intents, used: yield* answered(tool.run(input, call)).pipe(by(thread)) };
    }),
    /** Has its agent read what a message speaks of. */
    readMention: Effect.fnUntraced(function* (thread: Thread, kind: string, id: string): Effect.fn.Return<Used> {
      const found = (yield* mentions.all).find(({ thing }) => thing.kind === kind);
      const call = yield* nextCall;
      return yield* found === undefined
        ? Effect.die(new Error(`Nobody reads mentions of ${kind}`))
        : answered(found.thing.read(id, call)).pipe(by(thread));
    }),
    /** What its agent is told before a message, by the `id` of that. */
    toldOf: Effect.fnUntraced(function* (thread: Thread, id: string) {
      const found = (yield* told.all).flatMap(({ thing }) => (thing.id === id && "text" in thing ? [thing] : []));
      return yield* Effect.forEach(found, ({ text }) => Effect.orDie(text).pipe(by(thread)));
    }),
    /** The same of what a message speaks of, and of who wrote it. */
    toldFor: Effect.fnUntraced(function* (thread: Thread, id: string, spoken: Spoken) {
      const found = (yield* told.all).flatMap(({ thing }) => (thing.id === id && "tellOf" in thing ? [thing] : []));
      return (yield* Effect.forEach(found, ({ tellOf }) => Effect.orDie(tellOf(spoken)).pipe(by(thread)))).flat();
    }),
    /** The same of what has changed since it was told last. */
    toldSince: Effect.fnUntraced(function* (thread: Thread, id: string, last: ToldLast) {
      const found = (yield* told.all).flatMap(({ thing }) =>
        thing.id === id && thing.when === "changes" ? [thing] : [],
      );
      const [changed = null] = yield* Effect.forEach(found, ({ tellSince }) =>
        Effect.orDie(tellSince(last)).pipe(by(thread)),
      );
      return changed;
    }),
    /** The same of what it is told of the places that it works at. */
    toldAt: Effect.fnUntraced(function* (thread: Thread, id: string, at: At) {
      const found = (yield* told.all).flatMap(({ thing }) => (thing.id === id && "tellAt" in thing ? [thing] : []));
      return yield* Effect.forEach(found, ({ tellAt }) => Effect.orDie(tellAt(at)).pipe(by(thread)));
    }),
  };
});
export type PluginHost = Effect.Success<ReturnType<typeof makePluginHost>>;
