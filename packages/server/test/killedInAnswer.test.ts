// @module-tag slow
// @module-tag database

import { now } from "@loft/database/time";
import { EngineId } from "@loft/domain/Engine";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { askedWith } from "./support/kits/asked.ts";
import { CLAUDE, turnOnClaudeIn } from "./support/kits/claude.ts";
import { forFile } from "./support/forFile.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";

// What a process that is gone has left of an answer, whichever engine was to give it.

/** In place of Anthropic, so slow that there is time to end the server in the middle of each answer. */
const api = await forFile(makeStandIn({ wordTime: 40 }));
const server = await forFile(makeSpawned());
await forFile(server.start);
await forFile(turnOnClaudeIn(server, api.url));

const ENGINES = ["pi", ...(hasProgram ? ["claude"] : [])].map((name) => EngineId.make(name));
let names = 0;
const begin = Effect.fnUntraced(function* (engine: EngineId) {
  const mark = `pears-${(names += 1)}`;
  const { id } = yield* server.loft["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model: CLAUDE.model,
    engine,
    effort: null,
    message: { text: `${mark} ${"pears ".repeat(100)}`, attachmentIds: [] },
  });
  yield* server.writes(id, 60);
  return { id, asked: () => askedWith(api, mark) };
});
const killed = Effect.fnUntraced(function* () {
  yield* server.kill();
  yield* server.start;
});
const rested = (id: ThreadId) =>
  server.loft["threads.some"]({ threadIds: [id] }).pipe(
    waitUntil("the thread at rest", ([row]) => row !== undefined && row.state !== "running"),
    Effect.map(([row]) => row?.state),
  );
const contentsOf = (id: ThreadId) => Effect.map(server.items(id), (all) => all.map(({ content }) => content));

it.live.each(ENGINES)(
  "has %s go on by itself once after the server was killed in an answer, and wait for the person after that",
  (engine) =>
    Effect.gen(function* () {
      const once = yield* begin(engine);
      yield* killed();
      expect(yield* rested(once.id)).toBe("idle");
      const contents = yield* contentsOf(once.id);
      // It has nothing of the answer before, which the model writes anew.
      expect(contents.filter(({ _tag }) => _tag !== "Failure").map(({ _tag }) => _tag)).toEqual([
        "User",
        "Restart",
        "Assistant",
      ]);
      expect(contents.every((content) => content._tag !== "Failure" || content.goesOn === true)).toBe(true);
      expect(once.asked()).toBe(2);

      const twice = yield* begin(engine);
      yield* killed();
      yield* server.writes(twice.id, 20);
      yield* killed();
      expect(yield* rested(twice.id)).toBe("failed");
      const last = (yield* contentsOf(twice.id)).at(-1);
      expect(last?._tag).toBe("Failure");
      expect(last).not.toHaveProperty("goesOn");
      expect(twice.asked()).toBe(2);
    }),
  6 * LONGEST_START,
);

it.live.each(ENGINES)(
  "does not have %s go on with what a person has stopped before the server was killed",
  (engine) =>
    Effect.gen(function* () {
      const { id, asked } = yield* begin(engine);
      // What `leftStops.ts` writes first: the server is gone before the agent has heard it.
      yield* server.onDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            INSERT INTO thread_orders (thread_id, what, created_at)
            VALUES (${id}, jsonb_build_object('_tag', 'Stopped'), ${yield* now})
          `;
        }),
      );
      yield* killed();
      expect(yield* rested(id)).toBe("idle");
      expect((yield* contentsOf(id)).map(({ _tag }) => _tag)).not.toContain("Restart");
      expect(asked()).toBe(1);
    }),
  3 * LONGEST_START,
);
