import type { CallId } from "@loft/domain/CallId";
import { withLineComments } from "@loft/domain/LineComment";
import type * as Thread from "@loft/domain/Thread";
import type { Sink } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type * as Digest from "effect/crypto/Digest";
import type * as SqlClient from "effect/sql/SqlClient";

import { Contexts } from "../context/Contexts.ts";
import { isInstructionPart } from "../context/part.ts";
import type { Part } from "../context/part.ts";
import type { GivenCredentials } from "../credentials/GivenCredentials.ts";
import type { Engines } from "../engines/Engines.ts";
import { EngineSessions } from "../engines/EngineSessions.ts";
import type { Equipment } from "../equipment/Equipment.ts";
import type { Attachments } from "../files/Attachments.ts";
import type { PlaceFiles } from "../files/PlaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import { History } from "../history/History.ts";
import { limitingIn } from "../history/Mark.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import type { Plugins } from "../plugins/Plugins.ts";
import type { Projects } from "../projects/Projects.ts";
import type { References } from "../references/References.ts";
import type { Skills } from "../skills/Skills.ts";
import { Threads } from "../threads/Threads.ts";
import { EngineGone } from "./AgentSessions.ts";
import type { AgentSession, KeptCall } from "./AgentSessions.ts";
import { makeCalledSkills } from "./calledSkills.ts";
import { makeCallNames, ownNames } from "./callNames.ts";
import type { LastSessions } from "./lastSessions.ts";
import { LiveThreads } from "./LiveThreads.ts";
import type { OpenBenches } from "./openBenches.ts";
import { instructionsSince } from "./instructionsSince.ts";
import { startedSince } from "./startedSince.ts";
import { makePlacedContexts } from "./placedContexts.ts";
import type { Planning } from "./planning.ts";
import type { Recording } from "./recording.ts";
import { makeRecovery } from "./recovery.ts";
import type { ThreadBench, makeThreadBenches } from "./threadBench.ts";
import { makeTurnSnapshots } from "./turnSnapshots.ts";
import { makeThreadContext } from "./threadContext.ts";
import type { ThreadContext } from "./threadContext.ts";

interface OpenOptions {
  readonly openBench: Effect.Success<ReturnType<typeof makeThreadBenches>>;
  readonly openBenches: Pick<OpenBenches, "add">;
  readonly recording: Pick<Recording, "recordOf" | "sinkOf">;
  readonly lastSessions: Pick<LastSessions, "replace">;
  readonly plan: Planning["plan"];
}

/** Opens the session that the agent of a thread is in, with all that it works with, until the scope closes. */
export const makeOpenSession = Effect.fn("makeOpenSession")(function* ({
  openBench,
  openBenches,
  recording: { recordOf, sinkOf },
  lastSessions,
  plan,
}: OpenOptions) {
  const liveThreads = yield* LiveThreads;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const folders = yield* Folders;
  const engineSessions = yield* EngineSessions;
  const snapshots = yield* makeTurnSnapshots();
  const placed = yield* makePlacedContexts();
  const services = yield* Effect.context<
    | Attachments
    | Contexts
    | Digest.Digest
    | Engines
    | Equipment
    | GivenCredentials
    | PlaceFiles
    | Plugins
    | Projects
    | References
    | Skills
    | SqlClient.SqlClient
  >();
  /** Where benches are, which may be open for longer than their sessions. */
  const benches = yield* Scope.fork(yield* Effect.scope);

  /** The bench closes with the session, or once the last call has ended that the agent went on without. */
  const benchOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const own = yield* Scope.fork(benches);
    let closing: Effect.Effect<void> = Scope.close(own, Exit.void);
    yield* Effect.addFinalizer(() => Effect.suspend(() => closing));
    yield* Scope.provide(openBenches.add(id, Scope.close(own, Exit.void)), own);
    const bench = yield* Scope.provide(openBench(id), own);
    closing = bench.calls.closeWith(closing);
    return bench;
  });

  /** Has the engine take up the session, or begin one. It is planned anew where the engine does not have it any more. */
  const openEngine = Effect.fnUntraced(
    function* (bench: ThreadBench, guard: ThreadBench["lease"]["check"], givenBack: Set<string>) {
      const { thread, calls, scripts, notice, show, tools, toolsets } = bench;
      const { id } = thread;
      const planned = yield* plan(thread, guard);
      const { sessionId, engine } = planned;
      const names = planned.isFirst ? ownNames : makeCallNames(sessionId);
      // Before the first delivery the engine may resume a turn from an earlier process.
      let hasEnvironments = true;
      const setHasEnvironments = (has: boolean) => {
        hasEnvironments = has;
      };
      const around = snapshots(thread);
      const own = sinkOf(
        id,
        recordOf(thread, sessionId, notice, names, { scripts, calls, givenBack }),
        guard,
        names,
        show,
        (boundary, commit) => (hasEnvironments ? around(boundary, commit) : commit),
      );
      let lastCall: KeptCall | undefined;
      const sink: Sink = {
        ...own,
        waitToRetry: (delay) => liveThreads.waitToRetry(id, delay),
        measured: (work) => {
          if (work._tag !== "ModelCall" || work.keptUntil === undefined) {
            return own.measured(work);
          }
          lastCall = work;
          return bench.lease.guarded(engineSessions.cached(sessionId, work.keptUntil)).pipe(
            Effect.andThen(own.measured(work)),
            Effect.catchTag("LeaseLost", () => Effect.interrupt),
          );
        },
      };
      const turn = yield* history.openTurn(id);
      const tried = yield* bench.lease.guarded(inbox.retry(id));
      const waiting = yield* pending(inbox, id);
      const told = turn?.items ?? [];
      const begun: ReadonlySet<CallId> = new Set(
        told.flatMap(({ content }) =>
          content._tag === "Assistant" ? content.toolCalls.map(({ callId }) => callId) : [],
        ),
      );
      bench.begin({ names, begun });
      yield* guard;
      const session = yield* engine
        .open({
          id: sessionId,
          from: planned.from,
          unsure: {
            messages: [
              ...told.flatMap(({ messageId }) => messageId ?? []),
              ...waiting.map(({ id: messageId }) => messageId),
            ],
            items: told.flatMap(({ nativeId }) => nativeId ?? []),
            tried,
          },
          tools,
          toolsets,
          sink,
        })
        .pipe(Effect.tapErrorTag("SessionLost", () => bench.lease.guarded(engineSessions.lost(planned))));
      return { planned, names, sink, session, setHasEnvironments, hasBegun: begun.size > 0, lastCall: () => lastCall };
    },
    Effect.retry({ while: (error) => error._tag === "SessionLost", times: 2 }),
  );

  return Effect.fn("AgentRunner.open")(function* (id: Thread.ThreadId) {
    const lost = yield* lastSessions.replace(id);
    const bench = yield* benchOf(id);
    const { thread, lease, calls, equipment, offerNow } = bench;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        liveThreads.forget(id);
      }),
    );
    // An engine that hears of it stops, and says nothing to whoever waits for it.
    const guard = lease.check;
    const givenBack = new Set<string>();
    const { planned, names, sink, session, setHasEnvironments, hasBegun, lastCall } = yield* Effect.raceFirst(
      openEngine(bench, guard, givenBack),
      Deferred.await(lease.gone),
    );
    const { engine, harness, sessionId } = planned;

    const contexts = yield* Effect.provideContext(Contexts, services);
    const frozenFrom = planned.from._tag === "Resume" ? sessionId : planned.forkedFrom;
    let promptInstructions: ReadonlyArray<Part> | undefined =
      frozenFrom === undefined ? undefined : yield* contexts.instructions(frozenFrom);

    const rawContext = yield* makeThreadContext({
      thread,
      sessionId,
      own: [{ id: "loft/folders", title: "Folders", text: folders.tell(thread) }],
      ownChanges: [yield* Effect.provideService(startedSince(id), Threads, threads)],
      ownContextChanges: [
        yield* Effect.provideContext(
          instructionsSince(thread.projectId, () => promptInstructions),
          services,
        ),
      ],
      isForOutside: Effect.map(threads.markOfTurn(id), (mark) => limitingIn(mark) !== null),
      placed,
    }).pipe(Effect.provideContext(services));
    const context: ThreadContext = {
      ...rawContext,
      instructed: (parts) =>
        Effect.tap(rawContext.instructed(parts), () =>
          Effect.sync(() => {
            promptInstructions ??= parts.filter(isInstructionPart);
          }),
        ),
    };
    yield* bench.connect({ offer: session.offer, context });
    for (const waiting of yield* pending(inbox, id)) {
      if (session.held.has(waiting.id)) {
        yield* calls.heard(waiting);
      }
    }
    const calledIn = yield* makeCalledSkills({ id: thread.id, projectId: thread.projectId, sessionId }).pipe(
      Effect.provideContext(services),
    );
    for (const messageId of session.held) {
      yield* lease.guarded(inbox.setDelivered(messageId));
    }

    const {
      recovery,
      hurry,
      stop: stopRecovery,
    } = yield* makeRecovery({
      threadId: id,
      sessionId,
      engine,
      session: { ...session, ...(session.finish === undefined ? {} : { finish: names.finish(session.finish) }) },
      hasBegun,
      tools: bench.all,
      record: sink.record,
      heard: calls.heard,
    });
    const over = Effect.raceFirst(
      Deferred.await(lease.gone),
      Effect.raceFirst(Deferred.await(lost), Effect.andThen(planned.gone, Effect.fail(new EngineGone({})))),
    );
    let isSummingUp = false;
    const opened: AgentSession = {
      ...session,
      engine,
      harness,
      over,
      lease,
      settled: Effect.raceFirst(session.settled, over),
      branchId: yield* history.branch(id),
      projectId: thread.projectId,
      setHasEnvironments,
      choose: (choice) => engineSessions.choose(sessionId, choice, guard),
      missed: engineSessions.missed(sessionId),
      untold: engineSessions.untold(sessionId),
      context,
      calls,
      // A program outside brings nothing in: that is for the person, and for agents within what they may.
      called: (message) =>
        message._tag !== "User" || message.from === "outside"
          ? Effect.undefined
          : Effect.tap(calledIn(withLineComments(message.text, message.lineComments)), (called) =>
              Effect.sync(() => equipment.knows(called?.refs ?? [])),
            ),
      recovery,
      hurry,
      stop: Effect.gen(function* () {
        // The message that it is made for waits then, and goes with the next one.
        yield* isSummingUp ? lease.guarded(inbox.hold(id)) : Effect.void;
        yield* stopRecovery;
        yield* Effect.raceFirst(session.stop, over);
        // What was told with a message that was not read was not read either.
        yield* givenBack.size === 0 ? Effect.void : lease.guarded(engineSessions.tellAgain(sessionId));
      }),
      sumUpFirst: Effect.acquireUseRelease(
        Effect.sync(() => {
          isSummingUp = true;
        }),
        () => session.compact?.() ?? Effect.void,
        () =>
          Effect.sync(() => {
            isSummingUp = false;
          }),
      ).pipe(liveThreads.summingUp(id, "message")),
      equip: Effect.gen(function* () {
        const offer = yield* offerNow;
        return {
          equipment: yield* equipment.told(offer),
          unlisted: bench.unlisted,
          contributed: yield* context.contributed,
          ...(promptInstructions === undefined ? {} : { instructions: promptInstructions }),
          news: equipment.news(offer),
        };
      }),
      lastCall,
      givenBack,
      delivering: yield* Semaphore.make(1),
    };
    return opened;
  });
});
