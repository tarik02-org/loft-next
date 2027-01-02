import { AttachmentId } from "@loft/domain/Attachment";
import { TokenId } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { ProjectId } from "@loft/domain/Project";
import type { SubscriptionId } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import type { MessageItem, PendingFailover, ReportItem } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { SpokenStore } from "../../../src/history/SpokenStore.ts";
import { answeredKey, reportKey, ThreadInbox } from "../../../src/history/ThreadInbox.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import type { AddThread } from "../../../src/history/ThreadStore.ts";
import { HappeningStore } from "../../../src/threads/HappeningStore.ts";
import { PLAIN } from "../plainThread.ts";

/** What other stores have that these ask for, wherever it is kept. */
export class ThreadGround extends Context.Service<
  ThreadGround,
  {
    readonly project: Effect.Effect<ProjectId>;
    readonly subscription: (id: ThreadId, note: string) => Effect.Effect<SubscriptionId>;
    /** Has the agent of a thread run a script. */
    readonly runs: (id: ThreadId, script: CallId) => Effect.Effect<void>;
  }
>()("@loft/server/test/ThreadGround") {}

const NOBODY = ThreadId.make("00000000-0000-4000-8000-ffffffffffff");
const SCRIPT = CallId.make("a-script");
/** Nobody outside has a hand in these. */
const OWN = { ceiling: null };
const markOf = (party: TokenId) => ({ ceiling: [{ id: party, name: "Watchtower" }] });
const saying = (text: string): MessageItem => ({ _tag: "User", text });
const task = (text: string): MessageItem => ({ _tag: "User", text, from: "agent" });
const question = (by: ThreadId, text: string, isAwaited = true): MessageItem => ({
  _tag: "User",
  text,
  from: "agent",
  by: { threadId: by, title: "Pilot", isAwaited },
});
const answerOf = (threadId: ThreadId, text: string): ReportItem => ({
  _tag: "Report",
  threadId,
  title: "Pilot",
  state: "done",
  text,
});
const textOf = (message: MessageItem) => ("text" in message ? message.text : message._tag);

/** What the stores of threads, of what they are to be told and of what happened for them promise together. */
export const threadStoresContract = <E>(
  where: Layer.Layer<HappeningStore | SpokenStore | ThreadGround | ThreadInbox | ThreadStore, E>,
) => {
  layer(where)("threads and what waits for them", (it) => {
    const all = Effect.gen(function* () {
      const [store, inbox, ground] = [yield* ThreadStore, yield* ThreadInbox, yield* ThreadGround];
      const add = Effect.fnUntraced(function* (thread: Partial<AddThread> = {}) {
        const projectId = thread.projectId ?? (yield* ground.project);
        return yield* store.add({ title: "Tides", startedBy: null, ...PLAIN, ...thread, projectId });
      });
      const waiting = (id: ThreadId) => Effect.map(inbox.waiting(id), ({ fitting }) => fitting);
      const texts = (id: ThreadId) => Effect.map(waiting(id), (found) => found.map(({ message }) => textOf(message)));
      /** One that is there, with its ID. */
      const send = Effect.fnUntraced(function* (id: ThreadId, message: MessageItem, isThrottled = false) {
        yield* inbox.add(id, message, null, { ...OWN, isThrottled });
        return (yield* waiting(id)).at(-1)?.id ?? "";
      });
      return { store, inbox, happenings: yield* HappeningStore, ground, add, waiting, texts, send };
    });

    it.effect("have a thread as it was added, and as was said of it since", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const starter = yield* add();
        const startedBy = { threadId: starter, callId: CallId.make("call"), isAwaited: true };
        const setup = { profile: "Careful", compactAt: null, maxSteps: 3, handover: "one/way", options: {} };
        const id = yield* add({ title: "Winds", effort: "low", setup, startedBy });
        const settings = { settings: { eventWakesPerMinute: 3, isQuiet: true }, until: 1_000 };
        yield* store.setSettings(id, settings);
        yield* store.setQuiet(id, true);
        yield* store.setUnread(id, true);
        const shown = yield* store.get(id);
        expect(shown).toMatchObject({
          title: "Winds",
          model: "demo/echo",
          engine: "pi",
          effort: "low",
          profile: { id: null, name: "Careful" },
          state: "idle",
          unread: true,
          parent: null,
          startedBy,
          closedAt: null,
          settings,
        });
        yield* store.setTitle(id, "Tides");
        yield* store.setSettings(id, null);
        yield* store.setSpeechModel(id, ModelId.make("demo/hears"));
        const later = yield* store.get(id);
        expect(later?.title).toBe("Tides");
        expect(later?.settings).toBeUndefined();
        expect(later?.isQuiet).toBe(true);
        expect(later?.speechModel).toBe("demo/hears");
        expect((yield* store.some([id, NOBODY])).map((one) => one.id)).toEqual([id]);
        expect(yield* store.get(NOBODY)).toBeUndefined();
        expect(yield* store.get(ThreadId.make("no ID"))).toBeUndefined();
      }),
    );

    const countdown: PendingFailover = {
      id: "first",
      model: ModelId.make("one/team/model"),
      target: ModelId.make("another/model"),
      profileId: null,
      name: "Another",
      reason: "rate_limit",
      until: 30_000,
      deadline: 5_000,
      phase: "countdown",
      trace: [],
      blocked: true,
    };

    it.effect("keep a pending failover until cleared, even when the thread changes model", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const id = yield* add();
        const pending: PendingFailover = {
          ...countdown,
          model: PLAIN.model,
          profileId: ProfileId.make("careful"),
          name: "Careful",
          phase: "switch",
          trace: ["demo/echo"],
          blocked: false,
        };
        yield* store.setPendingFailover(id, pending);
        yield* store.choose(id, { ...PLAIN, model: pending.target });
        yield* store.setState(id, "running");
        expect((yield* store.get(id))?.pendingFailover).toEqual(pending);
        expect((yield* store.meta(id))?.pendingFailover).toEqual(pending);
        expect((yield* store.workOf(id)).pendingFailover).toEqual(pending);

        const stopped: PendingFailover = { ...pending, phase: "stop" };
        yield* store.setPendingFailover(id, stopped);
        expect((yield* store.workOf(id)).pendingFailover).toEqual(stopped);

        yield* store.setPendingFailover(id, null);
        expect(yield* store.get(id)).not.toHaveProperty("pendingFailover");
        expect(yield* store.meta(id)).not.toHaveProperty("pendingFailover");
        expect(yield* store.workOf(id)).not.toHaveProperty("pendingFailover");
      }),
    );

    it.effect("reset a model cooldown and a provider sign-in independently, without moving the countdown", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const waiting: PendingFailover = {
          ...countdown,
          id: "second",
          model: ModelId.make("one/other"),
          reason: "auth",
          until: null,
          phase: "waiting",
        };
        const other = { ...waiting, id: "third", model: ModelId.make("one-more/team/model"), target: countdown.model };
        const [first, second, third] = [
          yield* add({ model: countdown.model }),
          yield* add({ model: waiting.model }),
          yield* add({ model: other.model }),
        ];
        yield* store.setPendingFailover(first, countdown);
        yield* store.setPendingFailover(second, waiting);
        yield* store.setPendingFailover(third, other);
        const pending = (id: ThreadId) => Effect.map(store.workOf(id), (work) => work.pendingFailover);

        yield* store.resetFailovers({ provider: "one", model: waiting.model }, 500);
        expect(yield* pending(second)).toEqual(waiting);

        yield* store.resetFailovers({ provider: "one", model: countdown.model }, 1_000);
        expect(yield* pending(first)).toEqual({ ...countdown, until: 1_000 });
        expect(yield* pending(second)).toEqual(waiting);
        expect(yield* pending(third)).toEqual(other);

        yield* store.resetFailovers({ provider: "one", model: null }, 2_000);
        expect(yield* pending(first)).toEqual({ ...countdown, until: 1_000 });
        expect(yield* pending(second)).toEqual({ ...waiting, until: 2_000 });
        expect(yield* pending(third)).toEqual(other);
      }),
    );

    it.effect("have one subagent for a call, which works as its parent unless something else was said", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const parentId = yield* add({ effort: "high", speed: "fast", cache: 5 });
        const child = { parentId, title: "helper", choice: undefined };
        const [one, two] = [CallId.make("one"), CallId.make("two")];
        const first = yield* store.addChild({ ...child, callId: one });
        const other = { ...PLAIN, model: ModelId.make("demo/other") };
        yield* store.addChild({ ...child, callId: two, choice: other });
        expect(yield* store.addChild({ ...child, callId: one })).toBeUndefined();
        expect(yield* store.addChild({ ...child, parentId: NOBODY, callId: one })).toBeUndefined();
        expect((yield* store.childOf(parentId, one))?.id).toBe(first);
        const children = yield* store.children(parentId);
        expect(
          children.map(({ model, effort, speed, cache, state, parent }) => [
            parent?.callId,
            model,
            effort,
            speed,
            cache,
            state,
          ]),
        ).toEqual([
          ["one", "demo/echo", "high", "fast", undefined, "running"],
          ["two", "demo/other", null, undefined, undefined, "running"],
        ]);
        yield* store.choose(parentId, { ...PLAIN, speed: "normal" });
        expect((yield* store.get(parentId))?.speed).toBeUndefined();
      }),
    );

    it.effect("have one that waits for its turn begin once, for nobody but the person before that", () =>
      Effect.gen(function* () {
        const { store, inbox, add } = yield* all;
        const asker = yield* add();
        const begun = Effect.fnUntraced(function* (call: string) {
          const id = yield* add({ startedBy: { threadId: asker, callId: CallId.make(call), isAwaited: true } });
          yield* inbox.add(id, task(call), null, OWN);
          yield* store.stir(id, "message");
          return id;
        });
        const [one, two, three] = [yield* begun("one"), yield* begun("two"), yield* begun("three")];
        yield* store.queue(two, "project.start");
        yield* store.queue(three, "thread.start");
        const mine = Effect.map(store.queued, (found) => found.filter(({ askedBy }) => askedBy === asker));
        expect(yield* mine).toMatchObject([
          { id: two, callId: "two", by: "project.start" },
          { id: three, callId: "three", by: "thread.start" },
        ]);
        expect(yield* store.get(two)).toMatchObject({ state: "idle", queuedAt: expect.any(Number) });
        expect(yield* store.countStarted(asker)).toEqual({ atWork: 1, queued: 2 });
        expect(yield* store.countStarted(asker, two)).toEqual({ atWork: 1, queued: 1 });

        // Its message is there, and so may others be.
        yield* inbox.add(two, question(asker, "And this?"), null, OWN);
        yield* store.stir(two, "message");
        expect((yield* store.get(two))?.state).toBe("idle");
        expect((yield* store.workOf(two)).isUnfinished).toBe(false);
        expect((yield* store.workOf(one)).isUnfinished).toBe(true);

        expect(yield* store.leaveQueue(two, "running")).toBe(true);
        expect(yield* store.leaveQueue(two, "running")).toBe(false);
        expect((yield* store.workOf(two)).isUnfinished).toBe(true);
        const left = yield* store.get(two);
        expect(left?.state).toBe("running");
        expect(left?.queuedAt).toBeUndefined();

        yield* store.stir(three, "person");
        expect((yield* store.get(three))?.state).toBe("running");
        expect(yield* mine).toEqual([]);
        expect(yield* store.countStarted(asker)).toEqual({ atWork: 3, queued: 0 });
      }),
    );

    it.effect("count one that an agent started as at work for as long as a subagent of it is", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const asker = yield* add();
        const id = yield* add({ startedBy: { threadId: asker, callId: CallId.make("one"), isAwaited: true } });
        const below = yield* store.addChild({ parentId: id, callId: CallId.make("a"), title: "a", choice: undefined });
        const lower = yield* store.addChild({
          parentId: below ?? NOBODY,
          callId: CallId.make("b"),
          title: "b",
          choice: undefined,
        });
        yield* store.setState(below ?? NOBODY, "idle");
        expect((yield* store.countStarted(asker)).atWork).toBe(1);
        yield* store.setState(lower ?? NOBODY, "idle");
        expect((yield* store.countStarted(asker)).atWork).toBe(0);
      }),
    );

    it.effect("open a thread for a message, and only at the end of what woke it, unless nothing came of that", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const projectId = yield* (yield* ThreadGround).project;
        const id = yield* add({ projectId });
        const now = Effect.map(store.get(id), (thread) => ({
          state: thread?.state,
          isClosed: thread?.closedAt !== null,
          unread: thread?.unread,
        }));
        yield* store.settle(id, true);
        yield* store.stir(id, "goingOn");
        expect(yield* now).toEqual({ state: "running", isClosed: true, unread: false });
        yield* store.stirIfWorking(id);
        expect(yield* now).toMatchObject({ isClosed: false });
        yield* store.setState(id, "idle");
        expect(yield* now).toEqual({ state: "idle", isClosed: false, unread: true });
        yield* store.setUnread(id, false);

        yield* store.settle(id, true);
        yield* store.stir(id, "woke");
        yield* store.stirIfWorking(id);
        yield* store.stir(id, "result");
        expect(yield* now).toEqual({ state: "running", isClosed: true, unread: false });
        expect(yield* store.hold(id)).toEqual({ isAtRest: false, woken: projectId });
        yield* store.endQuietly(id);
        expect(yield* now).toEqual({ state: "idle", isClosed: true, unread: false });
        expect(yield* store.hold(id)).toEqual({ isAtRest: true, woken: undefined });

        yield* store.stir(id, "woke");
        yield* store.setState(id, "idle");
        expect(yield* now).toEqual({ state: "idle", isClosed: false, unread: true });
        yield* store.settle(id, true);
        yield* store.stir(id, "message");
        expect(yield* now).toMatchObject({ isClosed: false });
        expect(yield* store.hold(id)).toEqual({ isAtRest: false, woken: undefined });
        // Who was at work for somebody else has an end to tell, whatever an agent asks meanwhile.
        yield* store.stir(id, "asked");
        expect(yield* store.hold(id)).toEqual({ isAtRest: false, woken: undefined });
        yield* store.setState(id, "idle");
        yield* store.setUnread(id, false);

        yield* store.settle(id, true);
        yield* store.stir(id, "asked");
        expect(yield* now).toEqual({ state: "running", isClosed: false, unread: false });
        expect(yield* store.hold(id)).toEqual({ isAtRest: false, woken: projectId });
        yield* store.endQuietly(id);
        expect(yield* now).toEqual({ state: "idle", isClosed: false, unread: false });
      }),
    );

    it.effect("stay open once a person has said so, until they write there, and know when either was", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const id = yield* add();
        const now = Effect.map(store.get(id), (thread) => ({
          isClosed: thread?.closedAt !== null,
          isKept: thread?.isKeptOpen === true,
          reopenedAt: thread?.reopenedAt,
        }));
        expect(yield* now).toEqual({ isClosed: false, isKept: false, reopenedAt: undefined });
        yield* store.settle(id, true);
        yield* store.settle(id, false);
        const kept = yield* now;
        expect(kept).toEqual({ isClosed: false, isKept: true, reopenedAt: expect.any(Number) });
        yield* store.stir(id, "message");
        expect(yield* now).toEqual(kept);
        yield* store.stir(id, "person");
        const written = yield* now;
        expect(written).toEqual({ isClosed: false, isKept: false, reopenedAt: expect.any(Number) });
        expect(written.reopenedAt).toBeGreaterThanOrEqual(kept.reopenedAt ?? Infinity);
        yield* store.settle(id, false);
        yield* store.settle(id, true);
        expect(yield* now).toMatchObject({ isClosed: true, isKept: false });
      }),
    );

    it.effect("leave one at work for a person as that, though something wakes it meanwhile", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const id = yield* add();
        yield* store.stir(id, "message");
        yield* store.stir(id, "woke");
        expect(yield* store.hold(id)).toEqual({ isAtRest: false, woken: undefined });
        yield* store.setState(id, "idle");
        expect(yield* store.get(id)).toMatchObject({ state: "idle", unread: true });
      }),
    );

    it.effect("know which threads are to go on by a time, and since when", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const [late, early, never] = [yield* add(), yield* add(), yield* add()];
        yield* store.setResume(late, 2_000_500);
        yield* store.setResume(early, 1_000_250);
        yield* store.setResume(never, 1_000_000);
        yield* store.cancelResume(never);
        expect([
          yield* store.nextResume(0),
          yield* store.nextResume(1_000_250),
          yield* store.nextResume(2_000_500),
        ]).toEqual([1_000_250, 2_000_500, undefined]);
        expect(yield* store.due(1_500_000)).toEqual([early]);
        expect(yield* store.due(3_000_000)).toEqual([early, late]);
        expect([yield* store.dueSince(early, 1_500_000), yield* store.dueSince(late, 1_500_000)]).toEqual([
          1_000_250,
          undefined,
        ]);
        yield* store.failResume(early);
        const failed = yield* store.get(early);
        expect([failed?.unread, failed?.resumesAt]).toEqual([true, undefined]);
        yield* store.cancelResume(late);
      }),
    );

    it.effect("forget that a thread was to go on once it does something else, but not for the same model", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const after = Effect.fnUntraced(function* (what: (id: ThreadId) => Effect.Effect<unknown, unknown>) {
          const id = yield* add();
          yield* store.setResume(id, 5_000_000);
          yield* what(id);
          const is = (yield* store.get(id))?.resumesAt;
          yield* store.cancelResume(id);
          return is;
        });
        const choosing = (model: string) => (id: ThreadId) =>
          store.choose(id, { ...PLAIN, model: ModelId.make(model), effort: "low" });
        expect([
          yield* after(choosing("demo/echo")),
          yield* after(choosing("demo/other")),
          yield* after((id) => store.settle(id, true)),
          yield* after((id) => store.settle(id, false)),
          yield* after((id) => store.stir(id, "result")),
          yield* after((id) => store.setState(id, "idle")),
        ]).toEqual([5_000_000, undefined, undefined, 5_000_000, undefined, undefined]);
      }),
    );

    it.effect("show when a thread is woken next until it is, or until nothing waits for that", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const ids = [yield* add(), yield* add(), yield* add()] as const;
        yield* Effect.forEach(ids, (id) => store.setWakesAt(id, 7_000, 2), { discard: true });
        expect(yield* store.get(ids[0])).toMatchObject({ wakesAt: 7_000, wakesCount: 2 });
        yield* store.stir(ids[1], "woke");
        yield* store.forgetWakesAt([ids[0]]);
        const after = yield* Effect.forEach(ids, (id) => Effect.map(store.get(id), (one) => one?.wakesAt));
        expect(after).toEqual([7_000, undefined, undefined]);
      }),
    );

    it.effect("tell those apart that work from those that could be told something", () =>
      Effect.gen(function* () {
        const { store, inbox, add, send } = yield* all;
        const [idle, working, asked, failed, held, throttled] = [
          yield* add(),
          yield* add(),
          yield* add(),
          yield* add(),
          yield* add(),
          yield* add(),
        ];
        yield* store.setState(working, "running");
        yield* store.setState(failed, "failed");
        yield* Effect.forEach([asked, failed, held], (id) => send(id, saying("hello")), { discard: true });
        yield* inbox.hold(held);
        yield* send(throttled, saying("hello"), true);
        const each = [idle, working, asked, failed, held, throttled];
        const standing = yield* store.standing(each);
        expect(each.map((id) => standing.find((one) => one.id === id)?.is)).toEqual([
          "resting",
          "working",
          "stopped",
          // One that failed may be told, whatever waits for it. One whose messages wait for a person is left alone.
          "resting",
          "stopped",
          "resting",
        ]);
        const works = yield* Effect.forEach(each, store.workOf);
        expect(works.map(({ isUnfinished }) => isUnfinished)).toEqual([false, true, true, true, false, false]);
        expect((yield* store.get(held))?.held).toBe(1);
        expect(yield* store.workOf(NOBODY)).toMatchObject({ isUnfinished: false });
      }),
    );

    it.effect("give out positions one after the other, and none of a thread that is gone", () =>
      Effect.gen(function* () {
        const { store, add } = yield* all;
        const id = yield* add();
        expect([
          yield* store.takePositions(id, 0),
          yield* store.takePositions(id, 2),
          yield* store.takePositions(id, 1),
          yield* store.takePositions(id, 0),
          yield* store.takePositions(NOBODY, 1),
        ]).toEqual([1, 1, 3, 4, undefined]);
      }),
    );

    it.effect("let one message through for a key, in their order, and none for one that is withheld", () =>
      Effect.gen(function* () {
        const { inbox, add, texts } = yield* all;
        const [id, other] = [yield* add(), yield* add()];
        expect([
          yield* inbox.add(id, saying("first"), "one", OWN),
          yield* inbox.add(id, saying("again"), "one", OWN),
          yield* inbox.add(other, saying("elsewhere"), "one", OWN),
          yield* inbox.add(id, saying("without"), null, OWN),
          yield* inbox.add(id, saying("without"), null, OWN),
          yield* inbox.withhold(id, "two"),
          yield* inbox.withhold(id, "one"),
          yield* inbox.add(id, saying("late"), "two", OWN),
        ]).toEqual([true, false, true, true, true, true, false, false]);
        expect(yield* texts(id)).toEqual(["first", "without", "without"]);
        expect([yield* inbox.has(id, "two"), yield* inbox.has(other, "two")]).toEqual([true, false]);
        expect(yield* inbox.has(ThreadId.make("none"), "one")).toBe(false);
        expect((yield* Effect.exit(inbox.add(NOBODY, saying("nobody"), null, OWN)))._tag).toBe("Failure");
      }),
    );

    it.effect("keep any text that a command may print, but for a sign where none can be stored", () =>
      Effect.gen(function* () {
        const { add, send, texts } = yield* all;
        const id = yield* add();
        yield* send(id, saying("a zero \u0000 and half a sign \ud800"));
        expect(yield* texts(id)).toEqual(["a zero \u2400 and half a sign \ufffd"]);
      }),
    );

    it.effect("keep a note in the inbox but out of both lists of messages that wake a thread", () =>
      Effect.gen(function* () {
        const { inbox, happenings, add, send, texts, waiting } = yield* all;
        const id = yield* add();
        const note = yield* send(id, { _tag: "User", from: "outside", text: "note", wake: false }, true);
        expect(yield* texts(id)).toEqual(["note"]);
        expect((yield* happenings.waiting).some((one) => one.threadId === id)).toBe(false);
        const next = yield* send(id, saying("next"), true);
        expect((yield* inbox.throttled(id)).map((one) => one.id)).toEqual([next]);
        yield* inbox.attachNotes(next, [note]);
        expect(yield* texts(id)).toEqual(["next"]);
        expect(yield* inbox.toldWith(next)).toMatchObject([{ message: { text: "note" } }]);
        yield* inbox.hold(id);
        expect(yield* inbox.takeOut(id, next)).toBe("taken");
        expect(yield* waiting(id)).toMatchObject([{ id: note, isHeld: false, isThrottled: true }]);
      }),
    );

    it.effect("have messages wait for the person or for their time, and let them go", () =>
      Effect.gen(function* () {
        const { inbox, add, send, waiting } = yield* all;
        const id = yield* add();
        const [first, second] = [yield* send(id, saying("first")), yield* send(id, saying("second"), true)];
        const flags = Effect.map(waiting(id), (found) => found.map(({ isHeld, isThrottled }) => [isHeld, isThrottled]));
        const throttled = Effect.map(inbox.throttled(id), (found) => found.map((one) => one.id));
        expect(yield* throttled).toEqual([second]);
        yield* inbox.hold(id);
        expect(yield* flags).toEqual([
          [true, false],
          [true, true],
        ]);
        expect(yield* throttled).toEqual([]);
        yield* inbox.part([first]);
        expect(yield* throttled).toEqual([first]);
        yield* inbox.letGo([first, second]);
        expect(yield* flags).toEqual([
          [false, false],
          [false, false],
        ]);
        // It is not held any more, so there is nothing to part.
        yield* inbox.part([first]);
        expect(yield* throttled).toEqual([]);
      }),
    );

    it.effect("tell those that begin a turn together with the first, and know when that was", () =>
      Effect.gen(function* () {
        const { inbox, add, send, waiting } = yield* all;
        const id = yield* add();
        const [first, second] = [yield* send(id, saying("first"), true), yield* send(id, saying("second"), true)];
        yield* inbox.release([first, second], 1_000);
        expect(yield* waiting(id)).toMatchObject([{ id: first, isThrottled: false, hasOthers: true }]);
        expect(yield* inbox.toldWith(first)).toMatchObject([{ id: second, message: { text: "second" } }]);
        const third = yield* send(id, saying("third"), true);
        yield* inbox.release([third], 2_000);
        expect([
          yield* inbox.wokeAt(id, 0, 5),
          yield* inbox.wokeAt(id, 0, 1),
          yield* inbox.wokeAt(id, 1_000, 5),
        ]).toEqual([[2_000, 1_000], [2_000], [2_000]]);
        yield* inbox.setDelivered(first);
        yield* inbox.setDelivered(third);
        expect((yield* (yield* ThreadStore).workOf(id)).isUnfinished).toBe(false);
      }),
    );

    it.effect("take back what waits from an access, and what the person has held, unless the agent has it", () =>
      Effect.gen(function* () {
        const { inbox, add, send, texts } = yield* all;
        const id = yield* add();
        const [mine, theirs] = [TokenId.make("mine"), TokenId.make("theirs")];
        yield* inbox.add(id, saying("theirs"), "a", markOf(theirs));
        yield* inbox.add(id, saying("mine"), "b", markOf(mine));
        expect([yield* inbox.takeBack(id, theirs), yield* inbox.takeBack(id, theirs)]).toEqual([1, 0]);
        expect(yield* texts(id)).toEqual(["mine"]);
        // Nor if it comes again.
        expect(yield* inbox.add(id, saying("theirs"), "a", markOf(theirs))).toBe(false);

        const held = yield* send(id, saying("held"));
        expect(yield* inbox.takeOut(id, held)).toBe("had");
        yield* inbox.hold(id);
        expect([yield* inbox.takeOut(id, held), yield* inbox.takeOut(id, held)]).toEqual(["taken", undefined]);
        expect(yield* inbox.takeOut(yield* add(), held)).toBeUndefined();
        expect(yield* texts(id)).toEqual(["mine"]);
      }),
    );

    it.effect("give a message other words, or have nobody told of it, until its agent has it", () =>
      Effect.gen(function* () {
        const { inbox, add, texts, waiting } = yield* all;
        const [id, other] = [yield* add(), yield* add()];
        for (const key of ["one", "two", "three"]) {
          yield* inbox.add(id, saying(key), key, OWN);
        }
        const reworded = [
          yield* inbox.reword(id, "one", "first"),
          yield* inbox.reword(other, "one", "of another"),
          yield* inbox.reword(id, "none", "of nobody"),
        ];
        const withdrawn = [yield* inbox.withdraw(id, "two"), yield* inbox.withdraw(id, "two")];
        const left = yield* texts(id);
        yield* Effect.forEach(yield* waiting(id), (one) => inbox.setDelivered(one.id));
        expect(reworded).toEqual([true, false, false]);
        expect(withdrawn).toEqual([true, false]);
        expect(left).toEqual(["first", "three"]);
        expect([yield* inbox.reword(id, "one", "too late"), yield* inbox.withdraw(id, "three")]).toEqual([
          false,
          false,
        ]);
        // Nor does it come again.
        expect(yield* inbox.add(id, saying("two"), "two", OWN)).toBe(false);
      }),
    );

    it.effect("have one question of each asker open, until it is settled", () =>
      Effect.gen(function* () {
        const { inbox, add, send } = yield* all;
        const [id, one, two] = [yield* add(), yield* add(), yield* add()];
        yield* send(id, question(one, "first"));
        const other = yield* send(id, question(two, "of another"));
        const last = yield* send(id, question(one, "second"));
        yield* send(id, question(one, "by the way", false));
        yield* inbox.setDelivered(other);
        expect(yield* inbox.questions(id)).toEqual([
          { id: other, askedBy: two, isDelivered: true },
          { id: last, askedBy: one, isDelivered: false },
        ]);
        expect(yield* inbox.unanswered(id)).toMatchObject([
          { id: other, threadId: id, askedBy: two, isTask: false, isDelivered: true, isForScript: false },
          { id: last, askedBy: one, isTask: false },
        ]);
        yield* inbox.settle(last);
        expect((yield* inbox.questions(id)).map(({ askedBy }) => askedBy)).toEqual([two]);
      }),
    );

    it.effect("have a thread ask until its agent was given the answer, of another thread or of a subagent", () =>
      Effect.gen(function* () {
        const { inbox, add, send } = yield* all;
        const [id, other] = [yield* add(), yield* add()];
        const isAsking = inbox.isAsking(id);
        yield* send(id, saying("of the person"));
        const before = yield* isAsking;
        const asked = yield* send(other, question(id, "a question"));
        const asking = yield* isAsking;
        yield* inbox.settle(asked);
        const settled = yield* isAsking;
        const ofThread = yield* send(id, { ...answerOf(other, "it is"), isThread: true }, true);
        const come = yield* isAsking;
        yield* inbox.setDelivered(ofThread);
        const given = yield* isAsking;
        yield* send(id, answerOf(other, "of a subagent"));
        expect({ before, asking, settled, come, given, last: yield* isAsking }).toEqual({
          before: false,
          asking: true,
          settled: false,
          come: true,
          given: false,
          last: true,
        });
      }),
    );

    it.effect("have the last task of a thread open until its answer is there, also of a project that is awaited", () =>
      Effect.gen(function* () {
        const { store, inbox, add, send } = yield* all;
        const asker = yield* add();
        const child = yield* store
          .addChild({ parentId: asker, callId: CallId.make("child"), title: "helper", choice: undefined })
          .pipe(Effect.flatMap(Effect.fromNullishOr));
        const startedBy = { threadId: asker, callId: CallId.make("awaited"), isAwaited: true };
        const awaited = yield* add({ startedBy });
        const beside = yield* add({ startedBy: { ...startedBy, callId: CallId.make("beside"), isAwaited: false } });
        const asked = yield* send(child, question(yield* add(), "in between"));
        yield* send(child, task("first"));
        const last = yield* send(child, task("second"));
        yield* send(child, saying("of the person"));
        const ofProject = yield* send(awaited, task("first"));
        yield* send(beside, task("first"));
        const open = (id: ThreadId) =>
          Effect.map(inbox.unanswered(id), (found) => found.map((one) => [one.id, one.isTask]));
        expect([yield* open(child), yield* open(awaited), yield* open(beside)]).toEqual([
          [
            [last, true],
            [asked, false],
          ],
          [[ofProject, true]],
          [],
        ]);
        // Of all, only those that rest.
        const resting = new Set((yield* inbox.unanswered()).map((one) => one.id));
        expect([resting.has(last), resting.has(ofProject)]).toEqual([false, true]);
        yield* inbox.add(asker, answerOf(child, "done"), reportKey(last), OWN);
        expect(yield* open(child)).toEqual([[asked, false]]);
      }),
    );

    it.effect("have a task open since the first that its agent has not answered yet", () =>
      Effect.gen(function* () {
        const { store, inbox, add, send } = yield* all;
        const asker = yield* add();
        const child = yield* store
          .addChild({ parentId: asker, callId: CallId.make("since"), title: "helper", choice: undefined })
          .pipe(Effect.flatMap(Effect.fromNullishOr));
        const give = Effect.fnUntraced(function* (text: string) {
          yield* TestClock.adjust("1 minute");
          const id = yield* send(child, task(text));
          return { id, at: (yield* inbox.waiting(child)).fitting.at(-1)?.at };
        });
        const open = Effect.map(inbox.unanswered(child), (found) => found.map(({ id, at }) => ({ id, at })));
        const first = yield* give("first");
        const last = yield* give("one word more");
        expect(yield* open).toEqual([{ id: last.id, at: first.at }]);
        yield* inbox.add(asker, answerOf(child, "done"), reportKey(last.id), OWN);
        const next = yield* give("next");
        expect(yield* open).toEqual([next]);
      }),
    );

    it.effect("have an answer of the person as a task once the task is answered, and only of who is awaited", () =>
      Effect.gen(function* () {
        const { store, inbox, add, send } = yield* all;
        const asker = yield* add();
        const child = yield* store
          .addChild({ parentId: asker, callId: CallId.make("late"), title: "helper", choice: undefined })
          .pipe(Effect.flatMap(Effect.fromNullishOr));
        const beside = yield* add();
        const given = yield* send(child, task("the task"));
        const answered = (id: ThreadId, name: string) =>
          inbox.add(id, { _tag: "User", text: name, from: "automation", note: "Allowed" }, answeredKey(name), OWN);
        const open = Effect.map(inbox.unanswered(child), (found) => found.map((one) => one.id));
        yield* answered(child, "during");
        expect(yield* open).toEqual([given]);
        yield* inbox.add(asker, answerOf(child, "without it"), reportKey(given), OWN);
        // What came before that is in the answer already.
        expect(yield* open).toEqual([]);
        yield* answered(child, "after");
        const [late, ...more] = yield* inbox.unanswered(child);
        expect(late).toMatchObject({ threadId: child, askedBy: asker, isTask: true });
        expect(more).toEqual([]);
        yield* inbox.add(asker, answerOf(child, "with it"), reportKey(late?.id ?? ""), OWN);
        expect(yield* open).toEqual([]);
        yield* answered(beside, "alone");
        expect(yield* inbox.unanswered(beside)).toEqual([]);
      }),
    );

    it.effect("say what came of the last thing that somebody asked a thread", () =>
      Effect.gen(function* () {
        const { inbox, add, send } = yield* all;
        const [id, asker] = [yield* add(), yield* add()];
        yield* send(id, question(asker, "not awaited", false));
        expect(yield* inbox.lastAsked(id, asker, false)).toBeUndefined();
        const given = yield* send(id, task("the task"));
        expect(yield* inbox.lastAsked(id, asker, true)).toEqual({
          ceiling: null,
          id: given,
          isOpen: true,
          report: null,
        });
        expect(yield* inbox.lastAsked(id, asker, false)).toBeUndefined();
        const asked = yield* send(id, question(asker, "a question"));
        const report = answerOf(id, "it is");
        yield* inbox.add(asker, report, reportKey(asked), OWN);
        expect(yield* inbox.lastAsked(id, asker, true)).toEqual({ ceiling: null, id: asked, isOpen: false, report });
        const next = yield* send(id, question(asker, "another"));
        yield* inbox.withhold(asker, reportKey(next));
        expect(yield* inbox.lastAsked(id, asker, true)).toEqual({
          ceiling: null,
          id: next,
          isOpen: false,
          report: null,
        });
        const settled = yield* send(id, question(asker, "one more"));
        yield* inbox.settle(settled);
        expect(yield* inbox.lastAsked(id, asker, true)).toEqual({
          ceiling: null,
          id: settled,
          isOpen: false,
          report: null,
        });

        const restart = { _tag: "Restart", calls: [], said: [], after: "failed" } as const;
        const continued = yield* send(id, { ...restart, by: { threadId: asker, isAwaited: true } });
        yield* send(id, restart);

        expect(yield* inbox.lastAsked(id, asker, true)).toEqual({
          ceiling: null,
          id: continued,
          isOpen: true,
          report: null,
        });
        expect(yield* inbox.unanswered(id)).toMatchObject([{ id: continued, askedBy: asker }]);
      }),
    );

    it.effect("give a script that runs its answers, and the agent those that it has not taken", () =>
      Effect.gen(function* () {
        const { inbox, ground, add, send, waiting, texts } = yield* all;
        const [id, asker] = [yield* add(), yield* add()];
        const asked = yield* send(id, question(asker, "a question"));
        yield* inbox.answerTo(asked, SCRIPT);
        expect(yield* inbox.scriptFor(asked, asker)).toBeUndefined();
        yield* ground.runs(asker, SCRIPT);
        expect(yield* inbox.scriptFor(asked, asker)).toBe(SCRIPT);
        expect(yield* inbox.unanswered(id)).toMatchObject([{ isForScript: true }]);

        const ceiling = [{ id: TokenId.make("theirs"), name: "Watchtower" }];
        const keep = (key: string) => inbox.keepFor(asker, answerOf(id, key), key, SCRIPT, ceiling);
        expect([yield* keep("taken"), yield* keep("taken"), yield* keep("left")]).toEqual([true, false, true]);
        expect(yield* texts(asker)).toEqual([]);
        expect([yield* inbox.takeKept(asker, "taken"), yield* inbox.takeKept(asker, "none")]).toEqual([ceiling, null]);
        yield* inbox.letGoOf(asker, SCRIPT, true);
        expect(yield* waiting(asker)).toMatchObject([{ message: { text: "left" }, isHeld: true, ceiling }]);
      }),
    );

    it.effect("tell a thread what happened once, in its order, with what is wanted of it by now", () =>
      Effect.gen(function* () {
        const { happenings, ground, add } = yield* all;
        const id = yield* add();
        const subscriptionId = yield* ground.subscription(id, "Look why");
        const event = {
          _tag: "Event",
          server: "sea",
          event: "tide",
          notes: ["As it was"],
          at: "now",
          data: "{}",
          cut: false,
          file: null,
        } as const;
        const emitted = { _tag: "Emitted", call: "a script", at: "now", text: "a result" } as const;
        const put = (key: string, same: string, happening: typeof emitted | typeof event, isTold = false) => {
          const from = happening._tag === "Event" ? subscriptionId : null;
          return happenings.add({ threadId: id, key, same, happening, subscriptionId: from, isTold, ceiling: null });
        };
        const untold = Effect.map(happenings.untold(id), ({ fitting }) => fitting);
        const isNews = Effect.map(happenings.waiting, (found) => found.find(({ threadId }) => threadId === id)?.isNews);
        yield* put("zero", "zero", event);
        const byItself = yield* isNews;
        yield* happenings.setTold(id, ["zero"]);
        expect([
          yield* put("one", "one", event),
          yield* put("one", "one", event),
          yield* put("two", "two", emitted),
          yield* put("shown", "three", emitted, true),
          // The thread was told of it in another way.
          yield* put("also", "three", emitted),
        ]).toEqual([true, false, true, true, true]);
        expect(yield* untold).toMatchObject([
          { key: "one", happening: event, note: "Look why", subscriptionId },
          { key: "two", happening: emitted, note: null, subscriptionId: null },
        ]);
        // What only happened outside is told apart from what a script of its own hands out.
        expect([byItself, yield* isNews]).toEqual([true, false]);
        yield* happenings.setTold(id, ["two"]);
        expect((yield* untold).map(({ key }) => key)).toEqual(["one"]);
        yield* put("gap", "gap", event);
        expect(yield* happenings.drop(subscriptionId)).toBe(2);
        expect(yield* untold).toEqual([]);
        expect(
          (yield* Effect.exit(
            happenings.add({
              ...OWN,
              threadId: NOBODY,
              key: "one",
              same: "one",
              happening: emitted,
              subscriptionId: null,
              isTold: false,
            }),
          ))._tag,
        ).toBe("Failure");
      }),
    );

    it.effect("have what was said in the order in which it was, each once, until it is taken away", () =>
      Effect.gen(function* () {
        const { add } = yield* all;
        const spoken = yield* SpokenStore;
        const [id, other] = [yield* add(), yield* add()];
        const recording = { attachmentId: AttachmentId.make("speech"), seconds: 2.5 };
        const said = (text: string) => ({ _tag: "User" as const, text, recording });
        const ceiling = markOf(TokenId.make("token")).ceiling;
        yield* spoken.add(id, said("one"), "sent:1", ceiling);
        yield* spoken.add(id, said("one again"), "sent:1", null);
        yield* spoken.add(id, said("two"), null, null, ModelId.make("demo/hears"));
        yield* spoken.add(id, said("three"), null, null);
        yield* spoken.add(other, said("elsewhere"), "sent:1", null);
        const [one, two, three] = yield* spoken.of(id);
        expect([one, two, three]).toMatchObject([
          { threadId: id, key: "sent:1", message: said("one"), ceiling, state: { _tag: "Writing" } },
          { key: null, message: said("two"), ceiling: null, state: { _tag: "Writing", model: "demo/hears" } },
          { message: said("three") },
        ]);
        expect(yield* spoken.has(id, "sent:1")).toBe(true);
        expect(yield* spoken.has(id, "sent:2")).toBe(false);
        yield* spoken.set(one?.id ?? "", { _tag: "Failed", detail: "away" });
        yield* spoken.set(two?.id ?? "", { _tag: "Written", text: "words" });
        yield* spoken.remove(three?.id ?? "");
        expect((yield* spoken.of(id)).map(({ state }) => state)).toEqual([
          { _tag: "Failed", detail: "away" },
          { _tag: "Written", text: "words" },
        ]);
        const among = (ids: ReadonlyArray<ThreadId>) =>
          ids.filter((thread) => thread === id || thread === other).length;
        expect(among(yield* spoken.threads)).toBe(2);
        yield* spoken.remove(two?.id ?? "");
        expect(among(yield* spoken.threads)).toBe(1);
      }),
    );

    it.effect("know which threads something waits for, whether it is a message or something that happened", () =>
      Effect.gen(function* () {
        const { store, inbox, happenings, add, send } = yield* all;
        const [both, held, none] = [yield* add(), yield* add(), yield* add()];
        const happening = { _tag: "Emitted", call: "a script", at: "now", text: "a result" } as const;
        const one = { key: "one", same: "one", happening, subscriptionId: null, isTold: false, ceiling: null };
        yield* happenings.add({ ...one, threadId: both });
        yield* happenings.add({ ...one, threadId: both, key: "two", same: "two" });
        yield* send(both, question(none, "hello", false), true);
        yield* send(both, question(none, "again", false), true);
        yield* send(held, question(none, "hello", false), true);
        yield* inbox.hold(held);
        yield* send(none, saying("hello"));
        const found = (yield* happenings.waiting).filter(({ threadId }) => [both, held, none].includes(threadId));
        expect(found.map(({ threadId, isMessage }) => [threadId, isMessage])).toEqual([
          [both, false],
          [both, true],
        ]);
        yield* Effect.forEach([both, held, none], (id) => store.setState(id, "idle"), { discard: true });
      }),
    );
  });
};
