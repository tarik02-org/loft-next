import { ZoneId } from "@loft/domain/Zone";
import { ask } from "@loft/database/Store";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { FINISH_TOOL } from "@loft/domain/OwnTool";
import { ProjectId } from "@loft/domain/Project";
import { layerOfThread, resolve } from "@loft/domain/Settings";
import type { Layer as Said, Settings } from "@loft/domain/Settings";
import { projectOf } from "@loft/domain/testing/threads";
import { withoutNothing } from "@loft/domain/quietEnd";
import type { News, Topic } from "@loft/domain/Change";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { Access } from "../../../src/access/Access.ts";
import { Requests } from "../../../src/access/Requests.ts";
import { GoingCallsLive } from "../../../src/agent/GoingCallsLive.ts";
import { LiveThreads } from "../../../src/agent/LiveThreads.ts";
import { makeRunEnds } from "../../../src/agent/runEnds.ts";
import { makeStartQueue } from "../../../src/agent/startQueue.ts";
import { Subagents } from "../../../src/agent/Subagents.ts";
import { makeSubagents } from "../../../src/agent/SubagentsLive.ts";
import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { GivenCredentials } from "../../../src/credentials/GivenCredentials.ts";
import { Engines } from "../../../src/engines/Engines.ts";
import { TicketStore } from "../../../src/environments/TicketStore.ts";
import { Instances } from "../../../src/equipment/Instances.ts";
import { Subscriptions } from "../../../src/events/Subscriptions.ts";
import { Waker } from "../../../src/events/Waker.ts";
import { makeWaker } from "../../../src/events/WakerLive.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { History } from "../../../src/history/History.ts";
import { joined } from "../../../src/history/Mark.ts";
import { ThreadInbox, pending } from "../../../src/history/ThreadInbox.ts";
import { ThreadServerStoreTest } from "../../../src/mcp/ThreadServerStoreTest.ts";
import type { Mark } from "../../../src/history/Mark.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import type { SpokenStore } from "../../../src/history/SpokenStore.ts";
import { SpokenStoreTest } from "../../../src/history/SpokenStoreTest.ts";
import { ThreadInboxTest } from "../../../src/history/ThreadInboxTest.ts";
import { scriptName, ThreadRows, ThreadRowsTest } from "../../../src/history/ThreadRowsTest.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import type { AddThread } from "../../../src/history/ThreadStore.ts";
import { ThreadStoreTest } from "../../../src/history/ThreadStoreTest.ts";
import { Profiles } from "../../../src/profiles/Profiles.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { Harnesses } from "../../../src/providers/Harnesses.ts";
import { ProviderHealthMemory } from "../../../src/providers/ProviderHealthLive.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { HappeningStore } from "../../../src/threads/HappeningStore.ts";
import { HappeningStoreTest } from "../../../src/threads/HappeningStoreTest.ts";
import { Mentioned } from "../../../src/threads/Mentioned.ts";
import { MissedStore } from "../../../src/threads/MissedStore.ts";
import { PutAway } from "../../../src/threads/PutAway.ts";
import { Resumes } from "../../../src/threads/Resumes.ts";
import { makeResumes } from "../../../src/threads/ResumesLive.ts";
import { ThreadEvents } from "../../../src/threads/ThreadEvents.ts";
import { makeThreadEvents } from "../../../src/threads/ThreadEventsLive.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { makeThreads } from "../../../src/threads/ThreadsLive.ts";
import { Forwards } from "../../../src/threads/Forwards.ts";
import { ThreadWakes } from "../../../src/threads/ThreadWakes.ts";
import { Waiting } from "../../../src/threads/Waiting.ts";
import { PLAIN } from "../plainThread.ts";
import { NoAgents } from "./noAgents.ts";

type Stores = HappeningStore | SqlClient.SqlClient | SpokenStore | ThreadInbox | ThreadStore;

/** What was asked, in one word where nobody wrote it. */
const wordOf = (message: Thread.MessageItem) =>
  message._tag === "User" || message._tag === "Report" ? message.text : message._tag;

/**
 * Threads, what wakes them, has them go on and answers for them, as they are, over these stores and without an engine: a
 * test says what an agent takes, says and ends with. A server may end and be followed by another one over the same.
 */
export const makeThreadsOver = (stores: Context.Context<Stores>, project: Effect.Effect<ProjectId>) => {
  const said = new Map<ProjectId, Settings>();
  const settled = new Set<ProjectId>();
  const unreadable = new Set<Thread.ThreadId>();
  const items = new Map<Thread.ThreadId, ReadonlyArray<Thread.Item>>();
  const turns = new Map<Thread.ThreadId, Thread.TurnState>();
  /** The position of the first item of the last turn. */
  const begun = new Map<Thread.ThreadId, number>();
  const marks = new Map<Thread.ThreadId, Mark | null>();
  const waits = new Map<Thread.ThreadId, ReadonlyArray<WaitsFor>>();
  const forbidden = new Set<ProjectId>();
  const putAways = Effect.runSync(PubSub.unbounded<void>());
  const news = Effect.runSync(PubSub.unbounded<ReadonlyArray<News>>());
  const store = Context.get(stores, ThreadStore);
  const inbox = Context.get(stores, ThreadInbox);

  const itemsOf = (id: Thread.ThreadId) => items.get(id) ?? [];
  const write = (id: Thread.ThreadId, content: Thread.ItemContent) =>
    Effect.map(Clock.currentTimeMillis, (createdAt) => {
      items.set(id, [...itemsOf(id), { position: itemsOf(id).length + 1, createdAt, content }]);
    });
  const layersOf = (id: ProjectId): ReadonlyArray<Said> => [
    { source: { kind: "project", id, name: id }, settings: said.get(id) ?? {} },
  ];

  const around = Layer.mergeAll(
    ProviderHealthMemory,
    Layer.mock(Harnesses, { behind: () => Effect.succeed(null) }),
    Layer.succeedContext(stores),
    NoAgents,
    Layer.mock(Catalog, { levels: Effect.succeed([]) }),
    GoingCallsLive,
    Layer.mock(Attachments, { claim: () => Effect.succeed([]) }),
    Layer.mock(Changes, { threads: Stream.never, topics: Stream.fromPubSub(news), server: "here" }),
    Layer.mock(Access, {
      escalation: () => Effect.succeed({ lowering: undefined, fingerprint: "" }),
      evaluate: (_call, subject) =>
        Effect.sync(() =>
          subject._tag === "Action" && forbidden.has(ProjectId.make(subject.action.target))
            ? { word: "never", refusal: "This is not allowed." }
            : { word: "allow", refusal: undefined },
        ),
    }),
    Layer.mock(Ceilings, { of: () => Effect.undefined }),
    Layer.mock(Engines, { models: Effect.succeed([]), list: Effect.succeed([]) }),
    Layer.mock(GivenCredentials, { give: () => Effect.succeed([]) }),
    Layer.mock(History, {
      begin: () => Effect.void,
      giveUp: () => Effect.void,
      note: write,
      lastTurn: (id) => Effect.sync(() => turns.get(id)),
      heardInLastTurn: (id) =>
        Effect.sync(() =>
          itemsOf(id).filter(({ position, content }) => position >= (begun.get(id) ?? 1) && content._tag === "User"),
        ),
      itemsAfter: (id, position) => Effect.sync(() => itemsOf(id).filter((one) => one.position > position)),
      itemsBefore: (id, position, { kinds, most }) =>
        Effect.sync(() =>
          itemsOf(id)
            .filter((one) => one.position < position && kinds.includes(one.content._tag))
            .slice(-most),
        ),
    }),
    Layer.mock(Instances, {}),
    Layer.mock(LiveThreads, {
      show: () => Effect.void,
      works: () => Effect.void,
      summingUp: () => (summary) => summary,
      forget: () => {},
    }),
    Layer.mock(MarkStore, {
      going: (id) => Effect.sync(() => ({ mark: marks.get(id) ?? null, isRunning: turns.get(id) === "running" })),
      of: ({ threadId }) => Effect.sync(() => marks.get(threadId) ?? null),
      join: ({ threadId }, mark) =>
        Effect.sync(() => void marks.set(threadId, joined([marks.get(threadId) ?? null, mark]))),
    }),
    Layer.mock(Mentioned, {
      citations: () => Effect.succeed([]),
      lineComments: () => Effect.succeed([]),
      places: () => Effect.succeed([]),
      bring: () => Effect.void,
    }),
    Layer.mock(MissedStore, {
      reports: () => Effect.succeed([]),
      outcomes: () => Effect.succeed([]),
    }),
    Layer.mock(Profiles, {
      choose: (chosen, { engine, effort, context = null, cache = null }) =>
        Effect.succeed({
          ...PLAIN,
          model: typeof chosen === "string" ? chosen : PLAIN.model,
          engine: engine ?? PLAIN.engine,
          effort,
          context,
          cache,
        }),
    }),
    Layer.mock(Projects, {
      withTree: (effect) => effect,
      get: (id) => Effect.sync(() => projectOf(id, { name: id })),
      equipped: (id) =>
        Effect.sync(() => ({
          own: projectOf(id),
          parents: [],
          environments: [],
          settings: resolve(layersOf(id)),
          layers: layersOf(id),
          view: {
            zoneId: ZoneId.make("a-zone"),
            words: [],
            settings: resolve(layersOf(id)),
            attached: new Set<never>(),
          },
        })),
      settingsOf: (thread) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (unreadable.has(thread.id)) {
            throw new Error("These settings cannot be read");
          }
          return resolve([...layersOf(thread.projectId), ...layerOfThread(thread, now)]);
        }),
      settledThread: () => Effect.void,
      followTitle: () => Effect.void,
      comeBack: (id) =>
        Effect.map(Effect.orDie(store.get(id)), (thread) => {
          if (thread) {
            settled.delete(thread.projectId);
          }
        }),
      touch: (id) => Effect.sync(() => void settled.delete(id)),
      reopen: (id) => Effect.sync(() => void settled.delete(id)),
    }),
    Layer.mock(PutAway, {
      among: Effect.fnUntraced(function* (ids) {
        const away = new Map<Thread.ThreadId, "thread" | "project">();
        for (const thread of yield* Effect.orDie(store.some(ids))) {
          if (thread.state !== "running" && (thread.closedAt !== null || settled.has(thread.projectId))) {
            away.set(thread.id, thread.closedAt === null ? "project" : "thread");
          }
        }
        return away;
      }),
      changes: Stream.fromPubSub(putAways),
    }),
    Layer.mock(Requests, { ofThread: () => Effect.succeed([]) }),
    Layer.mock(Subscriptions, { ended: () => Effect.void }),
    Layer.mock(ThreadWakes, { wake: () => Effect.void, stop: () => Effect.void }),
    Layer.mock(TicketStore, {}),
    Layer.mock(Forwards, {}),
    Layer.mock(Waiting, { of: (id) => Effect.sync(() => waits.get(id) ?? []) }),
  );
  const Server = Layer.mergeAll(
    Layer.effect(Waker, makeWaker(0)),
    Layer.effect(Resumes, makeResumes()),
    Layer.effect(Subagents, makeSubagents()),
  ).pipe(
    Layer.provideMerge(Layer.effect(ThreadEvents, makeThreadEvents())),
    Layer.provideMerge(Layer.effect(Threads, makeThreads())),
    Layer.provide(ThreadServerStoreTest),
    Layer.provideMerge(around),
  );

  const server = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const context = yield* Layer.buildWithScope(Server, scope);
    const [threads, events, waker, resumes, subagents] = [
      Context.get(context, Threads),
      Context.get(context, ThreadEvents),
      Context.get(context, Waker),
      Context.get(context, Resumes),
      Context.get(context, Subagents),
    ];
    const lease = { guarded: ask, gone: yield* Deferred.make<never, LeaseLost>() };
    const ends = yield* makeRunEnds(
      () => false,
      () => Effect.succeed(lease),
    ).pipe(Effect.provideContext(context));
    const lookAgain = events.publish({ _tag: "Wakes" });
    const began: Array<Thread.ThreadId> = [];
    /** Begins to look for places that are free. Those that begin then are in `began`. */
    const startQueue = makeStartQueue((id) => Effect.sync(() => void began.push(id))).pipe(
      Effect.provideContext(context),
      Scope.provide(scope),
    );
    return {
      threads,
      inbox,
      store,
      pending: (id: Thread.ThreadId) => pending(inbox, id),
      events,
      resumes,
      subagents,
      startQueue,
      began,
      lookAgain,
      wakeNow: waker.wakeNow,
      /** Looks at those that rest and have still to answer somebody. */
      reportWaiting: ends.reportWaiting,
      /** Has the agent of one write to that of another. */
      tell: (
        from: Thread.ThreadId,
        to: Thread.ThreadId,
        text: string,
        { isAwaited = false, script }: { readonly isAwaited?: boolean; readonly script?: CallId } = {},
      ) =>
        Effect.andThen(
          threads.tell(to, { by: { threadId: from, callId: CallId.make("tell"), isAwaited }, text, script }),
          lookAgain,
        ),
      /** Its agent gets all that waits for it, as with the next step of its turn. Answers with what that was. */
      takes: Effect.fnUntraced(function* (id: Thread.ThreadId) {
        const taken: Array<string> = [];
        if (turns.get(id) !== "running") {
          begun.set(id, itemsOf(id).length + 1);
        }
        for (const { id: messageId, message } of yield* pending(inbox, id)) {
          for (const one of [
            message,
            ...(yield* Effect.orDie(inbox.toldWith(messageId))).map((other) => other.message),
          ]) {
            yield* write(id, one);
            taken.push(wordOf(one));
          }
          yield* Effect.orDie(inbox.setDelivered(messageId));
        }
        turns.set(id, "running");
        return taken;
      }),
      says: (id: Thread.ThreadId, text: string, more: Partial<Thread.AssistantItem> = {}) =>
        write(id, withoutNothing({ _tag: "Assistant", text, thinking: "", toolCalls: [], error: null, ...more })),
      finishes: Effect.fnUntraced(function* (
        id: Thread.ThreadId,
        text: string,
        status: "blocked" | "completed" = "completed",
      ) {
        const call = { callId: CallId.make("finish"), name: FINISH_TOOL };
        const toolCalls = [{ ...call, arguments: { status } }];
        yield* write(id, { _tag: "Assistant", text, thinking: "", toolCalls, error: null });
        yield* write(id, { _tag: "ToolResult", ...call, text: "The answer is given.", isError: false });
      }),
      /** Its turn is over, and so is the run, unless there is more for it. Answers whether it rests. */
      rests: (id: Thread.ThreadId, how: Exclude<Thread.TurnState, "running"> = "done") =>
        Effect.suspend(() => {
          turns.set(id, how);
          return ends.end(id, how, lease);
        }),
      end: Scope.close(scope, Exit.void),
    };
  });

  return {
    store,
    server,
    itemsOf,
    write,
    /** Without a first message. */
    thread: (more: Partial<AddThread> = {}) =>
      Effect.gen(function* () {
        const projectId = more.projectId ?? (yield* project);
        return yield* store.add({ ...PLAIN, startedBy: null, title: "Tides", ...more, projectId });
      }).pipe(Effect.orDie),
    project,
    /** What is said for a project from now on. */
    say: (id: ProjectId, settings: Settings) => Effect.sync(() => void said.set(id, settings)),
    /** Lets agents start nothing there any more. */
    forbid: (id: ProjectId) => Effect.sync(() => void forbidden.add(id)),
    /** Tells the servers that something is not what it was. */
    tellOf: (topic: Topic) => Effect.asVoid(PubSub.publish(news, [topic])),
    /** Nobody can read the settings of a thread any more. */
    breakSettings: (id: Thread.ThreadId) => Effect.sync(() => void unreadable.add(id)),
    settle: (id: ProjectId, isSettled = true) =>
      Effect.suspend(() => {
        if (isSettled) {
          settled.add(id);
        } else {
          settled.delete(id);
        }
        return PubSub.publish(putAways, undefined);
      }),
    /** Something is not put away any more, or is since. */
    putAwayChanges: Effect.asVoid(PubSub.publish(putAways, undefined)),
    isSettled: (id: ProjectId) => settled.has(id),
    /** Whose word stands behind what its agent does from now on. */
    isWrittenTo: (id: Thread.ThreadId, ...by: Mark) => Effect.sync(() => void marks.set(id, by)),
    /** What will wake it, whatever comes to it here. */
    waitsFor: (id: Thread.ThreadId, ...things: ReadonlyArray<WaitsFor>) =>
      Effect.sync(() => void waits.set(id, things)),
  };
};

const Memory = Layer.mergeAll(
  ThreadStoreTest,
  ThreadInboxTest,
  SpokenStoreTest,
  HappeningStoreTest,
  WithoutDatabase,
).pipe(Layer.provideMerge(ThreadRowsTest));

/** The same in memory. */
export const makeThreadsHere = Effect.gen(function* () {
  const memory = yield* Layer.build(Memory);
  const rows = Context.get(memory, ThreadRows);
  return {
    ...makeThreadsOver(
      memory,
      Effect.sync(() => ProjectId.make(`project-${rows.next()}`)),
    ),
    happenings: Context.get(memory, HappeningStore),
    /** Has a script of its agent run, or not any more. */
    runs: (id: Thread.ThreadId, script: CallId, isSo = true) =>
      Effect.sync(() => {
        const name = scriptName(id, script);
        if (isSo) {
          rows.scripts.add(name);
        } else {
          rows.scripts.delete(name);
        }
      }),
  };
});
