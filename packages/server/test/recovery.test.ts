import { CallId } from "@loft/domain/CallId";
import { EngineSessionId } from "@loft/domain/Engine";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import type { Engine, EngineEvent, EngineSession, LateResult } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { makeRecovery } from "../src/agent/recovery.ts";
import { sayTool } from "../src/agent/sayTool.ts";
import { EngineSessions } from "../src/engines/EngineSessions.ts";
import { History } from "../src/history/History.ts";
import type { OpenTurn } from "../src/history/History.ts";
import { ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Threads } from "../src/threads/Threads.ts";

type Item = OpenTurn["items"][number];
const says = (nativeId: string, text: string): Item => ({
  nativeId,
  messageId: nativeId,
  content: { _tag: "User", text },
});
const calls = (...all: ReadonlyArray<readonly [string, string]>): Item => ({
  nativeId: "a",
  messageId: null,
  content: {
    _tag: "Assistant",
    text: "",
    thinking: "",
    toolCalls: all.map(([id, name]) => ({ callId: CallId.make(id), name, arguments: {} })),
    error: null,
  },
});
const result = (id: string, text: string): Item => ({
  nativeId: `r-${id}`,
  messageId: null,
  content: { _tag: "ToolResult", callId: CallId.make(id), name: "boil", text, isError: false },
});
const RESTART: Item = { nativeId: "s", messageId: "s", content: { _tag: "Restart", calls: [], said: [] } };

/** What a server that ended has left of a turn, for an engine that can do so much with it. */
const begun = Effect.fnUntraced(function* (
  items: ReadonlyArray<Item> | undefined,
  {
    can = {},
    session = {},
    pending = [],
    tools = [],
  }: {
    readonly can?: Partial<Engine["can"]>;
    readonly session?: Partial<Pick<EngineSession, "carryOn" | "finish" | "held">>;
    readonly pending?: ReadonlyArray<Thread.MessageItem>;
    readonly tools?: ReadonlyArray<Tool.Tool>;
  } = {},
) {
  const recorded: Array<EngineEvent> = [];
  const asked: Array<{ readonly key: string | undefined; readonly restart: Omit<Thread.RestartItem, "_tag"> }> = [];
  const ran: Array<string> = [];
  const heard: Array<string> = [];
  const again: Array<string> = [];
  const go = yield* Deferred.make<void>();
  const toolOf = (name: string, more: { readonly resumable?: boolean; readonly readOnly?: boolean } = {}) =>
    Tool.make({
      name,
      description: name,
      input: Schema.Struct({}),
      ...more,
      run: (_input, { callId }) =>
        Effect.gen(function* () {
          ran.push(`begins ${callId}`);
          yield* name === "wait" ? Deferred.await(go) : Effect.yieldNow;
          ran.push(`ends ${callId}`);
          return `of ${callId}`;
        }),
    });
  const all = [
    toolOf("boil", { resumable: true }),
    toolOf("look", { resumable: true, readOnly: true }),
    toolOf("wait", { resumable: true }),
    toolOf("once"),
    ...tools,
  ];
  const threadId = ThreadId.make("00000000-0000-4000-8000-000000000001");
  const recovery = yield* makeRecovery({
    threadId,
    sessionId: EngineSessionId.make("00000000-0000-4000-8000-000000000002"),
    engine: { can: { steer: true, goOn: false, ...can } },
    session: { held: new Set(), ...session },
    hasBegun: true,
    // Those of a set that comes and goes are looked through too.
    tools: () => [...all.slice(0, 1), { name: "more", description: "", isDeferred: false, tools: all.slice(1) }],
    record: (events) => Effect.sync(() => void recorded.push(...events)),
    heard: ({ id }) => Effect.sync(() => void heard.push(id)),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(History, { openTurn: () => Effect.succeed(items && { key: "turn", items }) }),
        Layer.mock(EngineSessions, { tellAgain: (id) => Effect.sync(() => void again.push(id)) }),
        Layer.mock(Threads, {
          enqueue: (_id, message) =>
            Effect.sync(() => {
              if (message.source === "restart") {
                asked.push({ key: message.key, restart: message.restart });
              }
              return true;
            }),
        }),
        Layer.mock(ThreadInbox, {
          waiting: () =>
            Effect.succeed({
              broken: [],
              fitting: pending.map(
                (message, index) => ({ id: `m${index}`, message, isHeld: false, isThrottled: false }) as never,
              ),
            }),
        }),
      ),
    ),
  );
  return {
    ...recovery,
    recorded,
    asked,
    ran,
    heard,
    again,
    go: Deferred.succeed(go, undefined),
    /** What was written down of calls. */
    results: () =>
      recorded.flatMap((event) =>
        event._tag === "Item" && event.content._tag === "ToolResult"
          ? [`${event.nativeId}: ${event.content.text}${event.content.isError ? " failed" : ""}`]
          : [],
      ),
  };
});

it.effect("has nothing to do where no turn was cut off, or where the engine goes on by itself", () =>
  Effect.gen(function* () {
    const none = yield* begun(undefined);
    const own = yield* begun([says("m", "tea"), calls(["c1", "boil"])], { can: { goOn: true } });
    yield* none.recovery;
    yield* own.recovery;
    expect([none, own].map(({ recorded, asked, ran }) => [recorded, asked, ran])).toEqual([
      [[], [], []],
      [[], [], []],
    ]);
  }),
);

it.effect("goes on with a call, writes down what it came to, and tells the agent that in a message", () =>
  Effect.gen(function* () {
    const { asked, again, recovery, results } = yield* begun([says("m", "tea"), calls(["c1", "boil"])]);
    yield* recovery;
    // Once, whoever asks for it.
    yield* recovery;
    expect(results()).toEqual(["late:c1: of c1"]);
    expect(asked).toEqual([
      {
        key: "restart:turn:0",
        restart: { calls: [{ name: "boil", text: "of c1", isError: false }], said: [expect.stringContaining("tea")] },
      },
    ]);
    // It has lost a message, and what was told with that.
    expect(again).toHaveLength(1);
  }),
);

it.effect("goes on with calls whose words are in what the agent said, and no more in the call", () =>
  Effect.gen(function* () {
    const finish = Tool.make({
      name: "finish",
      description: "",
      input: Schema.Struct({ answer: Schema.NonEmptyString }),
      resumable: true,
      run: () => Effect.succeed("It is given."),
    });
    const { recovery, recorded } = yield* begun([says("m", "Look"), calls(["1", "say"], ["2", "finish"])], {
      tools: [sayTool, finish],
    });
    yield* recovery;
    expect(recorded).toMatchObject([
      { content: { name: "say", isError: false } },
      { content: { name: "finish", isError: false, text: "It is given." } },
    ]);
  }),
);

it.effect("says nothing of what the agent still knows", () =>
  Effect.gen(function* () {
    const { again, asked, recovery } = yield* begun(
      [says("m", "tea"), calls(["c1", "boil"], ["c2", "boil"]), result("c1", "hot"), result("c2", "cold")],
      { session: { held: new Set(["m", "r-c1"]) } },
    );
    yield* recovery;
    expect(asked[0]?.restart).toEqual({ calls: [{ name: "boil", text: "cold", isError: false }], said: [] });
    expect(again).toEqual([]);
  }),
);

it.effect("gives an engine the results that it can still take, and says no word then", () =>
  Effect.gen(function* () {
    const given: Array<ReadonlyArray<LateResult>> = [];
    const taking = (isTaken: boolean) =>
      begun([says("m", "tea"), calls(["c1", "boil"])], {
        session: {
          finish: (late) =>
            Effect.sync(() => {
              given.push(late);
              return isTaken;
            }),
        },
      });
    const [takes, refuses] = [yield* taking(true), yield* taking(false)];
    yield* takes.recovery;
    yield* refuses.recovery;
    expect(given[0]).toMatchObject([{ callId: "c1", name: "boil", output: { text: "of c1" }, isError: false }]);
    // The engine tells of them itself.
    expect([takes.recorded, takes.asked]).toEqual([[], []]);
    expect([refuses.results(), refuses.asked]).toMatchObject([["late:c1: of c1"], [{ key: "restart:turn:0" }]]);
  }),
);

it.effect("lets a turn go on that was left between two steps, if no call is open", () =>
  Effect.gen(function* () {
    const session = { carryOn: Effect.succeed(true) };
    const rested = yield* begun([says("m", "tea"), calls(["c1", "boil"]), result("c1", "hot")], { session });
    const open = yield* begun([says("m", "tea"), calls(["c1", "boil"])], { session });
    const lost = yield* begun([says("m", "tea")], { session: { carryOn: Effect.succeed(false) } });
    for (const { recovery } of [rested, open, lost]) {
      yield* recovery;
    }
    expect([rested.asked.length, open.asked.length, lost.asked.length]).toEqual([0, 1, 1]);
  }),
);

it.effect("does not run again what nobody can go on with, or knows no more", () =>
  Effect.gen(function* () {
    const { asked, ran, recovery } = yield* begun([calls(["c1", "once"], ["c2", "gone"], ["c3", "boil"])]);
    yield* recovery;
    expect(ran).toEqual(["begins c3", "ends c3"]);
    expect(asked[0]?.restart.calls).toEqual([
      { name: "once", text: Tool.CUT_OFF, isError: true },
      { name: "gone", text: Tool.CUT_OFF, isError: true },
      { name: "boil", text: "of c3", isError: false },
    ]);
  }),
);

it.effect("runs calls one after another as the engine did, and only those beside each other that look", () =>
  Effect.gen(function* () {
    const { ran, recovery, results } = yield* begun([
      calls(["c1", "look"], ["c2", "look"], ["c3", "boil"], ["c4", "boil"], ["c5", "look"]),
    ]);
    yield* recovery;
    expect(ran.slice(0, 2)).toEqual(["begins c1", "begins c2"]);
    expect(ran.slice(4)).toEqual(["begins c3", "ends c3", "begins c4", "ends c4", "begins c5", "ends c5"]);
    expect(results().map((one) => one.slice(5, 7))).toEqual(["c1", "c2", "c3", "c4", "c5"]);
  }),
);

it.effect("asks once more only if the agent has got further, and three times in a turn at most", () =>
  Effect.gen(function* () {
    const further = [calls(["c0", "boil"]), result("c0", "hot")];
    const session = { carryOn: Effect.succeed(true), finish: () => Effect.succeed(true) };
    const second = yield* begun([says("m", "tea"), RESTART, ...further]);
    const stuck = yield* begun([says("m", "tea"), ...further, RESTART], { session });
    // A person asked for it, or another model took over: that was no server's end.
    for (const more of [{ after: "failed" as const }, { insteadOf: ModelId.make("demo/other") }]) {
      const begins = { ...RESTART, content: { _tag: "Restart", calls: [], said: [], ...more } } as const;
      const once = yield* begun([begins]);
      yield* once.recovery;
      expect(once.asked).toHaveLength(1);
    }
    const fourth = yield* begun(
      [says("m", "tea"), RESTART, ...further, RESTART, ...further, RESTART, calls(["c1", "boil"])],
      { session },
    );
    for (const { recovery } of [second, stuck, fourth]) {
      yield* recovery;
    }
    expect(second.asked).toMatchObject([{ key: "restart:turn:1" }]);
    for (const { asked, ran, recorded } of [stuck, fourth]) {
      expect([asked, ran]).toEqual([[], []]);
      expect(recorded.at(-1)).toMatchObject({
        _tag: "Ended",
        state: "failed",
        reason: expect.stringContaining("stopped again"),
      });
    }
    expect(fourth.results()).toEqual([`late:c1: ${Tool.CUT_OFF} failed`]);
  }),
);

it.effect("does not start a resumable call when a stop was waiting for this session", () =>
  Effect.gen(function* () {
    const { asked, ran, recorded, recovery, stop } = yield* begun([says("m", "tea"), calls(["c1", "boil"])]);
    yield* stop;
    yield* recovery;
    expect([asked, ran]).toEqual([[], []]);
    expect(recorded).toEqual([{ _tag: "Ended", state: "stopped" }]);
  }),
);

it.live("ends what is left when a person stops the agent, and asks nothing of it", () =>
  Effect.gen(function* () {
    const { asked, ran, recorded, recovery, stop } = yield* begun([says("m", "tea"), calls(["c1", "wait"])]);
    const going = yield* Effect.forkChild(recovery, { startImmediately: true });
    yield* Effect.sync(() => ran.length).pipe(waitUntil("the call to go on", (count) => count > 0));
    yield* stop;
    yield* Fiber.join(going);
    expect(recorded).toEqual([{ _tag: "Ended", state: "stopped" }]);
    expect([asked, ran]).toEqual([[], ["begins c1"]]);
  }),
);

it.live("has a message heard while Loft waits for those calls, and leaves the rest to the engine", () =>
  Effect.gen(function* () {
    const person: Thread.MessageItem = { _tag: "User", text: "Hurry" };
    const wake: Thread.MessageItem = { _tag: "Wake", happenings: [] };
    const turn = [says("m", "tea"), calls(["c1", "wait"])];
    const waits = yield* begun(turn, { pending: [person, wake] });
    const deaf = yield* begun(turn, { pending: [person], can: { steer: false } });
    const own = yield* begun(turn, { pending: [person], can: { goOn: true } });
    const going = yield* Effect.forkChild(waits.recovery, { startImmediately: true });
    for (const { hurry } of [waits, deaf, own]) {
      yield* hurry;
    }
    expect([waits.heard, deaf.heard, own.heard]).toEqual([["m0"], [], []]);
    yield* waits.go;
    yield* Fiber.join(going);
    yield* waits.hurry;
    expect(waits.heard).toEqual(["m0"]);
  }),
);
