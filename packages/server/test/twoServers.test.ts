// @module-tag database
import { databaseNow, now } from "@loft/database/time";
import type * as Thread from "@loft/domain/Thread";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { sendMessage } from "../src/actions/sendMessage.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { AgentSessions } from "../src/agent/AgentSessions.ts";
import { LiveThreads } from "../src/agent/LiveThreads.ts";
import { Changes } from "../src/changes/Changes.ts";
import { History } from "../src/history/History.ts";
import { Stopping } from "../src/site/Stopping.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, outcomeIn, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, startAnother, stopServer } from "./support/loft/loftTest.ts";
import { call, linesIn, make, programEnd, untilMade } from "./support/plain.ts";
import { childrenOf, withoutStatus } from "./support/threads.ts";

// Two servers on one database, as while a new version takes the place of the one before: `onServer` is on the first.

class Second extends Context.Service<Second, Effect.Success<ReturnType<typeof startAnother>>>()("test/Second") {}
const second = {
  run: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flatMap(Second, ({ run }) => run(effect)),
};

const itemsOf = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    const { state } = yield* (yield* Threads).get(id);
    const items = yield* (yield* History).itemsAfter(id, 0);
    return { state, tags: withoutStatus(items).map(({ content }) => content._tag) };
  });
/** Far less than a lease lasts: whoever waited for one to run out would be too late. */
const soon = (id: Thread.ThreadId, what: string, isSo: (seen: Effect.Success<ReturnType<typeof itemsOf>>) => boolean) =>
  itemsOf(id).pipe(waitUntil(`thread ${id} ${what}`, isSo));
const isAnswered = (count: number) => (seen: Effect.Success<ReturnType<typeof itemsOf>>) =>
  seen.state !== "running" && seen.tags.filter((tag) => tag === "Assistant").length >= count;
const say = (id: Thread.ThreadId, text: string) => sendMessage(id, { text, attachmentIds: [] });

layer(Layer.provideMerge(Layer.effect(Second, startAnother()), LoftThatStops()), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("has a message answered by the server that has the thread, whichever one it was sent to", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* second.run(say(id, "from the other one"));
        const seen = yield* soon(id, "answered again", isAnswered(2));
        expect(seen.tags).toEqual(["User", "Assistant", "User", "Assistant"]);
        expect((yield* second.run(Effect.flatMap(Threads, (threads) => threads.get(id)))).result).toBe("done");
      }),
    ),
  );

  it.effect("picks up a second committed message on its own lease when the sender dies before waking it", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        for (const count of [2, 3]) {
          yield* second.run(
            Effect.flatMap(Threads, (threads) => threads.enqueue(id, { source: "user", text: `message ${count}` })),
          );
          yield* soon(id, "recovered without a wake", isAnswered(count));
        }
      }),
    ),
  );

  it.effect("skips a retry delay when asked by another server", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const live = yield* LiveThreads;
        const waiting = yield* Effect.forkChild(live.waitToRetry(id, 120_000));
        const retry = yield* (yield* ThreadEvents).after(id, null).pipe(
          Stream.filter((event) => event._tag === "Live"),
          Stream.map((event) => event.live.retry),
          Stream.filter((one) => one !== undefined),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
        );
        yield* second.run(Effect.flatMap(Changes, ({ signal }) => signal({ kind: "retry", id, wait: retry.id })));
        yield* Fiber.join(waiting).pipe(waitFor("the other server to skip the delay"));
      }),
    ),
  );

  it.effect("retires a paused session and rejects its final write after another server takes over", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const threads = yield* Threads;
        const sessions = yield* AgentSessions;
        const previous = yield* Effect.scoped(sessions.get(id));
        yield* second.run(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`UPDATE thread_leases SET expires_at = ${databaseNow} WHERE thread_id = ${id}`;
            yield* Effect.scoped((yield* AgentSessions).get(id));
          }),
        );
        expect(yield* Effect.flip(previous.lease.guarded(threads.setState(id, "failed")))).toMatchObject({
          _tag: "LeaseLost",
        });
        expect(yield* Effect.flip(previous.over)).toMatchObject({ _tag: "LeaseLost" });
        expect((yield* threads.meta(id)).state).toBe("idle");
        yield* Effect.scoped(sessions.held(id)).pipe(
          waitUntil("the old session to close", (held) => held === undefined),
        );
      }),
    ),
  );

  it.effect("wakes a thread that the other server has for what comes there by itself", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* second.run(
          Effect.gen(function* () {
            const threads = yield* Threads;
            yield* threads.enqueue(id, { source: "event", happenings: [], ceiling: null, key: "wake:elsewhere" });
            yield* threads.enqueue(id, {
              source: "agent",
              text: "from another thread",
              by: { threadId: id, title: "other", isAwaited: false },
              sender: { threadId: id },
            });
            yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
          }),
        );
        const { tags } = yield* soon(id, "woken", isAnswered(2));
        expect(tags.filter((tag) => tag === "Assistant")).toHaveLength(2);
      }),
    ),
  );

  it.effect("stops an agent that the other server runs", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const started = yield* thread([env]);
        yield* start(started.id, `$ echo on >> ${env.cwd}/log; sleep 60`);
        yield* linesIn(`${env.cwd}/log`, 1);
        const id = started.id;
        yield* second.run(Effect.flatMap(AgentRunner, ({ stop }) => stop(id)));
        const { state } = yield* soon(id, "stopped", (seen) => seen.state !== "running");
        expect(state).not.toBe("running");
        expect((yield* (yield* Threads).get(id)).result).toBe("stopped");
        expect(yield* linesIn(`${env.cwd}/log`, 1)).toBe(1);
      }),
    ),
  );

  it.effect("stops a resting subagent's command on the other server without waking either agent", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const parent = yield* thread([env]);
        const pid = `${env.cwd}/pid`;
        const command = `echo $$ > ${pid}; sleep 60`;
        yield* start(parent.id, `& ${call("bash", { command, background: true })}`);
        yield* linesIn(pid, 1);
        const [child] = yield* childrenOf(parent.id).pipe(
          waitUntil(
            "the subagent to rest beside its command",
            ([one]) => one?.state === "idle" && one.leftCalls !== undefined,
          ),
        );
        const { id } = yield* Effect.fromNullishOr(child);
        const before = yield* itemsOf(id);
        yield* second.run(Effect.flatMap(AgentRunner, ({ stop }) => stop(parent.id)));
        expect((yield* (yield* Threads).get(id)).leftCalls).toBeUndefined();
        expect(yield* programEnd(pid)).toBe(true);
        expect(yield* itemsOf(id)).toEqual(before);
        expect((yield* itemsOf(parent.id)).tags).not.toContain("Report");
      }),
    ),
  );

  it.effect("has a shell go to the server where somebody types, and both show each line once", () =>
    Effect.gen(function* () {
      const { id, cwd } = yield* onServer(
        Effect.gen(function* () {
          const at = yield* environment((yield* zone).id);
          const { projectId } = yield* thread([at]);
          const terminals = yield* Terminals;
          const shell = yield* terminals.open(projectId, at);
          yield* terminals.write(shell.id, { _tag: "Input", data: `cd ${at.cwd}; echo > log\r` });
          yield* linesIn(`${at.cwd}/log`, 1);
          return { id: shell.id, cwd: at.cwd };
        }),
      );
      const type = (data: string) => Effect.flatMap(Terminals, ({ write }) => write(id, { _tag: "Input", data }));
      /** What somebody sees who looks at it all the time, up to a word. */
      const seen = (word: string) =>
        Effect.gen(function* () {
          let text = "";
          yield* (yield* Terminals).watch(id).pipe(
            Stream.filter((event) => event._tag === "Output"),
            Stream.map(({ bytes }) => new TextDecoder().decode(bytes)),
            Stream.takeUntil((more) => (text += more).includes(word)),
            Stream.runDrain,
            waitFor(`${word} in the terminal`, () => text),
          );
          return text;
        });
      const typing = Effect.fnUntraced(function* () {
        yield* second.run(type(`echo two-$((1+1)) | tee -a log\r`));
        yield* onServer(linesIn(`${cwd}/log`, 2));
        yield* onServer(type(`echo three-$((1+2)) | tee -a log\r`));
      });
      const [here, there] = yield* Effect.all([onServer(seen("three-3")), second.run(seen("three-3")), typing()], {
        concurrency: "unbounded",
      });
      for (const text of [here, there]) {
        expect(text.match(/two-2/g)).toHaveLength(1);
        expect(text.match(/three-3/g)).toHaveLength(1);
      }
      yield* second.run(Effect.flatMap(Terminals, ({ close }) => close(id)));
    }),
  );

  it.effect("sums up a conversation that rests at the other server", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        // There is nothing to sum up yet, which only a server that has the thread can say.
        expect(yield* second.run(Effect.flatMap(AgentRunner, ({ compact }) => compact(id)))).toBe(false);
      }),
    ),
  );

  it.effect("leaves out what somebody asked long ago, who is gone", () =>
    onServer(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const at = yield* environment((yield* zone).id);
        const working = yield* thread([at]);
        yield* sql`
        INSERT INTO thread_orders (thread_id, what, created_at)
        VALUES (${working.id}, '{"_tag":"Stop"}', ${yield* now} - interval '1 hour')
      `;
        yield* start(working.id, `$ echo on >> ${at.cwd}/log; sleep 3; echo over`);
        yield* linesIn(`${at.cwd}/log`, 1);
        // Hears of an order, and looks what there is.
        yield* second.run(Effect.flatMap(Changes, ({ signal }) => signal({ kind: "ordered", id: working.id })));
        const { tags } = yield* soon(working.id, "answered", isAnswered(3));
        expect(tags.slice(2)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
        expect(yield* sql`SELECT 1 FROM thread_orders`).toHaveLength(0);
      }),
    ),
  );

  it.effect.each(["sessions", "api_tokens", "limited_tokens"])("hears that somebody was signed out: %s", (table) =>
    onServer(
      Effect.gen(function* () {
        const heard = yield* second.run(
          Effect.gen(function* () {
            const { next } = yield* (yield* Changes).signals;
            yield* Effect.flatMap(SqlClient.SqlClient, (sql) => sql`DELETE FROM ${sql(table)}`);
            return yield* next.pipe(
              Effect.repeat({ until: ({ kind }) => kind === "signedOut" }),
              waitFor("a word of the other server", () => table),
            );
          }).pipe(Effect.scoped),
        );
        expect(heard.kind).toBe("signedOut");
      }),
    ),
  );

  it.effect("gives its threads to the other server once it is told to stop, and takes no more", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(thread());
      // Both begun after the other server was there, which has looked for work long ago.
      const { works, beside, folder } = yield* onServer(
        Effect.gen(function* () {
          const at = yield* environment((yield* zone).id);
          const [one, two] = [yield* thread([at]), yield* thread([at])];
          yield* start(one.id, `$ echo one >> ${at.cwd}/one; ${untilMade(`${at.cwd}/go-one`)}; echo it is over`);
          yield* start(two.id, `$ echo two >> ${at.cwd}/two; ${untilMade(`${at.cwd}/go-two`)}; echo it is over too`);
          yield* linesIn(`${at.cwd}/one`, 1);
          yield* linesIn(`${at.cwd}/two`, 1);
          // Its agent goes on without the call.
          yield* say(two.id, "meanwhile");
          yield* soon(two.id, "at rest beside its command", (seen) => seen.state !== "running");
          return { works: one.id, beside: two.id, folder: at.cwd };
        }),
      );
      const from = performance.now();
      yield* onServer(
        Effect.gen(function* () {
          yield* (yield* Stopping).begin;
          yield* (yield* AgentRunner).pause;
          yield* say(id, "after the signal");
        }),
      );
      yield* second.run(soon(id, "answered by the other one", isAnswered(2)));
      // Nobody has waited for a lease of half a minute.
      expect(performance.now() - from).toBeLessThan(20_000);
      yield* second.run(make(`${folder}/go-one`));
      const done = yield* second.run(soon(works, "gone on with by the other one", isAnswered(3)));
      expect(done.tags.slice(2)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
      yield* stopServer;
      yield* second.run(make(`${folder}/go-two`));
      const outcome = yield* second.run(outcomeIn(beside));
      expect(outcome.text).toContain("it is over too");
    }),
  );
});
