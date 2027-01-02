// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { LOFT } from "@loft/domain/Subscription";
import type { MessageItem, ThreadState } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import { databaseNow, now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import { acquireLease } from "../src/agent/threadLease.ts";
import { placeParty } from "../src/history/Mark.ts";
import { answeredKey, reportKey, triedKey } from "../src/history/ThreadInbox.ts";
import { SpokenStoreLive } from "../src/history/SpokenStoreLive.ts";
import { makeThreadInbox, ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { HappeningStore } from "../src/threads/HappeningStore.ts";
import { HappeningStoreLive } from "../src/threads/HappeningStoreLive.ts";
import { makeWaitingQueries } from "../src/threads/WaitingLive.ts";
import { makeThreadsOver } from "./support/kits/threadsHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { projectRow } from "./support/loft/threadRow.ts";

// What only the tables show. What it promises beside that is in `threadStoresLive.test.ts`.

const Stores = Layer.mergeAll(ThreadStoreLive, ThreadInboxLive, SpokenStoreLive, HappeningStoreLive);
const here = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const over = makeThreadsOver(
    yield* Effect.context<Layer.Success<typeof Stores> | SqlClient.SqlClient>(),
    projectRow(sql),
  );
  return { sql, thread: over.thread, id: yield* over.thread(), ...(yield* over.server) };
});
const textOf = (message: MessageItem) => (message._tag === "User" ? message.text : message._tag);

const recordSql = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  const statements: Array<string> = [];
  return Effect.map(
    effect.pipe(
      Effect.provideService(Statement.CurrentTransformer, (statement) =>
        Effect.sync(() => {
          statements.push(statement.compile()[0]);
          return statement;
        }),
      ),
    ),
    (result) => ({ result, statements }),
  );
};

layer(Layer.provideMerge(Stores, MigratedDatabase))("the tables of what threads are told", (it) => {
  it.effect("will not settle a question or claim its report key after losing the answering lease", () =>
    Effect.gen(function* () {
      const { sql, id: asker, thread, threads, inbox, tell, takes, says, pending, subagents } = yield* here;
      const id = yield* thread();
      yield* tell(asker, id, "Is the lamp lit?", { isAwaited: true });
      yield* takes(id);
      yield* says(id, "No");
      const answering = yield* threads.get(id);
      const old = yield* acquireLease(id, crypto.randomUUID());
      yield* sql`UPDATE thread_leases SET expires_at = ${databaseNow} WHERE thread_id = ${id}`;
      const current = yield* acquireLease(id, crypto.randomUUID());

      const stale = yield* Effect.result(subagents.report(answering, false, old.guarded));
      expect(yield* pending(asker)).toEqual([]);
      expect(yield* inbox.unanswered(id)).toHaveLength(1);
      expect(stale).toMatchObject({ _tag: "Failure", failure: { _tag: "LeaseLost" } });

      yield* says(id, "Yes");
      yield* subagents.report(answering, false, current.guarded);
      expect(yield* inbox.unanswered(id)).toEqual([]);
      expect(yield* pending(asker)).toMatchObject([{ message: { _tag: "Report", text: "Yes" } }]);
    }),
  );

  it.effect("has those that are put last wait behind all others", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      for (const text of ["first", "second", "third"]) {
        yield* inbox.add(id, { _tag: "User", text }, null, { ceiling: null });
      }
      const [first = "", second = "", third = ""] = yield* inbox.idsWaiting(id);
      yield* inbox.putLast([first, second]);
      expect(yield* inbox.idsWaiting(id)).toEqual([third, first, second]);
    }),
  );

  it.effect("knows of those that nobody has read which still come, and which were stopped", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      yield* inbox.add(id, { _tag: "User", text: "first" }, "chat:pier:1", { ceiling: null });
      yield* inbox.hold(id);
      yield* inbox.add(id, { _tag: "User", text: "second" }, "chat:pier:2", { ceiling: null });
      const party = placeParty(id, { plugin: PluginId.make("chat"), key: "dock", name: "Dock" });
      yield* inbox.add(id, { _tag: "User", text: "third" }, "chat:dock:1", { ceiling: [party] });
      yield* inbox.takeBack(id, party.id);
      yield* inbox.add(id, { _tag: "User", text: "fourth" }, "chat:dock:2", { ceiling: [party] });
      yield* inbox.setDelivered((yield* inbox.idsWaiting(id)).at(-1) ?? "");
      const both = yield* inbox.countUnread(id, ["chat:pier:1", "chat:pier:2"]);
      const taken = yield* inbox.countUnread(id, ["chat:dock:1", "chat:dock:2", "chat:dock:3"]);
      expect(both).toEqual({ coming: 1, stopped: 1 });
      expect(taken).toEqual({ coming: 0, stopped: 1 });
    }),
  );

  it.effect("keeps each submitted instruction update until taken, even after reopening, and drops returned ones", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      const submit = Effect.fnUntraced(function* (text: string) {
        yield* inbox.add(id, { _tag: "User", text }, null, { ceiling: null });
        const message = (yield* inbox.idsWaiting(id)).at(-1) ?? "";
        yield* inbox.setInstructions(message, { _tag: "Instructions", text });
        yield* inbox.setDelivered(message);
        return message;
      });
      const first = yield* submit("Use tabs.");
      const second = yield* submit("Use spaces.");
      const reopened = yield* makeThreadInbox();
      expect(yield* reopened.instructionsWith(second)).toEqual({ _tag: "Instructions", text: "Use spaces." });
      yield* reopened.giveBack(id, second);
      expect(yield* reopened.instructionsWith(second)).toBeUndefined();
      expect((yield* reopened.take(id, first, 1))?.instructions).toEqual({ _tag: "Instructions", text: "Use tabs." });
      expect((yield* reopened.take(id, second, 2))?.instructions).toBeNull();
    }),
  );

  it.effect("has what was tried once wait again, unless an agent has taken it", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      const restart = Effect.gen(function* () {
        yield* inbox.add(id, { _tag: "Restart", calls: [], said: [] }, null, { ceiling: null });
        const message = (yield* inbox.idsWaiting(id)).at(-1) ?? "";
        yield* inbox.setDelivered(message);
        return message;
      });
      const [taken, tried] = [yield* restart, yield* restart, yield* restart];
      yield* inbox.withhold(id, triedKey(taken));
      yield* inbox.withhold(id, triedKey(tried));
      yield* inbox.take(id, taken, 1);
      expect(yield* inbox.retry(id)).toEqual([tried]);
      expect(yield* inbox.idsWaiting(id)).toEqual([tried]);
    }),
  );

  it.effect("lets go of a message, and keeps the notes that were to go with it for the next one", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      yield* inbox.add(id, { _tag: "Restart", calls: [], said: [] }, null, { ceiling: null });
      yield* inbox.add(id, { _tag: "User", text: "a note", wake: false }, null, { ceiling: null });
      const [restart = "", note = ""] = yield* inbox.idsWaiting(id);
      yield* inbox.attachNotes(restart, [note]);
      yield* inbox.setDelivered(restart);
      expect(yield* inbox.idsWaiting(id)).toEqual([]);

      yield* inbox.discard(restart);
      expect((yield* inbox.waiting(id)).fitting).toMatchObject([{ id: note, isHeld: false }]);
      expect(yield* inbox.take(id, restart, 1)).toBeUndefined();
    }),
  );

  it.effect("knows what no agent has taken, also of what its engine has by now, and not what was lost on the way", () =>
    Effect.gen(function* () {
      const { inbox, store, id } = yield* here;
      const untaken = Effect.map(inbox.untaken(id), (all) => all.map(({ message }) => textOf(message)));
      const send = Effect.fnUntraced(function* (text: string) {
        yield* inbox.add(id, { _tag: "User", text }, null, { ceiling: null });
        return (yield* inbox.idsWaiting(id)).at(-1) ?? "";
      });
      yield* store.setState(id, "running");
      const [first, second, beside] = [yield* send("first"), yield* send("second"), yield* send("beside")];
      yield* inbox.release([second, beside], 1_000);
      expect(yield* untaken).toEqual(["first", "second", "beside"]);
      yield* inbox.setDelivered(first);
      const early = yield* untaken;
      yield* store.setState(id, "failed");
      const failed = yield* untaken;
      yield* store.setState(id, "idle");
      const done = yield* untaken;
      yield* store.setState(id, "running");
      yield* TestClock.adjust("1 second");
      yield* inbox.setDelivered(second);
      yield* inbox.take(id, second, 7);
      yield* inbox.place(beside, 8);
      expect([early, failed, done]).toEqual([
        ["first", "second", "beside"],
        ["first", "second", "beside"],
        ["second", "beside"],
      ]);
      expect(yield* untaken).toEqual([]);
    }),
  );

  it.effect("is no work that was left behind once the thread has failed, until something sets it running again", () =>
    Effect.gen(function* () {
      const { inbox, store, id } = yield* here;
      const server = crypto.randomUUID();
      yield* acquireLease(id, server);
      yield* inbox.add(id, { _tag: "User", text: "Light the lamp" }, null, { ceiling: null });
      const isLeft = Effect.map(store.leftBehind(server), (all) => all.some((one) => one.id === id));
      const seen: Array<readonly [ThreadState, boolean]> = [];
      for (const state of ["running", "failed", "running"] as const) {
        yield* store.setState(id, state);
        seen.push([state, yield* isLeft]);
      }
      expect(seen).toEqual([
        ["running", true],
        ["failed", false],
        ["running", true],
      ]);
    }),
  );

  it.effect("holds one no more that an engine was given, which nobody can take back then", () =>
    Effect.gen(function* () {
      const { inbox, store, id } = yield* here;
      yield* inbox.add(id, { _tag: "User", text: "held" }, null, { ceiling: null });
      yield* inbox.hold(id);
      const held = yield* inbox.untaken(id);
      yield* store.setState(id, "running");
      yield* inbox.setDelivered(held[0]?.id ?? "");
      const given = yield* inbox.untaken(id);
      expect([held, given].map((all) => all.map(({ isHeld }) => isHeld))).toEqual([[true], [false]]);
    }),
  );

  it.effect("tells what happened in the order in which it came, however much there was before", () =>
    Effect.gen(function* () {
      const { sql, id } = yield* here;
      const happenings = yield* HappeningStore;
      // The next ones have the numbers 99, 100 and 101.
      yield* sql`SELECT setval(pg_get_serial_sequence('thread_wakes', 'seq'), 98)`;
      for (const key of ["first", "second", "third"]) {
        const happening = { _tag: "Emitted", call: "a script", at: "now", text: key } as const;
        const row = { threadId: id, key, same: key, happening, subscriptionId: null, isTold: false, ceiling: null };
        yield* happenings.add(row);
      }
      expect((yield* happenings.untold(id)).fitting.map(({ key }) => key)).toEqual(["first", "second", "third"]);
    }),
  );

  it.effect("lets a thread go on that has a message nobody can read", () =>
    Effect.gen(function* () {
      const { sql, store, inbox, id, threads } = yield* here;
      yield* threads.setState(id, "running");
      yield* sql`INSERT INTO thread_inbox (thread_id, message, created_at) VALUES (${id}, '{"_tag":"Unheard of"}', ${yield* now})`;
      yield* threads.enqueue(id, { source: "user", text: "hello" });
      const { fitting: pending } = yield* inbox.waiting(id);
      expect(pending.map(({ message }) => textOf(message))).toEqual(["hello"]);
      expect(yield* threads.rest(id, "idle")).toBe(false);
      yield* Effect.forEach(pending, (one) => inbox.setDelivered(one.id));
      expect(yield* threads.rest(id, "idle")).toBe(true);
      expect((yield* store.workOf(id)).isUnfinished).toBe(false);
      // Else it would count as stopped by the person, and nothing could wake it.
      expect(yield* store.standing([id])).toEqual([{ id, is: "resting" }]);
      // It is not lost: a later version may read it.
      expect((yield* inbox.waiting(id)).broken).toHaveLength(1);
    }),
  );

  it.effect("has the agent go on where nothing waits but what nobody can read", () =>
    Effect.gen(function* () {
      const { sql, id, threads, rests, pending } = yield* here;
      yield* rests(id, "stopped");
      yield* sql`INSERT INTO thread_inbox (thread_id, message, held, created_at) VALUES (${id}, '{"_tag":"Unheard of"}', true, ${yield* now})`;
      yield* threads.goOn(id);
      expect((yield* pending(id)).map(({ message }) => message._tag)).toEqual(["Restart"]);
    }),
  );

  it.effect("reports unanswered latest tasks, post-report answered messages, and asked_by questions", () =>
    Effect.gen(function* () {
      const { store, inbox, id: parentId } = yield* here;
      const childId = yield* Effect.fromNullishOr(
        yield* store.addChild({ parentId, callId: CallId.make("c1"), title: "Worker", choice: undefined }),
      );
      yield* store.setState(childId, "idle");
      yield* inbox.add(childId, { _tag: "User", text: "first task", from: "agent" }, null, { ceiling: null });
      const [taskId = ""] = yield* inbox.idsWaiting(childId);
      expect(yield* inbox.unanswered(childId)).toMatchObject([{ id: taskId, askedBy: parentId, isTask: true }]);

      // Once the task is reported, unanswered is empty until a later answered: message arrives.
      yield* inbox.add(
        parentId,
        { _tag: "Report", threadId: childId, title: "Worker", state: "done", text: "done" },
        reportKey(taskId),
        { ceiling: null },
      );
      expect(yield* inbox.unanswered(childId)).toEqual([]);

      yield* TestClock.adjust("1 second");
      yield* inbox.add(childId, { _tag: "User", text: "late answer", from: "automation" }, answeredKey("req-1"), {
        ceiling: null,
      });
      const answeredId = (yield* inbox.idsWaiting(childId)).at(-1) ?? "";
      yield* inbox.add(
        childId,
        {
          _tag: "User",
          text: "side question",
          from: "agent",
          by: { threadId: parentId, title: "Lead", isAwaited: true },
        },
        null,
        { ceiling: null },
      );
      const questionId = (yield* inbox.idsWaiting(childId)).at(-1) ?? "";
      expect((yield* inbox.unanswered(childId)).map(({ id, isTask }) => ({ id, isTask }))).toEqual([
        { id: answeredId, isTask: true },
        { id: questionId, isTask: false },
      ]);

      // Once the answered: row is reported too, only the non-task question remains.
      yield* inbox.add(
        parentId,
        { _tag: "Report", threadId: childId, title: "Worker", state: "done", text: "done again" },
        reportKey(answeredId),
        { ceiling: null },
      );
      expect((yield* inbox.unanswered(childId)).map(({ id, isTask }) => ({ id, isTask }))).toEqual([
        { id: questionId, isTask: false },
      ]);
    }),
  );

  it.effect("reads thread and project names for wait labels only when referenced by Loft events", () =>
    Effect.gen(function* () {
      const { sql, id } = yield* here;
      const waiting = yield* makeWaitingQueries();
      const time = yield* now;
      const unrelatedProject = yield* projectRow(sql);
      const namedProject = yield* projectRow(sql);
      yield* sql`UPDATE projects SET name = 'Harbour' WHERE id = ${namedProject}`;
      const [namedThread] = yield* sql`
        INSERT INTO threads (project_id, title, model, created_at, updated_at)
        VALUES (${unrelatedProject}, 'Export API', 'demo/echo', ${time}, ${time})
        RETURNING id::text
      `;
      const targetThreadId = String(Reflect.get(namedThread ?? {}, "id"));

      // External subscription alone issues only 1 SQL query and never scans threads/projects.
      yield* sql`
        INSERT INTO subscriptions (thread_id, server, event, arguments, note, state, state_at, created_at)
        VALUES (${id}, 'tracker', 'issue.opened', '{}'::jsonb, 'watch', 'active', ${time}, ${time})
      `;
      const external = yield* recordSql(waiting.known([id]));
      expect(external.statements).toHaveLength(1);
      expect(external.result[0]?.own).toMatchObject([{ _tag: "Event", name: "tracker/issue.opened" }]);

      // Loft subscriptions with thread, project, and malformed links fetch only the referenced UUIDs.
      yield* sql`
        INSERT INTO subscriptions (thread_id, server, event, arguments, note, state, state_at, created_at)
        VALUES
          (${id}, ${LOFT}, 'thread.ended', ${JSON.stringify({ thread: `loft:thread/${targetThreadId}` })}::text::jsonb, 't', 'active', ${time}, ${time}),
          (${id}, ${LOFT}, 'thread.failed', ${JSON.stringify({ project: `loft:project/${namedProject}`, inside: true })}::text::jsonb, 'p', 'active', ${time}, ${time}),
          (${id}, ${LOFT}, 'thread.ended', '{"thread":"not-a-link"}'::jsonb, 'bad', 'active', ${time}, ${time})
      `;
      const loft = yield* recordSql(waiting.known([id]));
      expect(loft.statements).toHaveLength(3);
      expect(loft.statements[1]).toContain("WHERE id = ANY(");
      expect(loft.statements[2]).toContain("WHERE id = ANY(");
      expect(
        loft.result[0]?.own
          .filter(({ _tag }) => _tag === "Event")
          .map(({ name }) => name)
          .toSorted(),
      ).toEqual(
        [
          "tracker/issue.opened",
          "Export API ends",
          "A thread in Harbour, or inside it, fails",
          "A thread ends",
        ].toSorted(),
      );
    }),
  );
});
