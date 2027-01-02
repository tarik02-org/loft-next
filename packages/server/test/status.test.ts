// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { describe, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Subscriptions } from "../src/events/Subscriptions.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { quiet, say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, startAnother } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { call, reportsIn } from "./support/plain.ts";
import { childrenOf, keptOf, lastPosition, linkTo, startedBy } from "./support/threads.ts";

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
  return { id: childId, items: yield* keptOf(childId) };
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

/** A thread of its own for a person, with the Claude Agent. */
const withClaude = Effect.fnUntraced(function* (text: string) {
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    ...CLAUDE,
    effort: null,
    message: { text, attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(id);
  return id;
});
/** What is shown of an answer while it is written, once that has the words. */
const shown = Effect.fnUntraced(function* (id: Thread.ThreadId, words: string) {
  return yield* (yield* ThreadEvents).after(id, null).pipe(
    Stream.flatMap((event) =>
      event._tag === "Live" && event.live.partial?.text.includes(words) === true
        ? Stream.make(event.live.partial.text)
        : Stream.empty,
    ),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    waitFor("an answer that is written"),
  );
});
const saidIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Assistant" && content.text !== "" ? [content.text] : []));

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
      const ends = (yield* onServer(keptOf(id))).filter(
        ({ content }) => content._tag === "ToolResult" && content.name === "status",
      );
      expect(ends).toMatchObject([
        { content: { isError: true, text: expect.stringContaining("test fails") } },
        { content: { isError: false } },
      ]);
      yield* restart({ plugins: [claudePlugin] });
      yield* onServer(
        Effect.gen(function* () {
          expect(reportsIn(yield* keptOf(asker))).toEqual([]);
          yield* endListening(id);
          expect(reportsIn(yield* quiet(asker, 1))).toMatchObject([{ threadId: id, state: "done" }]);
          expect(asksIn(yield* keptOf(id))).toHaveLength(1);
        }),
      );
    }),
  );

  it.effect("asks an agent once that ends without it, and takes what it does then", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const before = yield* lastPosition(id);
        yield* say(id, "= The tide is high");
        const asked = yield* keptOf(id, before);
        expect(tagsOf(asked)).toEqual(["User", "Assistant", "User", "Assistant", "ToolResult"]);
        expect(asksIn(asked)).toMatchObject([{ content: { text: expect.stringContaining("do not write it again") } }]);

        // It does not do so even then.
        const later = yield* lastPosition(id);
        yield* say(id, "== The tide is low");
        const silent = yield* keptOf(id, later);
        expect(asksIn(silent)).toHaveLength(1);
        expect(yield* (yield* Threads).get(id)).toMatchObject({ state: "idle", result: "done" });
      }),
    ),
  );

  it.effect("keeps what was read of an answer of Pi that a person cuts off, and goes on behind it", () =>
    onServer(
      Effect.gen(function* () {
        const runner = yield* AgentRunner;
        const { id } = yield* thread();
        const before = yield* lastPosition(id);
        yield* start(id, "tide ".repeat(8000));
        const seen = yield* shown(id, "tide tide");
        yield* runner.stop(id);
        const cut = yield* keptOf(id, before).pipe(waitUntil("the end", (items) => saidIn(items).length > 0));
        const [words = ""] = saidIn(cut);
        expect(words.startsWith(seen)).toBe(true);
        expect(words.length).toBeLessThan("tide ".repeat(8000).length);
        expect(cut.at(-1)?.content).toMatchObject({ _tag: "Assistant", stopped: true, toolCalls: [] });

        const last = yield* lastPosition(id);
        yield* runner.goOn(id);
        yield* settled(id, last);
        const [, , goesOn] = yield* keptOf(id, before);
        expect(goesOn?.content).toMatchObject({ _tag: "Outcome", name: "status", state: "stopped", text: words });
      }),
    ),
  );

  describe.skipIf(!hasProgram)("with the Claude Agent", () => {
    it.effect("keeps what was read of an answer that a person cuts off, and goes on behind it", () =>
      onServer(
        Effect.gen(function* () {
          const runner = yield* AgentRunner;
          const goesOn = yield* api.halt;
          const id = yield* withClaude("The tide is high. ".repeat(30));
          const seen = yield* shown(id, "high");
          yield* runner.stop(id);
          yield* goesOn;
          const cut = yield* keptOf(id).pipe(waitUntil("the end", (items) => saidIn(items).length > 0));
          expect(cut.at(-1)?.content).toMatchObject({ _tag: "Assistant", text: seen, stopped: true, toolCalls: [] });

          yield* runner.goOn(id);
          yield* settled(id, cut.at(-1)?.position ?? 0);
          const last = api.requests.at(-1)?.body["messages"];
          expect(JSON.stringify(last)).toContain("go on right behind its last word");
          expect(JSON.stringify(last)).toContain(seen);
          expect(asksIn(yield* keptOf(id))).toEqual([]);
        }),
      ),
    );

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
