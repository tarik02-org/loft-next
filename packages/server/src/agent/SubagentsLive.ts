import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { modelWaitOf } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { SUBAGENTS_AT_ONCE } from "@loft/domain/TurnSlot";
import * as Tool from "@loft/engine/Tool";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { History } from "../history/History.ts";
import type { Question, Unanswered } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { answerTo, finishedIn, lastWordOf, wordFor } from "../threads/lastWord.ts";
import { reportKey, ThreadInbox } from "../history/ThreadInbox.ts";
import { scriptOf } from "../scripts/scriptCalls.ts";
import { alongOf, Forwards } from "../threads/Forwards.ts";
import { Threads } from "../threads/Threads.ts";
import type { Reported } from "../threads/Threads.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { ThreadServerStore } from "../mcp/ThreadServerStore.ts";
import { Projects } from "../projects/Projects.ts";
import { WORK } from "../starting/whoIsMeant.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { Forward } from "./handingOn.ts";
import { makeHolds } from "./holds.ts";
import type { Hold } from "./holds.ts";
import type { KeptLease } from "./keptLeases.ts";
import { isTasked } from "./role.ts";
import { Subagents } from "./Subagents.ts";
import { Started, startedOf } from "./starts.ts";

/** So many more of one agent may wait for their turn: this is what one that starts them without end can cost. */
const MOST_WAITING = 20;
/** How often an agent that only ended its turn is asked whether it is done, for one thing that it was asked. */
const MOST_ASKED = 2;
const GO_ON =
  "Your turn has ended, but another agent still waits for your answer, and Loft knows of nothing to come that this answer waits for. If the work is not done, go on with it now. If it is, or if you cannot go on without something, call `status` with all that was asked for, or without `answer` if you have written it just now.";
const UNSAID = "[It did not say whether it is done.]";
/** What comes of one that was stopped while it waited to begin. */
const NOT_BEGUN = { state: "stopped", text: "It was stopped before it began." } as const;
/** For so long nothing has happened in a thread that waits, and somebody for it. In milliseconds. */
const TOO_LONG = 2 * 3_600_000;

/** Where one asked that has no answer yet: of several messages in the last turn all are answered together. */
const askedAt = (
  asker: Thread.ThreadId,
  heard: ReadonlyArray<Thread.Item>,
  items: ReadonlyArray<Thread.Item>,
): number => {
  const isTheirs = ({ content }: Thread.Item) =>
    content._tag === "User" && content.by?.isAwaited === true && content.by.threadId === asker;
  return (heard.find(isTheirs) ?? items.findLast(isTheirs))?.position ?? 0;
};

export const makeSubagents = Effect.fn("makeSubagents")(function* () {
  const atomically = yield* makeAtomically();
  const { wake, stop } = yield* ThreadWakes;
  const events = yield* ThreadEvents;
  const going = yield* GoingCalls;
  const forwards = yield* Forwards;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const threadStore = yield* ThreadStore;
  const projects = yield* Projects;
  const history = yield* History;
  const connected = yield* ThreadServerStore;
  const holdsOf = yield* makeHolds();

  /** Stops it without a word to the agent that asked. */
  const stopQuietly = Effect.fnUntraced(function* (asker: Thread.ThreadId, id: Thread.ThreadId, isMine: boolean) {
    for (const question of yield* ask(inbox.questions(id))) {
      if (question.askedBy === asker) {
        yield* ask(inbox.settle(question.id));
      }
    }
    const task = isMine ? yield* ask(inbox.lastTask(id)) : undefined;
    if (task !== undefined) {
      yield* ask(inbox.withhold(asker, reportKey(task)));
    }
    yield* stop(id);
  });

  const tools: Subagents["Service"]["tools"] = Effect.fnUntraced(function* (
    { id: parentId, projectId },
    { forChild, take },
  ) {
    // A script may start several at once, which must count each other.
    const starting = yield* Semaphore.make(1);
    return [
      Tool.own({
        name: "delegate",
        description:
          "Give a self-contained task to a subagent. It has the environments and the same `workspace` files you have, and works beside you: hand over large input and results as files there, and give parallel subagents different files, or a Git worktree each.",
        input: Schema.Struct({
          title: Schema.String.annotate({ description: "For the person, in a few words" }),
          task: Schema.NonEmptyString,
          forward: Forward,
          ...WORK,
          mcp_servers: Schema.optionalKey(
            Schema.Array(Schema.String).annotate({
              description: "Of those that you have connected with `connect_mcp`, the names of what it is to have too",
            }),
          ),
          with_conversation: Schema.optionalKey(
            Schema.Boolean.annotate({
              description:
                "It knows all that was said and done here, where that is too much to repeat. It costs as much as reading that again",
            }),
          ),
        }),
        output: Started,
        // The thread is found by the call, so a call that runs again starts no second one.
        resumable: true,
        run: Effect.fnUntraced(function* (
          { title, task, forward, mcp_servers: given = [], with_conversation: isTold = false, ...asked },
          call,
        ) {
          const { callId } = call;
          // Asked again at every call: settings and providers change while the thread's session is open.
          const { settings } = yield* Effect.orDie(projects.equipped(projectId));
          const { work } = yield* forChild(asked, settings, callId);
          const own = given.length === 0 ? [] : yield* ask(connected.ofThread(parentId));
          const servers = own.filter(({ name }) => given.some((one) => one === name));
          if (servers.length < new Set(given).size) {
            return yield* Tool.failed(
              `You have connected ${own.length === 0 ? "no MCP server" : `only these: ${own.map(({ name }) => name).join(", ")}`}. It has all others that you have anyway.`,
            );
          }
          return yield* Semaphore.withPermits(
            starting,
            1,
          )(
            Effect.gen(function* () {
              const siblings = yield* ask(threadStore.children(parentId));
              const working = siblings.filter((child) => child.state === "running" && child.parent?.callId !== callId);
              if (working.length >= SUBAGENTS_AT_ONCE + MOST_WAITING) {
                return yield* Tool.failed(
                  `${SUBAGENTS_AT_ONCE} subagents work already, and ${MOST_WAITING} more wait for their turn. Wait for some of them.`,
                );
              }
              const isBegun = siblings.some((child) => child.parent?.callId === callId);
              const handed = isBegun ? undefined : yield* take({ forward }, { threadId: parentId, callId });
              const child = yield* Effect.orDie(
                threads.createChild({
                  parentId,
                  callId,
                  title,
                  task,
                  handed,
                  work,
                  knowsConversation: isTold,
                  script: scriptOf(call),
                }),
              );
              yield* Effect.forEach(servers, (one) => ask(connected.put({ ...one, threadId: child.id })), {
                discard: true,
              });
              yield* wake(child.id);
              const waits =
                working.length < SUBAGENTS_AT_ONCE
                  ? ""
                  : `. It waits for its turn, as ${SUBAGENTS_AT_ONCE} of your subagents work already. It begins by itself once one of them is done: do not start it again.`;
              return {
                value: startedOf(child.id),
                text: `Started subagent ${child.id}${waits}`,
                ...alongOf(handed),
              };
            }),
          );
        }),
      }),
    ];
  });

  /** Return the signal separately: a cancellation has to commit before anybody wakes. */
  const answer = Effect.fnUntraced(function* (to: Thread.ThreadId, messageId: string, report: Reported) {
    const told = yield* threads.report(to, messageId, report);
    // Also if it is not new: the one before may have been stored without the database having said so.
    const signal =
      told === undefined || told.isForScript
        ? Effect.void
        : Effect.andThen(wake(to), events.publish({ _tag: "Wakes" }));
    return { isNew: told?.isNew === true, signal };
  });
  const answerQuestion = Effect.fnUntraced(function* (
    question: Pick<Question, "id" | "askedBy">,
    report: Reported,
    parent?: Thread.ThreadId,
  ) {
    const { signal } = yield* answer(
      question.askedBy,
      question.id,
      parent === question.askedBy ? report : { ...report, isThread: true },
    );
    yield* ask(inbox.settle(question.id));
    return { signal };
  });

  /** An answer for one of those who asked: files are a project's own, so each gets its copies. */
  const answerFor = Effect.fnUntraced(function* (
    { id, title }: Pick<Thread.Thread, "id" | "title">,
    { id: messageId, askedBy }: Pick<Unanswered, "askedBy" | "id">,
    { state, text, handed: given }: Pick<Reported, "handed" | "state" | "text">,
  ) {
    const report = { threadId: id, title, state, text };
    if (given === undefined || (yield* ask(inbox.has(askedBy, reportKey(messageId))))) {
      return report;
    }
    const { handed, missing } = yield* forwards.again(given);
    const without = `\n\n[It could not be read any more, and is not here: ${missing.join(", ")}]`;
    return {
      ...report,
      text: missing.length === 0 ? text : `${text}${without}`,
      // What was said here is from this thread, for whoever is in another one.
      handed: {
        ...handed,
        citations: handed.citations.map((one) => Object.assign({}, one, { thread: one.thread ?? title })),
      },
    };
  });

  /** Prepare copies outside the lease transaction. Commit the answers and settlements together, then wake. */
  const prepareAnswers = Effect.fnUntraced(function* (
    { id, title, parent, projectId }: ThreadMeta,
    due: ReadonlyArray<Unanswered>,
    answered: (question: Unanswered) => Pick<Reported, "handed" | "state" | "text">,
  ) {
    const reports = yield* Effect.forEach(due, (question) =>
      Effect.map(answerFor({ id, title }, question, answered(question)), (report) => ({ question, report })),
    );

    const save = Effect.gen(function* () {
      const signals: Array<Effect.Effect<void>> = [];
      const told = new Set<Thread.ThreadId>();
      for (const { question, report } of reports) {
        const { id: messageId, askedBy, isTask } = question;
        if (isTask) {
          const { isNew, signal } = yield* answer(
            askedBy,
            messageId,
            parent === null ? { ...report, project: projectId } : report,
          );
          signals.push(signal);
          if (isNew) {
            told.add(askedBy);
          }
        } else if (told.has(askedBy)) {
          yield* ask(inbox.settle(messageId));
        } else {
          const { signal } = yield* answerQuestion(question, report, parent?.threadId);
          signals.push(signal);
        }
      }
      return signals;
    });

    return { save };
  });

  /** Asks the agent of a thread whose answer waits for nothing whether it is done. Answers whether it goes on with that. */
  const askToFinish = Effect.fnUntraced(function* (
    { id, state }: ThreadMeta,
    messageId: string,
    guarded: KeptLease["guarded"],
  ) {
    const keys = Array.from({ length: MOST_ASKED }, (_, index) => `finish:${messageId}:${index + 1}`);
    const sent = yield* Effect.forEach(keys, (key) => ask(inbox.has(id, key)));
    const key = keys[sent.indexOf(false)];
    if (key === undefined) {
      return false;
    }
    const enqueued = yield* guarded(
      Effect.gen(function* () {
        if ((yield* threads.meta(id)).state !== state) {
          return false;
        }
        return yield* threads.enqueue(id, {
          source: "loft",
          text: GO_ON,
          note: "Asked whether it is done",
          asksStatus: true,
          key,
          begins: true,
        });
      }),
    ).pipe(
      Effect.catchTags({
        NotFound: () => Effect.succeed(false),
        Rejected: ({ reason }) =>
          Effect.as(Effect.logWarning("Could not ask a thread whether it is done", { id, reason }), false),
      }),
    );
    if (enqueued && state !== "running") {
      yield* wake(id);
    }
    return true;
  });

  /** Tells whoever asked for an answer what that waits for, once: it may do something about it. */
  const sayHeldUp = Effect.fnUntraced(function* (
    { id, title, parent }: Pick<ThreadMeta, "id" | "title" | "parent">,
    unanswered: ReadonlyArray<Unanswered>,
    holds: (one: Unanswered) => ReadonlyArray<string>,
    guarded: KeptLease["guarded"],
  ) {
    for (const one of unanswered) {
      const things = holds(one);
      if (one.isForScript || things.length === 0) {
        continue;
      }
      const report = {
        threadId: id,
        title,
        state: "waiting" as const,
        text: `It still waits for ${things.join(", ")}. Its answer comes to you all the same: go on without it, write to it, or stop it.`,
        ...(parent === null ? { isThread: true as const } : {}),
      };
      const isNew = yield* guarded(
        threads.enqueue(one.askedBy, { source: "subagent", report, key: `still:${one.id}` }),
      ).pipe(
        // Whoever asked is gone.
        Effect.catchTag(["NotFound", "Rejected"], () => Effect.succeed(false)),
      );
      if (isNew) {
        yield* wake(one.askedBy);
        yield* events.publish({ _tag: "Wakes" });
      }
    }
  });

  /** The same for one at rest, once that takes long. */
  const sayWaiting = Effect.fnUntraced(function* (
    { id, title, state, parent }: ThreadMeta,
    items: ReadonlyArray<Thread.Item>,
    unanswered: ReadonlyArray<Unanswered>,
    holds: (one: Unanswered) => ReadonlyArray<Hold>,
    guarded: KeptLease["guarded"],
  ) {
    const since = items.at(-1)?.createdAt;
    if (state === "running" || since === undefined || (yield* Clock.currentTimeMillis) - since < TOO_LONG) {
      return;
    }
    yield* sayHeldUp(
      { id, title, parent },
      unanswered,
      (one) => holds(one).map((hold) => `“${hold.name}” (since ${Iso.minute(hold.since)} UTC)`),
      guarded,
    );
  });

  const sayLimit: Subagents["Service"]["sayLimit"] = Effect.fn("subagents.sayLimit")(function* (thread, guarded) {
    const wait = modelWaitOf(thread);
    if (wait === undefined || wait.until === null || wait.until - (yield* Clock.currentTimeMillis) < TOO_LONG) {
      return;
    }
    const thing = `${wait.model} to answer again, at ${Iso.minute(wait.until)} UTC`;
    yield* sayHeldUp(thread, yield* ask(inbox.unanswered(thread.id)), () => [thing], guarded);
  });

  const stopAll = Effect.fn("subagents.stopAll")(function* (parentId: Thread.ThreadId) {
    const children = yield* ask(threadStore.children(parentId));
    yield* Effect.forEach(
      children.filter((child) => child.state === "running" || child.leftCalls !== undefined || going.hasSome(child.id)),
      (child) => stopQuietly(parentId, child.id, true),
      { concurrency: "unbounded", discard: true },
    );
  });

  const sayNotBegun = Effect.fn("subagents.sayNotBegun")(function* (thread: ThreadMeta, guarded: KeptLease["guarded"]) {
    const due = (yield* ask(inbox.unanswered(thread.id))).filter(({ isDelivered }) => !isDelivered);
    const { save } = yield* prepareAnswers(thread, due, () => NOT_BEGUN);
    yield* Effect.all(yield* guarded(save), { discard: true });
  });

  const reportInSubagents = Effect.fn("subagents.report")(function* (
    thread: ThreadMeta,
    failed: boolean,
    guarded: KeptLease["guarded"],
  ) {
    const { id } = thread;
    // One that it was not given yet is answered later, unless nothing goes on here.
    const unanswered = (yield* ask(inbox.unanswered(id))).filter(({ isDelivered }) => isDelivered || failed);
    if (unanswered.length === 0) {
      // While a call goes on, its agent only waits for that.
      return failed || !going.isAwaited(id);
    }
    const items = yield* history.itemsAfter(id, 0);
    const isDone = !failed && (yield* history.lastTurn(id)) === "done";
    const isFinished = isDone && finishedIn(items) !== undefined;
    const holds = failed || isFinished ? () => [] : yield* holdsOf(thread, { isStopped: !isDone });
    const due = unanswered.filter((one) => holds(one).length === 0);
    if (due.length === 0) {
      yield* sayWaiting(thread, items, unanswered, holds, guarded);
      return false;
    }
    const heard = failed ? [] : yield* history.heardInLastTurn(id);
    const addressed = new Map(
      failed
        ? []
        : due.flatMap((one) => {
            // What it finished with is its answer to who gave it the work, whatever it said before.
            const isGiver = one.isTask || (isFinished && one.askedBy === thread.startedBy?.threadId);
            const said = isGiver ? undefined : answerTo(items, one.askedBy, askedAt(one.askedBy, heard, items));
            return said === undefined ? [] : [[one.id, said] as const];
          }),
    );
    const unsaid =
      isDone && !isFinished && isTasked(thread) ? due.find(({ id: one }) => !addressed.has(one)) : undefined;
    if (unsaid !== undefined && (yield* askToFinish(thread, unsaid.id, guarded))) {
      return false;
    }
    const word = lastWordOf(items, failed);
    const { save } = yield* prepareAnswers(thread, due, (one) => {
      const said = addressed.get(one.id);
      if (said !== undefined) {
        return said;
      }
      const own = wordFor(word, one.askedBy, !isDone);
      return unsaid === undefined ? own : { ...own, text: `${own.text}\n\n${UNSAID}` };
    });
    const wakeAskers = yield* guarded(save);
    yield* Effect.all(wakeAskers, { discard: true });
    return true;
  });

  const cancelStart: Subagents["Service"]["cancelStart"] = Effect.fn("subagents.cancelStart")(
    function* (thread, report, why) {
      const wakeAskers = yield* atomically(
        Effect.gen(function* () {
          if (!(yield* threads.dropQueued(thread, why))) {
            return undefined;
          }
          const { save } = yield* prepareAnswers(thread, yield* ask(inbox.unanswered(thread.id)), () => report);
          return yield* save;
        }),
      ).pipe(orDieAway);
      if (wakeAskers === undefined) {
        return false;
      }
      yield* Effect.all(wakeAskers, { discard: true });
      return true;
    },
  );

  const giveUp = Effect.fn("subagents.giveUp")(function* (ids: ReadonlyArray<Thread.ThreadId>) {
    for (const { id, title, parent } of yield* ask(threadStore.some(ids))) {
      for (const question of yield* ask(inbox.questions(id))) {
        if (!ids.includes(question.askedBy)) {
          const text = "It was deleted before it answered.";
          const { signal } = yield* answerQuestion(
            question,
            { threadId: id, title, state: "stopped", text },
            parent?.threadId,
          );
          yield* signal;
        }
      }
    }
  });

  const stopFor: Subagents["Service"]["stopFor"] = Effect.fn("subagents.stopFor")(function* (
    asker,
    { id, parent, startedBy },
  ) {
    const isMine = parent?.threadId === asker || startedBy?.threadId === asker;
    yield* Effect.all([stopQuietly(asker, id, isMine), stopAll(id)], { concurrency: 2, discard: true });
  });

  return Subagents.of({
    tools,
    sayLimit,
    sayNotBegun,
    report: reportInSubagents,
    cancelStart,
    giveUp,
    stopFor,
    stopAll,
  });
});

export const SubagentsLive = Layer.effect(Subagents, makeSubagents());
