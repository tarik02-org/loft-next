// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { chooseVersion } from "../src/actions/turning.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { History } from "../src/history/History.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { say } from "./support/loft/acting.ts";
import { startWith } from "./support/kits/modelKit.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { itemsOf, keptOf } from "./support/threads.ts";

const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(Effect.sync(() => makeSimpleEngine({ id: "simple", store: new Map(), cache: 3_600_000 }))),
});

const kinds = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* itemsOf(id)).map(({ content }) => content._tag);
});
const versionsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* (yield* Threads).versions(id)).places;
});
/** Shows the version with the summary, which is the first one. */
const backToSummary = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const [place] = yield* versionsOf(id);
  yield* chooseVersion(id, yield* Effect.fromNullishOr(place?.branchIds[0]));
});
/** How many versions there are, which one is shown, and whether nothing was said in the only other one. */
const choiceIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* versionsOf(id)).map(({ shown, branchIds, isWholeEmpty = false }) => ({
    shown,
    count: branchIds.length,
    isWholeEmpty,
  }));
});

/** Of the engine here, whose provider keeps conversations. */
const SIMPLE = ModelId.make("simple/echo");

layer(LoftTest({ plugins: [simplePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells who looks at the thread", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      yield* (yield* AgentRunner).compact(id);
      const { after } = yield* ThreadEvents;
      let shown: ReadonlyArray<Thread.ItemHead> = [];
      const looking = yield* after(id, null).pipe(
        Stream.tap((event) =>
          Effect.sync(() => {
            if (event._tag === "Turns") {
              // Up to there it is as it was.
              const { after: kept, turns } = event;
              shown = [...shown.filter(({ position }) => position <= kept), ...turns.flatMap(({ items }) => items)];
            }
          }),
        ),
        Stream.runDrain,
        Effect.forkChild,
      );
      const last = Effect.sync(() => shown.map(({ content }) => content._tag).join(" "));
      yield* last.pipe(waitUntil("the summary to be told", (told) => told === "User Assistant ToolResult Compaction"));
      yield* (yield* Threads).goOnFromWhole(id);
      yield* last.pipe(waitUntil("the thread without it", (told) => told === "User Assistant ToolResult"));
      yield* Fiber.interrupt(looking);
    }),
  );

  it.effect("goes on from the whole conversation again, in the session that has it, and back to the summary", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const usages = yield* Usages;
      const { id } = yield* startWith(SIMPLE);
      const { context } = yield* usages.thread(id);
      yield* (yield* AgentRunner).compact(id);
      yield* threads.goOnFromWhole(id);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      expect((yield* usages.thread(id)).context).toBe(context);
      const [place] = yield* versionsOf(id);
      expect([place?.shown, place?.branchIds.length, place?.isOfSummary]).toEqual([1, 2, true]);
      // Nothing is handed over.
      yield* say(id, "and now");
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "User", "Assistant"]);
      yield* chooseVersion(id, yield* Effect.fromNullishOr(place?.branchIds[0]));
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "Compaction"]);
    }),
  );

  it.effect("leaves all summaries since anything was said, and changes nothing the second time", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { compact } = yield* AgentRunner;
      const { id } = yield* startWith(SIMPLE);
      yield* compact(id);
      yield* compact(id);
      yield* threads.goOnFromWhole(id);
      yield* threads.goOnFromWhole(id);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      expect((yield* versionsOf(id)).map(({ branchIds }) => branchIds.length)).toEqual([2]);
    }),
  );

  it.effect("makes no other version while nothing was said in the one there is", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* startWith(SIMPLE);
      yield* (yield* AgentRunner).compact(id);
      yield* threads.goOnFromWhole(id);
      const { branchId } = yield* threads.versions(id);
      expect(yield* choiceIn(id)).toEqual([{ shown: 1, count: 2, isWholeEmpty: true }]);
      yield* backToSummary(id);
      expect(yield* choiceIn(id)).toEqual([{ shown: 0, count: 2, isWholeEmpty: true }]);
      yield* threads.goOnFromWhole(id);
      expect((yield* threads.versions(id)).branchId).toBe(branchId);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      // What was said in it stays, and beside that there may be one more.
      yield* say(id, "and now");
      expect(yield* choiceIn(id)).toEqual([{ shown: 1, count: 2, isWholeEmpty: false }]);
      yield* backToSummary(id);
      yield* threads.goOnFromWhole(id);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      expect(yield* choiceIn(id)).toEqual([{ shown: 2, count: 3, isWholeEmpty: false }]);
    }),
  );

  it.effect("shows several in which nothing was said as one", () =>
    Effect.gen(function* () {
      const history = yield* History;
      const { id } = yield* startWith(SIMPLE);
      yield* (yield* AgentRunner).compact(id);
      const end = (yield* keptOf(id)).findLast(({ content }) => content._tag !== "Compaction");
      const { position } = yield* Effect.fromNullishOr(end);
      yield* Effect.gen(function* () {
        // As one more was made each time, before there was only one.
        yield* history.turnOff(id, position);
        expect(yield* choiceIn(id)).toEqual([{ shown: 1, count: 2, isWholeEmpty: true }]);
        yield* backToSummary(id);
        expect(yield* kinds(id)).toEqual(["User", "Assistant", "Compaction"]);
        expect(yield* choiceIn(id)).toEqual([{ shown: 0, count: 2, isWholeEmpty: true }]);
      }).pipe(Effect.repeat({ times: 2 }));
    }),
  );

  it.effect("goes on from the whole again where that was summed up anew", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { compact } = yield* AgentRunner;
      const { id } = yield* startWith(SIMPLE);
      yield* compact(id);
      yield* threads.goOnFromWhole(id);
      yield* compact(id);
      yield* threads.goOnFromWhole(id);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      expect(yield* choiceIn(id)).toEqual([{ shown: 2, count: 3, isWholeEmpty: false }]);
    }),
  );

  it.effect("loses nothing that was said behind a summary", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      yield* (yield* AgentRunner).compact(id);
      yield* say(id, "and now");
      const before = yield* kinds(id);
      yield* (yield* Threads).goOnFromWhole(id);
      expect(yield* kinds(id)).toEqual(before);
    }),
  );
});
