import { expect, it } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import { clockWith } from "@loft/domain/testing/clockWith";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { makeShownThread } from "./shown.ts";

it.effect("finds the query in a repository search, not its hidden arguments", () =>
  Effect.gen(function* () {
    const call = { callId: CallId.make("c"), name: "look", arguments: { for: "text", text: "tide", at: "home" } };
    const content = { _tag: "Assistant", toolCalls: [call], text: "", thinking: "", error: null } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("tide")).toHaveLength(1);
    expect(yield* thread.matches("text")).toEqual([]);
    expect(yield* thread.matches("home")).toEqual([]);
  }),
);

it.effect("indexes only shown arguments for search_threads and read_thread", () =>
  Effect.gen(function* () {
    const search = {
      callId: CallId.make("s"),
      name: "search_threads",
      arguments: { words: "lantern", who: "person" },
    };
    const read = {
      callId: CallId.make("r"),
      name: "read_thread",
      arguments: { thread: "loft:thread/secret-id-xyz", position: 7, around: 5 },
    };
    const content = { _tag: "Assistant", toolCalls: [search, read], text: "", thinking: "", error: null } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("lantern")).toHaveLength(1);
    expect(yield* thread.matches("person")).toHaveLength(1);
    expect(yield* thread.matches("secret-id-xyz")).toEqual([]);
  }),
);

it.effect("counts only the message visible in a provider error", () =>
  Effect.gen(function* () {
    const error = '503: {"message":"Connection timeout","code":"internal_server_error"}';
    const content = { _tag: "Assistant", toolCalls: [], text: "", thinking: "", error } as const;
    const thread = yield* makeShownThread((after) => Effect.succeed(after === 0 ? [{ position: 1, content }] : []));
    expect(yield* thread.matches("connection timeout")).toHaveLength(1);
    expect(yield* thread.matches("internal_server_error")).toEqual([]);
  }),
);

it.effect("finds what an agent said with a call as its words, and nothing of the call, which has no row", () =>
  Effect.gen(function* () {
    const callId = CallId.make("s");
    const say = { callId, name: "say", arguments: {} };
    const said = { _tag: "Assistant", toolCalls: [say], text: "It is high tide", thinking: "", error: null } as const;
    const answered = { _tag: "ToolResult", callId, name: "say", text: "It is said", isError: false } as const;
    const items = [
      { position: 1, content: said },
      { position: 2, content: answered },
    ];
    const thread = yield* makeShownThread((after) => Effect.succeed(items.filter(({ position }) => position > after)));
    expect(yield* thread.matches("it is")).toEqual([{ place: { _tag: "Text", position: 1 }, count: 1 }]);
  }),
);

it.effect("lets others go on while it looks through a long thread, and ends when nobody waits for it", () =>
  Effect.gen(function* () {
    const items = Array.from({ length: 100 }, (_, index) => ({
      position: index + 1,
      content: { _tag: "Compaction", summary: "*Tide*" } as const,
    }));
    const thread = yield* makeShownThread((after) => Effect.succeed(items.filter(({ position }) => position > after)));
    // Each look at the clock takes a while, as what stands between two of them does.
    let now = 0;
    const clock = clockWith(Clock.Clock.defaultValue(), { now: () => (now += 5) });
    const search = Effect.provideService(thread.matches("tide"), Clock.Clock, clock);

    const looking = yield* Effect.forkChild(search);
    let turns = 0;
    while (looking.pollUnsafe() === undefined) {
      turns += 1;
      yield* Effect.yieldNow;
    }
    expect(turns).toBeGreaterThan(20);
    expect(yield* Fiber.join(looking)).toHaveLength(100);

    const left = yield* Effect.forkChild(search);
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(left);
    const end = now;
    yield* Effect.yieldNow;
    expect(now).toBe(end);
  }),
);
