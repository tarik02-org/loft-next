import { ask } from "@loft/database/Store";
import { PluginId } from "@loft/domain/Plugin";
import { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import { agentName } from "@loft/domain/replies";
import { SubscriptionId } from "@loft/domain/Subscription";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { Threads } from "../src/threads/Threads.ts";
import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// Who asked an agent for something, and hears what came of it. How agents ask and answer is in `finish.test.ts` and
// `toldThreads.test.ts`, and how scripts wait in `waitForThreads.test.ts`.

const SCRIPT = CallId.make("a-script");
const listening = (since: number) =>
  ({ _tag: "Event", name: "test fails", since, subscriptionId: SubscriptionId.make("a-subscription") }) as const;

/** An agent, and with `delegate` a subagent of it that has its task. */
const asking = Effect.gen(function* () {
  const here = yield* makeThreadsHere;
  const server = yield* here.server;
  const { threads, takes, pending } = server;
  const asker = yield* here.thread();
  const reports = Effect.map(pending(asker), (all) =>
    all.flatMap(({ message }) => (message._tag === "Report" ? [message] : [])),
  );
  const asked = (id: ThreadId) =>
    here.itemsOf(id).filter(({ content }) => content._tag === "User" && content.note !== undefined).length;
  const delegate = (name: string, script?: CallId) =>
    threads
      .createChild({ parentId: asker, callId: CallId.make(name), title: name, task: name, script })
      .pipe(Effect.tap(({ id }) => takes(id)));
  return { ...server, here, asker, reports, asked, delegate };
});

it.effect("gives the one who asked what a subagent finished with, once", () =>
  Effect.gen(function* () {
    const { threads, takes, says, finishes, rests, asker, reports, delegate } = yield* asking;
    const [plain, lacking] = [yield* delegate("plain"), yield* delegate("lacking")];
    yield* finishes(plain.id, "The tide is in");
    expect(yield* rests(plain.id)).toBe(true);
    yield* finishes(lacking.id, "I need the key of the lamp", "blocked");
    yield* rests(lacking.id);
    expect((yield* threads.get(lacking.id)).result).toBe("blocked");
    // What a person asks there is between them and that agent.
    yield* threads.enqueue(plain.id, { source: "user", text: "and more" });
    yield* takes(plain.id);
    yield* says(plain.id, "No more.");
    yield* rests(plain.id);
    expect(yield* reports).toMatchObject([
      { threadId: plain.id, title: "plain", state: "done", text: "The tide is in" },
      { threadId: lacking.id, state: "blocked", text: "I need the key of the lamp" },
    ]);
    yield* threads.enqueue(plain.id, { source: "agent", text: "another", sender: { threadId: asker } });
    yield* takes(plain.id);
    yield* finishes(plain.id, "It is out");
    yield* rests(plain.id);
    expect((yield* reports).map(({ text }) => text)).toEqual([
      "The tide is in",
      "I need the key of the lamp",
      "It is out",
    ]);
    expect((yield* threads.get(asker)).state).toBe("running");
  }),
);

it.effect("asks an agent that only ended its turn whether it is done, before anybody is told", () =>
  Effect.gen(function* () {
    const { threads, takes, says, finishes, rests, reports, asked, delegate } = yield* asking;
    const { id } = yield* delegate("one");
    yield* says(id, "I will look into it");
    yield* rests(id);
    expect(yield* reports).toEqual([]);
    expect((yield* threads.get(id)).state).toBe("running");
    yield* takes(id);
    expect(asked(id)).toBe(1);
    yield* finishes(id, "The tide is in");
    yield* rests(id);
    expect(yield* reports).toMatchObject([{ state: "done", text: "The tide is in" }]);
  }),
);

it.effect("asks it once, and then passes on its last words, and that it did not say it", () =>
  Effect.gen(function* () {
    const { takes, says, rests, reports, asked, delegate } = yield* asking;
    const { id } = yield* delegate("one");
    for (const isLast of [false, true]) {
      yield* says(id, "I will look into it");
      expect(yield* rests(id)).toBe(isLast);
      yield* takes(id);
    }
    expect(asked(id)).toBe(1);
    expect(yield* reports).toMatchObject([
      { state: "done", text: "I will look into it\n\n[It did not say whether it is done.]" },
    ]);
  }),
);

it.effect("tells nobody while something will still wake a thread, but says once for what it has waited so long", () =>
  Effect.gen(function* () {
    const { here, threads, takes, says, finishes, rests, reportWaiting, reports, delegate } = yield* asking;
    const { id } = yield* delegate("one");
    yield* here.waitsFor(id, listening(0));
    yield* says(id, "I listen");
    expect(yield* rests(id)).toBe(true);
    yield* reportWaiting;
    expect(yield* reports).toEqual([]);
    yield* TestClock.adjust("3 hours");
    yield* reportWaiting;
    yield* reportWaiting;
    expect(yield* reports).toMatchObject([
      { threadId: id, state: "waiting", text: expect.stringContaining("“test fails”") },
    ]);
    // Nothing will wake it any more, so it is asked.
    yield* here.waitsFor(id);
    yield* reportWaiting;
    expect((yield* threads.get(id)).state).toBe("running");
    yield* takes(id);
    yield* finishes(id, "It failed");
    yield* rests(id);
    expect((yield* reports).map(({ state }) => state)).toEqual(["waiting", "done"]);
  }),
);

it.effect("answers at once from a thread of a person that has listened to something since before it was asked", () =>
  Effect.gen(function* () {
    const { here, tell, takes, says, rests, asker, reports, asked } = yield* asking;
    const other = yield* here.thread();
    yield* TestClock.adjust("1 minute");
    yield* here.waitsFor(other, listening(0));
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* takes(other);
    yield* says(other, "It is");
    yield* rests(other);
    expect(yield* reports).toMatchObject([{ threadId: other, isThread: true, state: "done", text: "It is" }]);
    // Nobody asks its agent for more than it said.
    expect(asked(other)).toBe(0);
  }),
);

it.effect("answers another agent once for all that it asked, and not at all where it does not wait", () =>
  Effect.gen(function* () {
    const { here, inbox, tell, takes, says, rests, asker, reports, threads } = yield* asking;
    const other = yield* here.thread();
    const hears = Effect.fnUntraced(function* (...asks: ReadonlyArray<boolean>) {
      yield* Effect.forEach(asks, (isAwaited) => tell(asker, other, "Is the lamp lit?", { isAwaited }));
      yield* takes(other);
      yield* says(other, "It is");
      yield* rests(other);
    });
    yield* hears(false);
    expect(yield* reports).toEqual([]);
    yield* hears(true, true);
    expect(yield* reports).toHaveLength(1);
    expect(yield* inbox.questions(other)).toEqual([]);
    yield* here.waitsFor(other, listening(0));
    yield* hears(true);
    expect(yield* reports).toHaveLength(1);
    expect((yield* threads.get(other)).result).toBeUndefined();
  }),
);

const toldTo = (id: ThreadId, words: string) => `<reply to="${agentName(id)}">${words}</reply>`;

it.effect("gives each of two agents its own answer, and neither what is for the person", () =>
  Effect.gen(function* () {
    const { here, tell, takes, says, rests, pending, asker, threads } = yield* asking;
    const [second, other] = [yield* here.thread(), yield* here.thread()];
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* tell(second, other, "When is high water?", { isAwaited: true });
    yield* takes(other);
    yield* says(other, `${toldTo(asker, "It is")}\nThe lamp needs oil.\n${toldTo(second, "At six")}`);
    yield* rests(other);
    const told = (id: ThreadId) =>
      Effect.map(pending(id), (all) => all.map(({ message }) => ("text" in message ? message.text : message._tag)));
    expect([yield* told(asker), yield* told(second)]).toEqual([["It is"], ["At six"]]);
    expect((yield* threads.get(other)).unread).toBe(true);
  }),
);

it.effect("keeps an answer that was written before the agent went on, and leaves out one of an earlier turn", () =>
  Effect.gen(function* () {
    const { here, tell, takes, says, rests, asker, reports } = yield* asking;
    const other = yield* here.thread();
    for (const answer of ["It is", "Not any more"]) {
      yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
      yield* takes(other);
      yield* says(other, toldTo(asker, answer));
      yield* says(other, "I have put the ladder away.");
      yield* rests(other);
    }
    expect((yield* reports).map(({ text }) => text)).toEqual(["It is", "Not any more"]);
  }),
);

it.effect("gives the last message to who asked where it is not addressed, without what it tells others", () =>
  Effect.gen(function* () {
    const { here, threads, tell, takes, says, rests, pending, asker, reports } = yield* asking;
    const [second, other] = [yield* here.thread(), yield* here.thread()];
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* tell(second, other, "When is high water?", { isAwaited: true });
    yield* threads.enqueue(other, { source: "user", text: "And the ladder?" });
    yield* takes(other);
    yield* says(other, `It is, and the ladder is away.\n\n${toldTo(second, "At six")}`);
    yield* rests(other);
    expect(yield* reports).toMatchObject([{ state: "done", text: "It is, and the ladder is away." }]);
    expect((yield* pending(second)).map(({ message }) => "text" in message && message.text)).toEqual(["At six"]);
  }),
);

/** A thread that an agent has begun beside its own, and waits for. */
const begunBy = ({ threads }: { readonly threads: Threads["Service"] }, by: ThreadId, projectId: ProjectId) =>
  threads.start("beside", {
    by: { threadId: by, callId: CallId.make("start"), isAwaited: true },
    title: "Lamp",
    task: "Light the lamp",
    projectId,
  });

it.effect("gives who began a thread what it finished with, and another one that asked what it was told", () =>
  Effect.gen(function* () {
    const server = yield* asking;
    const { here, threads, tell, takes, says, finishes, rests, pending, asker, reports } = server;
    const second = yield* here.thread();
    const { id } = yield* begunBy(server, asker, (yield* threads.get(asker)).projectId);
    yield* tell(second, id, "When is high water?", { isAwaited: true });
    yield* takes(id);
    yield* says(id, `${toldTo(asker, "I look")}\n${toldTo(second, "At six")}`);
    yield* finishes(id, "I need the key", "blocked");
    yield* rests(id);
    expect(yield* reports).toMatchObject([{ state: "blocked", text: "I need the key" }]);
    expect((yield* pending(second)).map(({ message }) => "text" in message && message.text)).toEqual(["At six"]);
  }),
);

it.effect("has nothing unread in a thread that an agent has begun where only that one was answered", () =>
  Effect.gen(function* () {
    const server = yield* asking;
    const { threads, takes, says, rests, asker } = server;
    const { id } = yield* begunBy(server, asker, (yield* threads.get(asker)).projectId);
    yield* takes(id);
    yield* says(id, toldTo(asker, "It is lit"));
    yield* rests(id);
    expect(yield* threads.get(id)).toMatchObject({ state: "idle", unread: false });
  }),
);

it.effect("gives no half of an answer that was stopped, nor words for the person beside it", () =>
  Effect.gen(function* () {
    const { here, tell, takes, says, rests, asker, reports } = yield* asking;
    const other = yield* here.thread();
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* takes(other);
    yield* says(other, `The lamp needs oil.\n<reply to="${agentName(asker)}">It is n`, { stopped: true });
    yield* rests(other, "stopped");
    expect(yield* reports).toMatchObject([{ state: "stopped", text: "It was stopped before it answered." }]);
  }),
);

it.effect("still gives an answer after which the same agent told something without waiting", () =>
  Effect.gen(function* () {
    const { here, tell, takes, says, rests, asker, reports } = yield* asking;
    const other = yield* here.thread();
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* takes(other);
    yield* says(other, toldTo(asker, "It is"));
    yield* here.waitsFor(other, listening(0));
    yield* rests(other);
    expect(yield* reports).toEqual([]);
    yield* here.waitsFor(other);
    yield* tell(asker, other, "The tide is in", { isAwaited: false });
    yield* takes(other);
    yield* says(other, "Good to know.");
    yield* rests(other);
    expect(yield* reports).toMatchObject([{ state: "done", text: "It is" }]);
  }),
);

it.effect("has nothing unread for the person where only another agent was answered", () =>
  Effect.gen(function* () {
    const { here, threads, tell, wakeNow, takes, says, rests, asker } = yield* asking;
    const asksAndHears = Effect.fnUntraced(function* (id: ThreadId, ...words: ReadonlyArray<string>) {
      yield* tell(asker, id, "Is the lamp lit?", { isAwaited: true });
      yield* wakeNow(id);
      yield* takes(id);
      yield* Effect.forEach(words, (text) => says(id, text));
      // As where two messages have begun a run each.
      yield* rests(id);
      yield* rests(id);
      const { state, unread, result } = yield* threads.get(id);
      return { state, unread, result };
    });
    const answer = toldTo(asker, "It is");
    const other = yield* here.thread();
    expect(yield* asksAndHears(other, answer)).toEqual({ state: "idle", unread: false });
    // Words for the person in a message of their own count too.
    expect(yield* asksAndHears(yield* here.thread(), "It needs oil.", answer)).toEqual({
      state: "idle",
      unread: true,
      result: "done",
    });

    yield* threads.enqueue(other, { source: "user", text: "And the ladder?" });
    expect(yield* asksAndHears(other, "The ladder is away.", answer)).toEqual({
      state: "idle",
      unread: true,
      result: "done",
    });
  }),
);

it.effect("answers another agent only once it has read what its own subagent has just answered", () =>
  Effect.gen(function* () {
    const { here, threads, tell, takes, says, finishes, rests, subagents, asker, reports } = yield* asking;
    const other = yield* here.thread();
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* takes(other);
    const helper = yield* threads.createChild({
      parentId: other,
      callId: CallId.make("look"),
      title: "Look",
      task: "Look at the lamp",
    });
    yield* takes(helper.id);
    yield* says(other, "I sent somebody to look");
    yield* finishes(helper.id, "It is lit");
    yield* rests(helper.id);
    expect(yield* rests(other)).toBe(false);
    // As where it comes after the end of a run has looked for messages.
    yield* here.waitsFor(other, { _tag: "Messages", name: "1 message", since: 0, count: 1 });
    expect(yield* subagents.report(yield* threads.get(other), false, ask)).toBe(false);
    expect(yield* reports).toEqual([]);
    yield* here.waitsFor(other);
    yield* takes(other);
    yield* says(other, "Yes");
    yield* rests(other);
    expect(yield* reports).toMatchObject([{ threadId: other, state: "done", text: "Yes" }]);
  }),
);

it.effect("tells who waits that the thread was stopped, failed, or was deleted", () =>
  Effect.gen(function* () {
    const { here, tell, takes, rests, subagents, asker, reports } = yield* asking;
    const others = [yield* here.thread(), yield* here.thread(), yield* here.thread()] as const;
    for (const id of others) {
      yield* tell(asker, id, "Is the lamp lit?", { isAwaited: true });
      yield* takes(id);
    }
    yield* here.waitsFor(others[0], {
      _tag: "OfPlugin",
      plugin: PluginId.make("coding"),
      id: "pr",
      kind: "watch",
      name: "Checks",
      since: 0,
    });
    yield* rests(others[0], "stopped");
    yield* rests(others[1], "failed");
    yield* subagents.giveUp([others[2]]);
    expect((yield* reports).map(({ threadId, state }) => [threadId, state])).toEqual([
      [others[0], "stopped"],
      [others[1], "failed"],
      [others[2], "stopped"],
    ]);
  }),
);

it.effect("gives a script the answers that it waits for, of which its agent is not told", () =>
  Effect.gen(function* () {
    const { here, threads, inbox, tell, takes, says, finishes, rests, asker, reports, delegate } = yield* asking;
    yield* here.runs(asker, SCRIPT);
    const child = yield* delegate("by the script", SCRIPT);
    // What its agent had asked before is the script's from now on too.
    const other = yield* here.thread();
    yield* tell(asker, other, "Is the lamp lit?", { isAwaited: true });
    yield* takes(other);
    const answers = Effect.forEach([child.id, other], (id) =>
      Effect.flatMap(threads.get(id), (thread) => threads.answerFor(SCRIPT, asker, thread, "take")),
    ).pipe(Effect.orDie);
    expect(yield* answers).toEqual(["open", "open"]);
    yield* finishes(child.id, "The tide is in");
    yield* rests(child.id);
    yield* says(other, "It is");
    yield* rests(other);
    // Also before the script has looked.
    expect(yield* reports).toEqual([]);
    expect(yield* answers).toMatchObject([{ text: "The tide is in" }, { text: "It is" }]);
    yield* inbox.letGoOf(asker, SCRIPT, false);
    expect(yield* reports).toEqual([]);
  }),
);

it.effect(
  "tells an agent what its script did not wait for, and only with the next message if a person stopped it",
  () =>
    Effect.gen(function* () {
      const { here, inbox, pending, finishes, rests, asker, reports, delegate } = yield* asking;
      yield* here.runs(asker, SCRIPT);
      const [early, late] = [yield* delegate("early", SCRIPT), yield* delegate("late", SCRIPT)];
      yield* finishes(early.id, "early");
      yield* rests(early.id);
      expect(yield* reports).toEqual([]);
      yield* inbox.letGoOf(asker, SCRIPT, true);
      yield* here.runs(asker, SCRIPT, false);
      expect((yield* pending(asker)).map(({ isHeld }) => isHeld)).toEqual([true]);
      yield* finishes(late.id, "late");
      yield* rests(late.id);
      expect((yield* reports).map(({ text }) => text)).toEqual(["early", "late"]);
    }),
);
