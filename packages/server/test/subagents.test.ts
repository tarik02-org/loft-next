// @module-tag database
import { ask } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, programEnd, reportsIn, resultOf } from "./support/plain.ts";
import { childrenOf, itemsOf, projectIn } from "./support/threads.ts";

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("brings the answers of subagents back to the agent, each once", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const started = yield* thread([env]);
        yield* start(started.id, "& $ echo here\n& say hi");
        const items = yield* quiet(started.id, 2);
        const children = yield* childrenOf(started.id);
        const parent = started;
        // They are started at once, in no order.
        expect(new Set(children.map(({ title }) => title))).toEqual(new Set(["$ echo here", "say hi"]));
        expect(children.map(({ projectId }) => projectId)).toEqual([parent.projectId, parent.projectId]);
        const reports = reportsIn(items);
        expect(new Set(reports.map(({ title, state }) => `${title}: ${state}`))).toEqual(
          new Set(["$ echo here: done", "say hi: done"]),
        );
        expect(reports).toHaveLength(2);
        expect(reports.find(({ title }) => title === "say hi")?.text).toContain("say hi");
        // The agent went on once it had them.
        expect(items.at(-1)?.content._tag).toBe("Assistant");
        expect(items.findLastIndex(({ content }) => content._tag === "Report")).toBeLessThan(items.length - 1);
      }),
    ),
  );

  it.effect("stops subagents with their agent, which is not woken by it", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const parent = yield* thread([env]);
        yield* start(parent.id, `& $ cd ${env.cwd}; echo $$ > pid; while true; do echo on >> log; sleep 0.1; done`);
        yield* linesIn(`${env.cwd}/log`, 2);
        yield* (yield* AgentRunner).stop(parent.id);
        const items = yield* quiet(parent.id, 0);
        const isStopped = yield* programEnd(`${env.cwd}/pid`);
        const reports = reportsIn([...items, ...(yield* itemsOf(parent.id, items.at(-1)?.position ?? 0))]);
        const states = (yield* childrenOf(parent.id)).map(({ state }) => state);
        expect(isStopped).toBe(true);
        expect(reports).toEqual([]);
        expect(states).toEqual(["idle"]);
      }),
    ),
  );

  it.effect("tells the agent that a person stopped its subagent", () =>
    onServer(
      Effect.gen(function* () {
        const { id: zoneId } = yield* zone;
        const env = yield* environment(zoneId);
        const parent = yield* thread([env]);
        yield* start(parent.id, `& $ echo > ${env.cwd}/log; sleep 60`);
        yield* linesIn(`${env.cwd}/log`, 1);
        const [child] = yield* childrenOf(parent.id);
        if (child !== undefined) {
          yield* (yield* AgentRunner).stop(child.id);
        }
        const reports = reportsIn(yield* quiet(parent.id, 1));
        expect(reports).toMatchObject([{ state: "stopped" }]);
      }),
    ),
  );

  it.effect("gets the answer of a subagent that worked while the server restarted, from the same subagent", () =>
    Effect.gen(function* () {
      const { id, cwd } = yield* onServer(
        Effect.gen(function* () {
          const { id: zoneId } = yield* zone;
          const env = yield* environment(zoneId);
          const parent = yield* thread([env]);
          yield* start(parent.id, `& $ cd ${env.cwd}; for i in 1 2 3 4 5; do echo $i >> log; sleep 0.4; done`);
          yield* linesIn(`${env.cwd}/log`, 2);
          return { id: parent.id, cwd: env.cwd };
        }),
      );
      yield* restart();
      const { reports, children, lines } = yield* onServer(
        Effect.gen(function* () {
          const items = yield* quiet(id, 1);
          return {
            reports: reportsIn(items),
            children: yield* childrenOf(id),
            lines: yield* linesIn(`${cwd}/log`, 1),
          };
        }),
      );
      expect(reports).toMatchObject([{ state: "done" }]);
      expect(children).toHaveLength(1);
      expect(lines).toBe(5);
    }),
  );

  it.effect("gives a subagent no subagents", () =>
    onServer(
      Effect.gen(function* () {
        const parent = yield* thread();
        yield* start(parent.id, "& & deeper");
        yield* quiet(parent.id, 1);
        const store = yield* ThreadStore;
        const children = yield* ask(store.children(parent.id));
        const grandchildren = [
          children.length,
          (yield* Effect.forEach(children, (child) => ask(store.children(child.id)))).flat().length,
        ];
        expect(grandchildren).toEqual([1, 0]);
      }),
    ),
  );

  it.effect("tells a task of an agent from a message of a person", () =>
    onServer(
      Effect.gen(function* () {
        const parent = yield* thread();
        yield* start(parent.id, "& first");
        yield* quiet(parent.id, 1);
        const [child] = yield* childrenOf(parent.id);
        if (child === undefined) {
          return yield* Effect.die(new Error("There is no subagent"));
        }
        yield* say(child.id, "a person asks");
        const items = [...(yield* itemsOf(parent.id)), ...(yield* itemsOf(child.id))];
        const senders = items.flatMap(({ content }) => (content._tag === "User" ? [[content.text, content.from]] : []));

        expect(senders).toEqual([
          ["test", undefined],
          ["& first", undefined],
          ["first", "agent"],
          ["a person asks", undefined],
        ]);
      }),
    ),
  );

  it.effect("gives subagents the model the settings say, and none that is turned off", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const { id: zoneId } = yield* zone;
        const project = yield* projectIn(zoneId, {
          name: "with subagents",
          settings: { subagentModel: ModelId.make("demo/small") },
        });
        const parent = yield* thread([], project.id);
        const child = (callId: string, model?: ModelId) =>
          Effect.map(
            threads.createChild({
              parentId: parent.id,
              callId: CallId.make(callId),
              title: "t",
              task: "t",
              work: model && { model },
            }),
            (made) => made.model,
          );
        const usual = yield* child("a");
        const chosen = yield* child("b", ModelId.make("demo/echo"));
        const refused = resultOf(yield* say(parent.id, call("delegate", { title: "t", task: "t", model: "off/one" })));
        const models = { usual, chosen, refused };
        expect(models).toMatchObject({ usual: "demo/small", chosen: "demo/echo", refused: { isError: true } });
      }),
    ),
  );
});
