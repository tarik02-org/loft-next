import { ask } from "@loft/database/Store";
import type { NotFound, Rejected } from "@loft/domain/error";
import { inPieces } from "@loft/domain/LivePiece";
import { mediaKindOf } from "@loft/domain/mimeType";
import { ProjectId } from "@loft/domain/Project";
import { SessionNeeded } from "@loft/domain/Secret";
import { AT_HAND, ThreadId } from "@loft/domain/Thread";
import { ThreadRpcs } from "@loft/domain/ThreadRpcs";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { Folders } from "../folders/Folders.ts";
import { LiveThreads } from "../agent/LiveThreads.ts";
import { AgentRunner } from "../agent/AgentRunner.ts";
import { TurnSlots } from "../agent/TurnSlots.ts";
import { Caller, partyOf } from "../auth/Auth.ts";
import { Changes } from "../changes/Changes.ts";
import { Waker } from "../events/Waker.ts";
import { History } from "../history/History.ts";
import type { Attachments } from "../files/Attachments.ts";
import type { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { SignedIn } from "../http/SignedIn.ts";
import type { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { OLDER } from "../history/paging.ts";
import { once } from "@loft/database/once";
import { beganInBrief, inBrief } from "./brief.ts";
import { cardOf } from "./cardOf.ts";
import { ThreadEvents } from "./ThreadEvents.ts";
import type { Forwards } from "./Forwards.ts";
import { outlineOf } from "./outline.ts";
import { Resumes } from "./Resumes.ts";
import { Threads } from "./Threads.ts";
import { Waiting } from "./Waiting.ts";
import type { ServerSkills } from "../skills/ServerSkills.ts";
import { VoiceMessages } from "../actions/VoiceMessages.ts";
import { Usages } from "../usage/Usages.ts";
import { makeProject, previewProject } from "../actions/makeProject.ts";
import { sendMessage } from "../actions/sendMessage.ts";
import { startThread } from "../actions/startThread.ts";
import { chooseVersion, editMessage } from "../actions/turning.ts";

/** One that has just begun has said nothing yet, so the one before that too. */
const LAST_TURNS = { turns: 2, items: 40 };
const monthAgo = Effect.map(Clock.currentTimeMillis, (now) => now - AT_HAND);

export const threadRpcs = ThreadRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const threads = yield* Threads;
    const store = yield* ThreadStore;
    const projects = yield* Projects;
    const resumes = yield* Resumes;
    const events = yield* ThreadEvents;
    const changes = yield* Changes;
    const live = yield* LiveThreads;
    const runner = yield* AgentRunner;
    const slots = yield* TurnSlots;
    const history = yield* History;
    const waker = yield* Waker;
    const threadWaits = yield* Waiting;
    const usages = yield* Usages;
    const voices = yield* VoiceMessages;
    const services = yield* Effect.context<
      | AgentRunner
      | Attachments
      | Folders
      | Forwards
      | Projects
      | ServerSkills
      | PluginRegistry
      | SqlClient.SqlClient
      | Threads
      | ThreadStore
      | VoiceMessages
      | WorkspaceFiles
    >();
    const stop = (id: ThreadId) => Effect.andThen(resumes.cancel(id), runner.stop(id));

    return ThreadRpcs.of({
      "threads.list": () => Effect.flatMap(monthAgo, (since) => ask(store.atHand(since))),
      "threads.older": () => Effect.flatMap(monthAgo, (since) => ask(store.older(since))),
      "threads.ofProject": ({ projectId }) => ask(store.ofProject(projectId)),
      "threads.around": ({ threadId }) => ask(store.around(threadId)),
      "threads.some": ({ threadIds }) => ask(store.some(threadIds)),
      "threads.start": (thread) =>
        Effect.flatMap(Caller, ({ identity }) =>
          Effect.provideContext(startThread(thread, partyOf(identity)), services),
        ),
      "threads.update": ({ threadId, ...change }) =>
        Effect.flatMap(Caller, ({ identity }) =>
          threads.update(threadId, change, identity?._tag === "Session" ? "person" : undefined),
        ).pipe(
          // What waits there may go on at once by what it says now, or has to wait again.
          Effect.tap(() => (change.settings === undefined ? Effect.void : events.publish({ _tag: "Wakes" }))),
          Effect.tap(() => (change.settled === undefined ? Effect.void : events.publish({ _tag: "PutAway" }))),
        ),
      "threads.send": ({ threadId, message, newId }) =>
        Effect.flatMap(Caller, ({ identity }) =>
          Effect.provideContext(sendMessage(threadId, message, { newId, through: partyOf(identity) }), services),
        ),
      "threads.edit": ({ threadId, newId, ...edited }) =>
        Effect.flatMap(Caller, ({ identity }) =>
          Effect.provideContext(editMessage(threadId, edited, { newId, through: partyOf(identity) }), services),
        ),
      "threads.versions": ({ threadId }) => threads.versions(threadId),
      "threads.choose": ({ threadId, branchId }) => Effect.provideContext(chooseVersion(threadId, branchId), services),
      "threads.goOnFromWhole": ({ threadId }) => threads.goOnFromWhole(threadId),
      "threads.fork": ({ threadId, position, newId }) =>
        once(
          newId,
          (id) => Effect.map(ask(store.some([ThreadId.make(id)])), ([made]) => made),
          threads.fork(threadId, position, newId),
        ),
      "threads.makeProject": ({ threadId, newId }) =>
        once(
          newId,
          (id) => Effect.map(projects.some([ProjectId.make(id)]), ([made]) => made),
          Effect.provideContext(makeProject(threadId, newId), services),
        ),
      "threads.previewProject": ({ threadId }) => Effect.provideContext(previewProject(threadId), services),
      "threads.decideFailover": ({ id, pendingId, decision }) =>
        Effect.andThen(threads.decideFailover(id, pendingId, decision), decision === "stop" ? stop(id) : Effect.void),
      "threads.line": ({ threadId }) => Effect.andThen(threads.meta(threadId), slots.lineOf(threadId)),
      "threads.startNow": ({ threadId }) => Effect.andThen(threads.meta(threadId), slots.startNow(threadId)),
      "threads.stop": ({ threadId }) =>
        // Its subagents may work while it waits for a limit, and a person who stops them does not want it to go on.
        Effect.andThen(threads.meta(threadId), stop(threadId)),
      "threads.card": Effect.fnUntraced(function* ({ threadId }) {
        const usage = yield* usages.thread(threadId);
        const { turns } = yield* history.turns(yield* history.branch(threadId), { size: LAST_TURNS });
        return { ...cardOf(inBrief(turns)), usage };
      }),
      "threads.waits": () =>
        Effect.map(threadWaits.all, (all) => [...all].map(([threadId, waits]) => ({ threadId, waits }))),
      "threads.takeBack": ({ threadId, messageId }) =>
        // Others may have waited for what was said in it.
        Effect.andThen(threads.takeOut(threadId, messageId), voices.write(threadId)),
      "threads.writeAgain": ({ threadId, messageId, model }) => voices.again(threadId, messageId, model),
      "threads.lift": ({ threadId, askerId, isLifted }) =>
        Effect.flatMap(Caller, ({ identity }): Effect.Effect<void, NotFound | Rejected | SessionNeeded> =>
          identity?._tag === "Session" ? threads.lift(threadId, askerId, isLifted) : new SessionNeeded({}),
        ),
      "threads.endCall": ({ threadId, callId }) => runner.endCall(threadId, callId),
      "threads.goOn": ({ threadId, newId }) => runner.goOn(threadId, newId),
      "threads.retryNow": ({ threadId, id }) =>
        Effect.gen(function* () {
          yield* threads.meta(threadId);
          yield* live.retryNow(threadId, id);
          if (/^-?\d{1,20}$/.test(id)) {
            yield* changes.signal({ kind: "retry", id: threadId, wait: id });
          }
        }),
      "threads.wakeNow": ({ threadId }) => waker.wakeNow(threadId),
      "threads.resumeAtReset": ({ threadId, isOn }) =>
        isOn ? resumes.set(threadId) : Effect.andThen(threads.meta(threadId), resumes.cancel(threadId)),
      "threads.compact": ({ threadId, keep }) => runner.compact(threadId, keep),
      "threads.turns": Effect.fnUntraced(function* ({ threadId, before, from }) {
        yield* threads.meta(threadId);
        const page = yield* history.turns(yield* history.branch(threadId), { before, from, size: OLDER });
        return { after: page.after, turns: inBrief(page.turns) };
      }),
      "threads.window": Effect.fnUntraced(function* ({ threadId, ...where }) {
        yield* threads.meta(threadId);
        const window = yield* history.window(yield* history.branch(threadId), where);
        return { ...window, turns: inBrief(window.turns) };
      }),
      "threads.heads": Effect.fnUntraced(function* ({ threadId, positions }) {
        yield* threads.meta(threadId);
        return yield* history.headsAt(yield* history.branch(threadId), positions);
      }),
      "threads.outline": ({ threadId, before }) =>
        Effect.andThen(threads.meta(threadId), outlineOf(history, threadId, before)),
      "threads.media": Effect.fnUntraced(function* ({ threadId }) {
        yield* threads.meta(threadId);
        return (yield* history.files(threadId)).flatMap(({ position, callId, file }) =>
          mediaKindOf(file) === undefined
            ? []
            : [
                {
                  place:
                    callId === null ? { _tag: "Text" as const, position } : { _tag: "Call" as const, position, callId },
                  file,
                },
              ],
        );
      }),
      "threads.content": ({ threadId, position, path }) => history.content(threadId, { position, path }),
      "threads.events": ({ threadId, after, from, mayBeginAnew }) =>
        inPieces(beganInBrief(events.after(threadId, after, from, mayBeginAnew))),
    });
  }),
);
