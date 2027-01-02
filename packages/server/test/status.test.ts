// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { Threads } from "../src/threads/Threads.ts";
import { quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, startAnother } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { call, reportsIn } from "./support/plain.ts";
import { childrenOf, itemsOf, linkTo, startedBy } from "./support/threads.ts";

const api = await forFile(makeStandIn());

class Second extends Context.Service<Second, Effect.Success<ReturnType<typeof startAnother>>>()("test/Second") {}

/** What Loft itself wrote there. */
const asksIn = (items: ReadonlyArray<Thread.Item>) =>
  items.filter(({ content }) => content._tag === "User" && content.note !== undefined);
const tagsOf = (items: ReadonlyArray<Thread.Item>) => items.map(({ content }) => content._tag);

/** The only subagent of a thread, with what was said there. */
const childOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const [child] = yield* childrenOf(id);
  const { id: childId } = yield* Effect.fromNullishOr(child);
  return { id: childId, items: yield* itemsOf(childId) };
});

/** An agent that has started a thread, which listens to a third one and rests: nobody has told the first one anything. */
const listening = Effect.gen(function* () {
  const threads = yield* Threads;
  const asker = yield* thread();
  const heard = yield* thread([], asker.projectId);
  const listen = { server: "loft", event: "thread.failed", arguments: JSON.stringify({ thread: linkTo(heard.id) }) };
  const task = call("subscribe_to_event", { ...listen, note: "Look why" });
  yield* say(asker.id, call("start_thread", { title: "Watch", task }));
  const [started] = yield* startedBy(asker.id);
  const { id } = yield* Effect.fromNullishOr(started);
  yield* threads.get(id).pipe(waitUntil("the started thread to rest", ({ state }) => state !== "running"));
  return { asker: asker.id, id };
});
/** As a person does it: its agent hears nothing of that. */
const endListening = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const subscriptions = yield* Subscriptions;
  const one = (yield* subscriptions.list).find(({ threadId }) => threadId === id);
  yield* subscriptions.end((yield* Effect.fromNullishOr(one)).id, "person");
});

layer(
  Layer.provideMerge(Layer.effect(Second, startAnother()), LoftThatStops({ plugins: [claudePlugin] })).pipe(
    Layer.tap((loft) => Effect.provideContext(onServer(turnOnClaude(api.url)), loft)),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("gives the one who asked what a subagent finished with, at no further request", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* start(id, "& The tide");
        const reports = reportsIn(yield* quiet(id, 1));
        const { id: child, items } = yield* childOf(id);
        expect(
          (yield* (yield* Threads).get(child).pipe(waitUntil("at rest", (one) => one.state === "idle"))).result,
        ).toBe("done");
        expect(tagsOf(items)).toEqual(["User", "Assistant", "ToolResult"]);
        // It is what the agent says there, and not hidden in a call.
        expect(items[1]?.content).toMatchObject({
          text: expect.stringContaining("The tide"),
          toolCalls: [{ name: "status", arguments: { state: "done" } }],
        });
        expect(reports).toMatchObject([{ state: "done", text: expect.stringContaining("The tide") }]);
      }),
    ),
  );

  it.effect("waits for what will still wake a thread, also over a restart", () =>
    Effect.gen(function* () {
      const { asker, id } = yield* onServer(listening);
      const refused = (yield* onServer(itemsOf(id))).findLast(({ content }) => content._tag === "ToolResult")?.content;
      expect(refused).toMatchObject({ name: "status", isError: true, text: expect.stringContaining("test fails") });
      yield* restart({ plugins: [claudePlugin] });
      yield* onServer(
        Effect.gen(function* () {
          expect(reportsIn(yield* itemsOf(asker))).toEqual([]);
          yield* endListening(id);
          expect(reportsIn(yield* quiet(asker, 1))).toMatchObject([{ threadId: id, state: "done" }]);
          expect(asksIn(yield* itemsOf(id))).toHaveLength(1);
        }),
      );
    }),
  );

  describe.skipIf(!hasProgram)("with the Claude Agent", () => {
    it.effect("does all of that too", () =>
      onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const started = Effect.fnUntraced(function* (text: string) {
            const { id } = yield* threads.start("user", {
              place: { parentId: null, environmentIds: [] },
              ...CLAUDE,
              effort: null,
              message: { text: call("delegate", { title: "Part", task: text }), attachmentIds: [] },
            });
            yield* (yield* AgentRunner).wake(id);
            return id;
          });
          const [plain, silent] = [yield* started("The tide"), yield* started("= I will look into it")];
          expect(reportsIn(yield* quiet(plain, 1))).toMatchObject([
            { state: "done", text: expect.stringContaining("The tide") },
          ]);
          expect(tagsOf((yield* childOf(plain)).items)).toEqual(["User", "Assistant", "ToolResult"]);
          expect(reportsIn(yield* quiet(silent, 1))).toMatchObject([{ state: "done" }]);
          expect(asksIn((yield* childOf(silent)).items)).toHaveLength(1);
        }),
      ).pipe(waitFor("the answers of both subagents")),
    );
  });
});
