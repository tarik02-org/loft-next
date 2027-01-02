// @module-tag slow
// @module-tag database

import { EngineId } from "@loft/domain/Engine";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Environment from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { beforeAll, expect, it } from "@effect/vitest";

import { linesIn, make, programEnd, untilMade } from "./support/plain.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Spawned } from "./support/loft/spawnedServer.ts";
import { askedWith } from "./support/kits/asked.ts";
import { CLAUDE, turnOnClaudeIn } from "./support/kits/claude.ts";

const files = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provide(effect, NodeServices.layer);
/** In place of a vendor. It outlasts the server, and knows all that it was asked. */
let api: Effect.Success<ReturnType<typeof makeStandIn>>;
let server: Spawned;
let environment: Environment.Environment;
let dir: string;
// Not as the file is loaded: that happens too where all of its tests are left out, and then nothing would stop it.
beforeAll(
  () =>
    Effect.gen(function* () {
      api = yield* makeStandIn({ wordTime: 10 });
      server = yield* makeSpawned(WITH_LOCAL);
      yield* server.start;
      yield* turnOnClaudeIn(server, api.url);
      const zones = onlyIn(...(yield* server.loft["zones.list"]()).map(({ id }) => id));
      environment = yield* localAs(server.loft, {
        name: "env",
        zones,
      });
      dir = yield* files(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()));
    }),
  LONGEST_START,
);

const begin = Effect.fnUntraced(function* (engine: string, text: string) {
  return (yield* server.loft["threads.start"]({
    place: { parentId: null, environmentIds: [environment.id] },
    model: CLAUDE.model,
    engine: EngineId.make(engine),
    effort: null,
    message: { text, attachmentIds: [] },
  })).id;
});
const rested = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return yield* server.loft["threads.list"]().pipe(
    waitUntil(`thread ${id} at rest`, (threads) =>
      threads.some((thread) => thread.id === id && thread.state !== "running"),
    ),
  );
});
const contents = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* server.items(id)).map(({ content }) => content);
});

/** Looks all the time how the server is, until the answer is called: that tells what it said. */
const watching = Effect.fnUntraced(function* () {
  const said = new Set<string>();
  const look = server.health.pipe(
    Effect.map((health) => {
      if (health !== undefined) {
        said.add(`${health.status} ${health.text}`);
      }
    }),
  );
  const fiber = yield* Effect.forkDetach(Effect.repeat(look, Schedule.spaced("20 millis")));
  return {
    end: Effect.fnUntraced(function* () {
      yield* Fiber.interrupt(fiber);
      return [...said];
    }),
  };
});

it.live("ends an answer and leaves a command before it stops, and asks no model for anything twice", () =>
  Effect.gen(function* () {
    const engine = "pi";
    const log = `${dir}/${engine}`;
    const command = `echo ${engine}-begun >> ${log}; sleep 6; echo ${engine}-ended >> ${log}; echo it is over`;
    const works = yield* begin(engine, `! bash ${JSON.stringify({ command })}`);
    yield* files(linesIn(log, 1));
    // Two seconds of an answer, which is short enough to be listed as a whole.
    const words = `${engine}-pears `.repeat(200).trim();
    const speaks = yield* begin(engine, words);
    yield* server.writes(speaks, 100);

    const watched = yield* watching();
    yield* server.stop;
    yield* server.start;
    const said = yield* watched.end();
    yield* rested(speaks);
    yield* rested(works);

    expect(said).toContain('503 {"status":"stopping"}');
    const answered = yield* contents(speaks);
    expect(answered.map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
    expect(answered[1]).toMatchObject({ text: expect.stringContaining(words), error: null });
    expect(askedWith(api, `${engine}-pears`)).toBe(1);

    const done = yield* contents(works);
    expect(done.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    expect(done[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
    expect(yield* files(linesIn(log, 2))).toBe(2);
    // The call, and what is said once it is over.
    expect(askedWith(api, `${engine}-begun`)).toBe(2);
  }),
);

it.live("keeps what is sent while it stops for the next server, which answers it once", () =>
  Effect.gen(function* () {
    const speaks = yield* begin("pi", "figs ".repeat(300).trim());
    yield* server.writes(speaks, 100);
    const stopped = yield* Effect.forkChild(server.stop, { startImmediately: true });
    yield* server.health.pipe(waitUntil("the server to stop", (health) => health?.status === 503));
    const later = yield* begin("pi", "quinces");
    yield* Fiber.join(stopped);
    expect(askedWith(api, "quinces")).toBe(0);
    yield* server.start;
    yield* rested(later);
    expect((yield* contents(later)).map(({ _tag }) => _tag)).toEqual(["User", "Assistant"]);
    expect(askedWith(api, "quinces")).toBe(1);
  }),
);

it.live("stops an agent that a killed server has left, which nobody has yet", () =>
  Effect.gen(function* () {
    const log = `${dir}/left`;
    const command = `echo $$ >> ${log}; sleep 60; echo cherries >> ${log}`;
    const works = yield* begin("pi", `! bash ${JSON.stringify({ command })}`);
    yield* files(linesIn(log, 1));
    yield* server.kill("6 seconds");
    yield* server.start;
    yield* server.loft["threads.stop"]({ threadId: works });
    yield* rested(works);
    const seen = yield* contents(works);
    expect(seen.filter(({ _tag }) => _tag === "Assistant")).toHaveLength(1);
    expect(askedWith(api, "cherries")).toBe(1);
    // Its command too, which no call had taken up again.
    expect(yield* files(programEnd(log))).toBe(true);
  }),
);

it.live("waits for a command that nothing would hold, and keeps what it came to", () =>
  Effect.gen(function* () {
    const command = "echo plums; sleep 3; echo it is over";
    const works = yield* begin("pi", `! bash ${JSON.stringify({ at: "workspace", command })}`);
    yield* server
      .items(works)
      .pipe(waitUntil("the call", (items) => items.some(({ content }) => content._tag === "Assistant")));
    yield* server.stop;
    yield* server.start;
    yield* rested(works);
    const seen = yield* contents(works);
    expect(seen.map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
    expect(seen[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
  }),
);

it.live("does not wait for a person who is asked something, and has their answer after it", () =>
  Effect.gen(function* () {
    const asks = yield* begin(
      "pi",
      `! ask_person ${JSON.stringify({ questions: [{ name: "Tea", question: "Which tea?" }] })}`,
    );
    const open = server.loft["requests.open"]().pipe(
      Effect.map((all) => all.find(({ threadId }) => threadId === asks)),
      waitUntil("the question", (request) => request !== undefined),
    );
    const before = yield* open;
    const from = performance.now();
    yield* server.stop;
    // Far less than it would give an answer.
    expect(performance.now() - from).toBeLessThan(30_000);
    yield* server.start;
    const after = yield* open;
    expect(after.id).toBe(before.id);
    yield* server.loft["requests.answer"]({ requestId: after.id, answer: { _tag: "YouDecide" } });
    yield* rested(asks);
    expect((yield* contents(asks)).map(({ _tag }) => _tag)).toEqual(["User", "Assistant", "ToolResult", "Assistant"]);
  }),
);

/** How long the server took to stop, in milliseconds. */
const stopTakes = Effect.gen(function* () {
  const from = performance.now();
  yield* server.stop;
  return performance.now() - from;
});
/** Far less than the minute that it waits for what nobody could go on with. */
const A_MOMENT = 15_000;

it.live("keeps a stop that is pressed while it stops, and answers what is said after that", () =>
  Effect.gen(function* () {
    const log = `${dir}/pressed`;
    const command = `echo $$ >> ${log}; sleep 60; echo limes`;
    const works = yield* begin("pi", `! bash ${JSON.stringify({ command })}`);
    yield* files(linesIn(log, 1));
    // Holds the server up for some seconds, in which nobody has the other thread any more.
    const speaks = yield* begin("pi", "figs ".repeat(400).trim());
    yield* server.writes(speaks, 100);
    const stopped = yield* Effect.forkChild(server.stop, { startImmediately: true });
    yield* server.health.pipe(waitUntil("the server to stop", (health) => health?.status === 503));
    // oxlint-disable-next-line loft/tests-wait -- nobody says that a thread was given away
    yield* Effect.sleep("700 millis");
    yield* server.loft["threads.stop"]({ threadId: works });
    yield* Fiber.join(stopped);
    yield* server.start;
    yield* rested(works);
    const seen = yield* contents(works);
    expect(seen.filter(({ _tag }) => _tag === "Assistant")).toHaveLength(1);
    expect(yield* files(programEnd(log))).toBe(true);
    yield* server.loft["threads.send"]({ threadId: works, message: { text: "kiwis", attachmentIds: [] } });
    yield* server
      .items(works)
      .pipe(waitUntil("an answer", (items) => items.filter(({ content }) => content._tag === "Assistant").length > 1));
  }),
);

it.live.skipIf(!hasProgram)("leaves two commands of one step in a moment, which go on one after another", () =>
  Effect.gen(function* () {
    const log = `${dir}/two`;
    const commands = [
      `echo begun-1 >> ${log}; ${untilMade(`${log}-go`)}; echo ended-1 >> ${log}`,
      `echo begun-2 >> ${log}; echo ended-2 >> ${log}`,
    ];
    const works = yield* begin("claude", commands.map((command) => `! bash ${JSON.stringify({ command })}`).join("\n"));
    yield* files(linesIn(log, 1));
    const took = yield* stopTakes;
    yield* server.start;
    yield* files(make(`${log}-go`));
    yield* rested(works);
    const lines = yield* files(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(log)));
    expect(took).toBeLessThan(A_MOMENT);
    expect(lines.trim().split("\n")).toEqual(["begun-1", "ended-1", "begun-2", "ended-2"]);
  }),
);

it.live("does not wait for a script because of a command in the workspace that is over", () =>
  Effect.gen(function* () {
    const log = `${dir}/script`;
    const code = `await tools.bash({ at: "workspace", command: "echo hi" });
      return await tools.bash({ at: "env", command: "echo on >> ${log}; ${untilMade(`${log}-go`)}; echo it is over" });`;
    const works = yield* begin("pi", `! codemode ${JSON.stringify({ code })}`);
    yield* files(linesIn(log, 1));
    const took = yield* stopTakes;
    yield* server.start;
    yield* files(make(`${log}-go`));
    yield* rested(works);
    const seen = yield* contents(works);
    expect(took).toBeLessThan(A_MOMENT);
    expect(seen[2]).toMatchObject({ isError: false, text: expect.stringContaining("it is over") });
    expect(yield* files(linesIn(log, 1))).toBe(1);
  }),
);

it.live("does not wait for who follows a thread", () =>
  Effect.gen(function* () {
    const speaks = yield* begin("pi", "plums");
    yield* rested(speaks);
    // More than it will ever say.
    const follows = yield* Effect.forkChild(Effect.exit(server.writes(speaks, 1_000_000)), { startImmediately: true });
    yield* server.health.pipe(waitUntil("the server to answer", (health) => health?.status === 200));
    const took = yield* stopTakes;
    yield* Fiber.interrupt(follows);
    yield* server.start;
    expect(took).toBeLessThan(A_MOMENT);
  }),
);
