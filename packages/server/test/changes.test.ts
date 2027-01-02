// @module-tag database
import { ask } from "@loft/database/Store";
import { waitUntil } from "@loft/domain/testing/waiting";
import { Topic } from "@loft/domain/Change";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { databaseNow, now } from "@loft/database/time";

import { Catalog } from "../src/catalog/Catalog.ts";
import { makeBoard } from "../src/changes/board.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest, runOutside } from "./support/loft/loftTest.ts";
import { toldBy } from "./support/toldBy.ts";

/** Tables of which people see nothing in a list, or whose changes show in another one's rows. */
const SILENT = [
  "access_codes",
  "access_tokens",
  // Read with the files that they are about, as somebody looks.
  "answered_mcp_servers",
  "api_tokens",
  "applied_upgrades",
  "attempts",
  "branches",
  "called_skill_files",
  "called_skills",
  // What is still to be told outside of the app, which shows none of it.
  "channel_sends",
  "contents",
  // One stays as it was shown. How its credentials are now is read with them.
  "credential_cards",
  // Their pages are told by themselves what is in them.
  "drafts",
  "effect_sql_migrations",
  "engine_sessions",
  "equipment_declined",
  "folder_reminders",
  "fork_points",
  "found_plugins",
  "item_parts",
  "items",
  "limited_tokens",
  "mcp_calls",
  "notices",
  "own_tls",
  "passkeys",
  // The list of plugins is told by itself.
  "plugin_builds",
  "plugin_publishers",
  "plugin_sources",
  "plugins_turned",
  "prepared",
  "projection_cursors",
  "projection_gone",
  "projections",
  "provider_health",
  "push_keys",
  "push_sends",
  "script_calls",
  "scripts",
  "search_texts",
  "seen_checkouts",
  "seen_images",
  "server_key",
  "session_parts",
  "sessions",
  "sign_ins",
  "silent_calls",
  "skill_files",
  // Whoever changes it touches its thread.
  "spoken_messages",
  "stored_files",
  "terminal_followers",
  "terminal_output",
  // Told by `appearance`, which counts each change to them.
  "themes",
  "thread_begins",
  "thread_leases",
  "thread_mcp_servers",
  "thread_orders",
  "turns",
  "uploads",
  "used_challenges",
  "views",
  "workspace_commands",
  "workspace_keys",
];

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells what changed and nothing else, after all topics at first", () =>
    Effect.gen(function* () {
      const { first, heard } = yield* toldBy(zone);
      expect(first).toEqual(expect.arrayContaining([...Topic.literals]));
      // Of plugins, those that run.
      expect(first).toContain("coding/links");
      expect(heard).toEqual(["zones"]);
    }),
  );

  it.effect("names the thread and the project that changed, and reads those alone", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const [one, other] = [yield* thread([], null, zoneId), yield* thread()];
      const [threads, projects] = [yield* Threads, yield* Projects];
      const ofThread = yield* toldBy(threads.update(one.id, { unread: false }));
      expect(ofThread.changes).toContainEqual({ topic: "threads", ids: [one.id], onlyUnread: true });
      const sql = yield* SqlClient.SqlClient;
      const both = yield* toldBy(
        sql.withTransaction(
          Effect.andThen(threads.update(one.id, { unread: true }), threads.update(one.id, { title: "Changed" })),
        ),
      );
      expect(both.changes).toContainEqual({ topic: "threads", ids: [one.id] });
      const ofProject = yield* toldBy(projects.equip(one.projectId, { attach: [env.id] }));
      // Its row is in a table of its own, and goes with the environment.
      const ofAttached = yield* toldBy(Effect.flatMap(Catalog, ({ removeEnvironment }) => removeEnvironment(env.id)));
      const begun = yield* toldBy(thread());
      const list = yield* ask((yield* ThreadStore).list);
      const seen = {
        one,
        ofThread: ofThread.heard.filter((news) => !news.endsWith(other.id)),
        ofProject: ofProject.heard,
        ofAttached: ofAttached.heard,
        begun: begun.heard.filter((news) => news === "threads" || news === "projects"),
        some: yield* ask((yield* ThreadStore).some([other.id, one.id])),
        inList: list.filter(({ id }) => id === one.id || id === other.id),
        project: yield* projects.some([one.projectId]),
        same: yield* projects.get(one.projectId),
      };
      expect(seen.ofThread).toEqual([`threads ${seen.one.id}`]);
      expect(seen.ofProject).toContain(`projects ${seen.one.projectId}`);
      expect(seen.ofAttached).toContain(`projects ${seen.one.projectId}`);
      // New ones are told by their rows too.
      expect(seen.begun).toEqual([]);
      expect(seen.some).toEqual(seen.inList);
      expect(seen.some).toHaveLength(2);
      expect(seen.project).toEqual([seen.same]);
    }),
  );

  it.effect("names the thread that a call goes on in beside its agent, as that begins and as it ends", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const sql = yield* SqlClient.SqlClient;
      // Another server is at it. This one looks now and then for calls that nobody is at, and would end what is made up.
      yield* sql`
        UPDATE thread_leases SET holder = gen_random_uuid(), epoch = epoch + 1, expires_at = ${databaseNow} + interval '1 hour'
        WHERE thread_id = ${id}
      `;
      const begun = yield* toldBy(
        sql`INSERT INTO left_calls (thread_id, call_id, n, tool, input, left_at) VALUES (${id}, 'c', 1, 'bash', '{}', ${yield* now})`,
      );
      const [between] = yield* ask((yield* ThreadStore).some([id]));
      const asked = yield* toldBy(sql`UPDATE left_calls SET needs_person = true WHERE thread_id::text = ${id}`);
      const [asking] = yield* ask((yield* ThreadStore).some([id]));
      const ended = yield* toldBy(sql`UPDATE left_calls SET outcome = '{}' WHERE thread_id::text = ${id}`);
      const [after] = yield* ask((yield* ThreadStore).some([id]));
      const seen = { id, begun: begun.heard, between, asked: asked.heard, asking, ended: ended.heard, after };
      expect(seen.begun).toEqual([`threads ${seen.id}`]);
      expect(seen.between?.leftCalls).toEqual([{ callId: "c", tool: "bash" }]);
      expect(seen.asked).toEqual([`threads ${seen.id}`]);
      expect(seen.asking?.leftCalls).toEqual([{ callId: "c", tool: "bash", needsPerson: true }]);
      expect(seen.ended).toEqual([`threads ${seen.id}`]);
      expect(seen.after).not.toHaveProperty("leftCalls");
    }),
  );

  it.effect("tells of the whole list once a row is removed, as others may have spoken of it", () =>
    Effect.gen(function* () {
      const from = yield* thread();
      const threads = yield* Threads;
      const fork = yield* threads.fork(from.id);
      const sql = yield* SqlClient.SqlClient;
      const { heard } = yield* toldBy(sql`DELETE FROM threads WHERE id = ${from.id}`);
      const seen = { from, fork, heard, some: yield* ask((yield* ThreadStore).some([from.id, fork.id])) };
      expect(seen.fork.forkedFrom).toMatchObject({ threadId: seen.from.id });
      expect(seen.heard).toContain("threads");
      // Who asks for one that is gone by then learns that, and the fork is from nowhere now.
      expect(seen.some).toMatchObject([{ id: seen.fork.id, forkedFrom: null }]);
    }),
  );

  it.effect("tells of the whole list where many rows changed at once", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const sql = yield* SqlClient.SqlClient;
      // The first may be told before the others came, and so several times where the database is slow: far more than are
      // told one by one, however they are parted.
      const many = 500;
      yield* sql`
        INSERT INTO projects (name, zone_id, created_at, touched_at)
        SELECT 'many ' || n, z.id, ${time}, ${time} FROM generate_series(1, ${many}::int) n, zones z WHERE z.is_usual
      `;
      const { heard } = yield* toldBy(sql`UPDATE projects SET name = name || '!' WHERE name LIKE 'many %'`);
      expect(heard).toContain("projects");
      expect(heard.length).toBeLessThan(many);
    }),
  );

  it.effect("tells of what something else wrote to the database", () =>
    Effect.gen(function* () {
      const { heard } = yield* toldBy(
        runOutside(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql`INSERT INTO policies (name, lines, is_level) VALUES ('from elsewhere', '[]', false)`,
          ),
        ),
      );
      expect(heard).toEqual(["policies"]);
    }),
  );

  it.effect("tells of presets both for a change to one and when a zone it holds in goes away", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const preset = yield* catalog.createPreset({
        name: "Dock",
        mode: "default",
        priority: 1,
        settings: { isQuiet: true },
        holds: [{ _tag: "Zone", zoneId }],
      });

      const removed = yield* toldBy(catalog.removeZone(zoneId));
      expect(removed.heard).toEqual(["presets", "zones"]);
      expect(yield* catalog.presets).toContainEqual({ ...preset, holds: [] });
      const changed = yield* toldBy(catalog.updatePreset(preset.id, { ...preset, mode: "enforced", holds: [] }));
      expect(changed.heard).toEqual(["presets"]);
    }),
  );

  it.effect("is silent about writes that change nothing people see", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { projectId } = yield* thread([env]);
      const sql = yield* SqlClient.SqlClient;
      const { heard } = yield* toldBy(
        Effect.gen(function* () {
          yield* sql`UPDATE zones SET name = name`;
          yield* sql`DELETE FROM requests WHERE false`;
          yield* sql`UPDATE projects SET layout = '{"a":1}' WHERE id::text = ${projectId}`;
        }),
      );
      expect(heard).toEqual([]);
    }),
  );

  it.effect("has nobody read a list again as somebody works in a sandbox, but as it falls asleep", () =>
    Effect.gen(function* () {
      const { id } = yield* environment((yield* zone).id);
      const sql = yield* SqlClient.SqlClient;
      const time = yield* now;
      yield* sql`
        INSERT INTO machines (environment_id, spec, from_template, kept, state, since, last_active_at, created_at)
        VALUES (${id}, '{}', '{}', true, 'hot', ${time}, ${time}, ${time})
      `;
      const its = sql`environment_id::text = ${id}`;
      const worked = yield* toldBy(
        sql`UPDATE machines SET last_active_at = last_active_at + interval '20 seconds' WHERE ${its}`,
      );
      const slept = yield* toldBy(sql`UPDATE machines SET state = 'cold', wanted = 'cold' WHERE ${its}`);
      expect(worked.heard).toEqual([]);
      expect(slept.heard).toEqual(["machines"]);
    }),
  );

  it.effect("tells shells of people from the terminals in which agents run commands", () =>
    Effect.gen(function* () {
      const { id: environmentId } = yield* environment((yield* zone).id);
      const { id: threadId, projectId } = yield* thread();
      const sql = yield* SqlClient.SqlClient;
      const time = yield* now;
      const heardOf = Effect.fnUntraced(function* (callId: string | null) {
        const id = crypto.randomUUID();
        const its = sql`id::text = ${id}`;
        const opened = yield* toldBy(sql`
          INSERT INTO terminals (id, environment_id, project_id, thread_id, call_id, title, state, started_at) VALUES (
            ${id}, ${environmentId}, ${projectId}, ${callId === null ? null : threadId}, ${callId}, 'tides', 'exited', ${time}
          )
        `);
        const ended = yield* toldBy(sql`UPDATE terminals SET exit_code = 1 WHERE ${its}`);
        const closed = yield* toldBy(sql`DELETE FROM terminals WHERE ${its}`);
        return [opened.heard, ended.heard, closed.heard];
      });
      expect(yield* heardOf("a call")).toEqual([["terminals"], ["terminals"], ["terminals"]]);
      const both = ["shells", "terminals"];
      expect(yield* heardOf(null)).toEqual([both, both, both]);
    }),
  );

  it.effect("watches every table that a list is made of", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const unwatched = yield* sql<{ name: string }>`
        SELECT c.relname AS name FROM pg_class c
        WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace AND NOT EXISTS (
          SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'loft_tell_values'
        ) ORDER BY name
      `;
      // A new table fails here until it is in `watchedTables.ts`, or in the list above.
      expect(unwatched.map(({ name }) => name)).toEqual(SILENT);
    }),
  );

  it.effect("keeps one piece for who reads slowly, however much is told", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.gen(function* () {
        const board = makeBoard<number>();
        const { take } = yield* board.read<ReadonlyArray<number>>((piece = [], news) => [...piece, news].slice(-2));
        for (let news = 1; news <= 1000; news += 1) {
          yield* board.tell(news);
        }
        const all = yield* take;
        const next = yield* Effect.forkChild(take, { startImmediately: true });
        const isWaiting = next.pollUnsafe() === undefined;
        yield* board.tell(7);
        return { all, isWaiting, after: yield* Fiber.join(next) };
      }).pipe(Effect.scoped);
      expect(seen).toEqual({ all: [999, 1000], isWaiting: true, after: [7] });
    }),
  );

  it.effect("gives who watches a thread slowly the newest of what is live, and all that is stored", () =>
    Effect.gen(function* () {
      const watched = yield* thread();
      const events = yield* ThreadEvents;
      const words: Array<string> = [];
      const positions: Array<number> = [];
      const publish = (text: string) => {
        const partial = { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null } as const;
        return events.publish({ _tag: "Live", threadId: watched.id, live: { partial, tools: [] } });
      };
      // It is busy with the first word until all others were told, and goes on until it has the last answer.
      const [isBusy, goesOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const hasAll = yield* Latch.make();
      let last = Infinity;
      yield* events.after(watched.id, null).pipe(
        Stream.runForEach((event) => {
          if (event._tag === "Live" && event.live.partial !== null) {
            words.push(event.live.partial.text);
            return Effect.andThen(Deferred.succeed(isBusy, undefined), Deferred.await(goesOn));
          }
          if (event._tag === "Turns") {
            positions.push(...event.turns.flatMap(({ items }) => items).map(({ position }) => position));
          }
          return (positions.at(-1) ?? 0) >= last ? hasAll.open : Effect.void;
        }),
        Effect.forkChild,
      );
      yield* Effect.andThen(publish("first"), Deferred.isDone(isBusy)).pipe(
        waitUntil("the reader to be busy", (isSo) => isSo),
      );
      for (let word = 1; word <= 500; word += 1) {
        yield* publish(`w${word}`);
      }
      yield* Deferred.succeed(goesOn, undefined);
      yield* Effect.sync(() => words.length).pipe(waitUntil("the newest word", (count) => count > 1));
      const slow = [...words];
      yield* say(watched.id, "more");
      const items = (yield* quiet(watched.id, 0)).map(({ position }) => position);
      last = items.at(-1) ?? 0;
      yield* (positions.at(-1) ?? 0) >= last ? Effect.void : hasAll.await;
      const stored = { items, seen: positions };
      expect(slow).toEqual(["first", "w500"]);
      expect(stored.items.length).toBeGreaterThan(3);
      expect(stored.seen).toEqual(stored.items);
    }),
  );
});
