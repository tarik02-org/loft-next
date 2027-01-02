// @module-tag slow
// @module-tag database

import { EngineId } from "@loft/domain/Engine";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { beforeAll, describe, expect, it, beforeEach } from "@effect/vitest";

import { isAlone } from "../src/database/Database.ts";
import { askedWith } from "./support/kits/asked.ts";
import { CLAUDE, nextClaude, turnOnClaudeIn } from "./support/kits/claude.ts";
import { endsFirst } from "./support/kits/slowServer.ts";
import { linesIn, make, untilMade } from "./support/plain.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process } from "./support/loft/spawnedServer.ts";

const files = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, NodeServices.layer);

const rested = Effect.fnUntraced(function* (server: Process, id: Thread.ThreadId) {
  return yield* server.loft["threads.list"]().pipe(
    waitUntil(`thread ${id} at rest`, (threads) =>
      threads.some((thread) => thread.id === id && thread.state !== "running"),
    ),
  );
});
const contents = Effect.fnUntraced(function* (server: Process, id: Thread.ThreadId) {
  return (yield* server.items(id)).map(({ content }) => content);
});

/** A thread has one answer, which says all these words again. Of a text as long as that it shows the beginning. */
const hasWhole = Effect.fnUntraced(function* (server: Process, id: Thread.ThreadId, words: string) {
  const items = yield* server.items(id);
  expect(items.map(({ content }) => content._tag)).toEqual(["User", "Assistant"]);
  expect(items[1]?.content).toMatchObject({ error: null });
  const text = items[1]?.parts.find(({ path }) => path === "/text");
  expect(text?.size).toBeGreaterThanOrEqual(words.length);
});

/** How often a proxy asks how a server is. Many do that less often. */
const LOOKS = "1 second";

/**
 * Asks all the time, each time the next one of the servers that are ready, as a proxy does: it goes by what each said
 * last, and hears only a little later that one stops. It has seen the first of them by the time that this answers.
 */
const makeProxy = Effect.fnUntraced(function* (servers: readonly [Process, ...ReadonlyArray<Process>]) {
  const ready = new Set<Process>();
  const seen = { asked: 0, failures: Array<string>() };
  let turn = 0;
  const look = (server: Process) =>
    Effect.gen(function* () {
      const health = yield* server.health;
      if (health?.status === 200) {
        ready.add(server);
      } else {
        ready.delete(server);
      }
    });
  const ask = Effect.gen(function* () {
    const open = servers.filter((server) => ready.has(server));
    turn += 1;
    const next = open[turn % Math.max(open.length, 1)];
    if (next === undefined) {
      seen.failures.push("no server was ready");
      return;
    }
    seen.asked += 1;
    yield* next.loft["threads.list"]().pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          seen.failures.push(`the ${next === servers[0] ? "old" : "new"} one: ${String(error)}`);
        }),
      ),
    );
  });
  const sees = (server: Process) =>
    Effect.sync(() => ready.has(server)).pipe(waitUntil("the proxy to see a server", (is) => is));
  const looking = yield* Effect.forEach(
    servers,
    (server) => Effect.forkDetach(Effect.repeat(look(server), Schedule.spaced(LOOKS))),
    { concurrency: "unbounded" },
  );
  yield* sees(servers[0]);
  const asking = yield* Effect.forkDetach(Effect.repeat(ask, Schedule.spaced("10 millis")));
  return {
    sees,
    /** Answers with how often it asked, and what failed. */
    end: Effect.fnUntraced(function* () {
      yield* Fiber.interruptAll([asking, ...looking]);
      return seen;
    }),
  };
});

/** A page of the app that is open. */
const pageOf = ({ host, headers }: Process) =>
  Effect.acquireRelease(
    Effect.sync(() => new WebSocket(`ws://${host}/api/rpc`, { headers: headers() })),
    (socket) =>
      Effect.sync(() => {
        socket.close();
      }),
  );
const isIn = (page: WebSocket, state: number) =>
  Effect.sync(() => page.readyState).pipe(waitUntil(`a page to be ${state}`, (now) => now === state));

describe("a server that takes the place of another one", () => {
  const setUp = Effect.fnUntraced(function* () {
    /** In place of a vendor. It outlasts the servers, and knows all that it was asked. */
    const api = yield* makeStandIn({ wordTime: 10 });
    // Far less than the answers here take: only another server beside it has one wait for them.
    const old = yield* makeSpawned({ ...WITH_LOCAL, LOFT_STOP_PATIENCE: "1 second" });
    yield* old.start;
    yield* turnOnClaudeIn(old, api.url);
    const zones = onlyIn(...(yield* old.loft["zones.list"]()).map(({ id }) => id));
    const environment = yield* localAs(old.loft, {
      name: "env",
      zones,
    });
    const dir = yield* files(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()));
    return { api, old, environment, dir };
  });
  let young: Process | undefined;
  let made: Effect.Success<ReturnType<typeof setUp>>;
  beforeAll(
    () =>
      Effect.gen(function* () {
        made = yield* setUp();
      }),
    2 * LONGEST_START,
  );
  // Also after a test that failed halfway: the next one begins with the first server alone.
  beforeEach(
    () =>
      Effect.addFinalizer(() =>
        Effect.orDie(
          Effect.gen(function* () {
            yield* young?.leave ?? Effect.void;
            young = undefined;
            if (!made.old.isRunning()) {
              yield* made.old.start;
            }
          }),
        ),
      ),
    2 * LONGEST_START,
  );

  const begin = Effect.fnUntraced(function* (server: Process, engine: string, text: string) {
    return (yield* server.loft["threads.start"]({
      place: { parentId: null, environmentIds: [made.environment.id] },
      model: CLAUDE.model,
      engine: EngineId.make(engine),
      effort: null,
      message: { text, attachmentIds: [] },
    })).id;
  });

  it.live.skipIf(!hasProgram)("refuses no request, and goes on with what the old one was at", () =>
    Effect.gen(function* () {
      const engine = "claude";
      const { old, dir } = made;
      const log = `${dir}/${engine}`;
      const command = `echo ${engine}-begun >> ${log}; sleep 6; echo ${engine}-ended >> ${log}; echo it is over`;
      const works = yield* begin(old, engine, `! bash ${JSON.stringify({ command })}`);
      yield* files(linesIn(log, 1));
      // Some seconds of an answer, which is short enough to be listed as a whole.
      const words = `${engine}-pears ${"or ".repeat(600)}`.trim();
      const speaks = yield* begin(old, engine, words);
      yield* old.writes(speaks, 100);

      const next = yield* old.beside;
      young = next;
      const proxy = yield* makeProxy([old, next]);
      yield* next.start;
      yield* proxy.sees(next);
      // While both are there, the new one leaves alone what the old one has.
      expect(askedWith(made.api, `${engine}-pears`)).toBe(1);
      const stopped = yield* Effect.forkChild(old.stop, { startImmediately: true });
      const later = yield* begin(next, engine, `${engine}-quinces`);
      yield* rested(next, later);
      yield* Fiber.join(stopped);
      yield* rested(next, speaks);
      yield* rested(next, works);
      const { asked, failures } = yield* proxy.end();

      expect(failures).toEqual([]);
      expect(asked).toBeGreaterThan(20);

      const answered = yield* contents(next, speaks);
      expect(answered.map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
      expect(answered[1]).toMatchObject({ text: expect.stringContaining(words), error: null });
      expect(askedWith(made.api, `${engine}-pears`)).toBe(1);

      const done = yield* contents(next, works);
      expect(done.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
      expect(done[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
      expect(yield* files(linesIn(log, 2))).toBe(2);
      // The call, and what is said once it is over.
      expect(askedWith(made.api, `${engine}-begun`)).toBe(2);
    }),
  );

  it.live.each(hasProgram ? ["claude", "pi"] : ["pi"])("lets a call of an MCP server end first: %s", (engine) =>
    Effect.gen(function* () {
      const next = yield* made.old.beside;
      young = next;
      const tags = yield* endsFirst(made.old, next, (text) =>
        begin(made.old.isRunning() ? made.old : next, engine, text),
      );
      expect(tags).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    }),
  );

  it.live.skipIf(!hasProgram)("lets it end first where the new one brings another build of the engine along", () =>
    Effect.gen(function* () {
      const next = yield* made.old.besideWith({ LOFT_PLUGINS_DIR: yield* files(nextClaude) });
      young = next;
      const tags = yield* endsFirst(made.old, next, (text) =>
        begin(made.old.isRunning() ? made.old : next, "claude", text),
      );
      expect(tags).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    }),
  );

  it.live("finishes a long answer for the new one, which has the pages and all other threads meanwhile", () =>
    Effect.gen(function* () {
      const { api, old, dir } = made;
      const [log, go] = [`${dir}/beside`, `${dir}/go-beside`];
      const command = `echo begun >> ${log}; ${untilMade(go)}; echo it is over`;
      const beside = yield* begin(old, "pi", `! bash ${JSON.stringify({ command })}`);
      yield* files(linesIn(log, 1));
      // Its agent goes on without the command.
      yield* old.loft["threads.send"]({ threadId: beside, message: { text: "meanwhile", attachmentIds: [] } });
      yield* rested(old, beside);
      const words = `gages ${"or ".repeat(2500)}`.trim();
      const speaks = yield* begin(old, "pi", words);
      yield* old.writes(speaks, 100);

      const next = yield* old.beside;
      young = next;
      yield* next.start;
      const came = Array<string>();
      const note = (what: string) => Effect.sync(() => void came.push(what));
      const page = yield* pageOf(old);
      yield* isIn(page, WebSocket.OPEN);

      const stopped = yield* Effect.forkChild(Effect.andThen(old.stop, note("the old one has ended")), {
        startImmediately: true,
      });
      yield* next.loft["threads.send"]({ threadId: beside, message: { text: "quinces", attachmentIds: [] } });
      yield* contents(next, beside).pipe(
        waitUntil("an answer of the new one", (all) =>
          all.some((one) => one._tag === "Assistant" && one.text.includes("quinces")),
        ),
      );
      yield* note("the new one has answered in a thread with a command");
      yield* isIn(page, WebSocket.CLOSED);
      // Nor does the old one take it again.
      yield* isIn(yield* pageOf(old), WebSocket.CLOSED);
      yield* note("the page has left the old one");
      yield* Fiber.join(stopped);
      expect(came).toEqual([
        "the new one has answered in a thread with a command",
        "the page has left the old one",
        "the old one has ended",
      ]);

      yield* rested(next, speaks);
      yield* hasWhole(next, speaks, words);
      expect(askedWith(api, "gages")).toBe(1);
      yield* files(make(go));
      const ended = yield* contents(next, beside).pipe(
        waitUntil("the end of the command", (all) => all.some((one) => one._tag === "Outcome")),
      );
      expect(ended.find((one) => one._tag === "Outcome")).toMatchObject({
        state: "done",
        text: expect.stringContaining("it is over"),
      });
      expect(yield* files(linesIn(log, 1))).toBe(1);
    }),
  );

  it.live("has a third one come while the first still answers, and the second end without waiting for that", () =>
    Effect.gen(function* () {
      const { api, old } = made;
      const [second, third] = [yield* old.beside, yield* old.beside];
      yield* Effect.addFinalizer(() => Effect.orDie(second.leave));
      young = third;
      yield* Effect.all([second.start, third.start], { concurrency: "unbounded" });
      const words = `bullaces ${"or ".repeat(2500)}`.trim();
      const speaks = yield* begin(old, "pi", words);
      yield* old.writes(speaks, 100);
      const stopped = yield* Effect.forkChild(old.stop, { startImmediately: true });
      yield* second.stop;
      expect(stopped.pollUnsafe()).toBeUndefined();
      yield* Fiber.join(stopped);
      yield* rested(third, speaks);
      yield* hasWhole(third, speaks, words);
      expect(askedWith(api, "bullaces")).toBe(1);
    }),
  );

  it.live("answers until a proxy has seen that it stops, though no agent is at work", () =>
    Effect.gen(function* () {
      const { old } = made;
      const next = yield* old.beside;
      young = next;
      const proxy = yield* makeProxy([old, next]);
      yield* next.start;
      yield* proxy.sees(next);
      const stopped = yield* Effect.forkChild(old.stop, { startImmediately: true });
      // What still comes to the old one is not lost there.
      const sent = yield* begin(old, "pi", "sloes");
      yield* rested(next, sent);
      yield* Fiber.join(stopped);
      const { asked, failures } = yield* proxy.end();

      expect(failures).toEqual([]);
      expect(asked).toBeGreaterThan(20);
      expect((yield* contents(next, sent)).map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
      expect(askedWith(made.api, "sloes")).toBe(1);
    }),
  );

  it.live("goes on by itself with what a server was at that is gone without a word", () =>
    Effect.gen(function* () {
      const { old, dir } = made;
      const next = yield* old.beside;
      young = next;
      yield* next.start;
      // Begun after the other one was there, which has looked for work long ago.
      const log = `${dir}/killed`;
      const command = `echo begun >> ${log}; sleep 4; echo ended >> ${log}; echo it is over`;
      const works = yield* begin(old, "pi", `! bash ${JSON.stringify({ command })}`);
      yield* files(linesIn(log, 1));
      yield* old.kill();
      yield* rested(next, works);
      const done = yield* contents(next, works);
      expect(done.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
      expect(done[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
      expect(yield* files(linesIn(log, 2))).toBe(2);
    }),
  );

  it.live("works on a database that a newer version has added to, also when it starts there again", () =>
    Effect.gen(function* () {
      const { old } = made;
      const speaks = yield* begin(old, "pi", "damsons ".repeat(200).trim());
      yield* old.writes(speaks, 100);
      // What a migration may do: it only adds, and the version before does not know of it.
      yield* old.onDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`ALTER TABLE threads ADD COLUMN of_tomorrow text NOT NULL DEFAULT 'later'`;
          yield* sql`ALTER TABLE items ADD COLUMN of_tomorrow jsonb`;
          yield* sql`CREATE TABLE things_of_tomorrow (thread_id uuid PRIMARY KEY REFERENCES threads (id) ON DELETE CASCADE)`;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (9999, 'Tomorrow')`;
        }).pipe((all) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(all))),
      );
      yield* rested(old, speaks);
      expect((yield* contents(old, speaks)).map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
      expect(askedWith(made.api, "damsons")).toBe(1);

      // A migration that takes something away has to wait for this.
      expect(yield* old.onDatabase(isAlone)).toBe(false);
      yield* old.stop;
      yield* old.onDatabase(isAlone.pipe(waitUntil("nobody to listen", (alone) => alone)));
      yield* old.start;
      const again = yield* begin(old, "pi", "medlars");
      yield* rested(old, again);
      expect((yield* contents(old, again)).map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
    }),
  );

  it.live("does not wait for an answer beside one that stops too", () =>
    Effect.gen(function* () {
      const { old } = made;
      const next = yield* old.beside;
      young = next;
      yield* next.start;
      const speaks = yield* begin(old, "pi", `cherries ${"or ".repeat(9000)}`.trim());
      yield* old.writes(speaks, 100);
      const [took] = yield* Effect.timed(Effect.all([old.stop, next.stop], { concurrency: "unbounded" }));
      // A minute and a half of an answer, which each of them would wait for if it took the other one for the next.
      expect(Duration.toSeconds(took)).toBeLessThan(30);
    }),
  );
});
