// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { atomically } from "@loft/database/statements";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { ownNames } from "../src/agent/callNames.ts";
import { makeRecording } from "../src/agent/recording.ts";
import { History } from "../src/history/History.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const PIECES = 20;

const saying = (text: string): Thread.Live => ({
  partial: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null },
  tools: [],
});
const heardOf = (event: Thread.ThreadEvent) =>
  event._tag === "Live" ? `live ${event.live.partial?.text ?? "nothing"}` : event._tag;

/** Where an engine tells of a thread, with a follower of that, and what it was told since the last look. */
const followed = Effect.gen(function* () {
  const { id } = yield* thread();
  const history = yield* History;
  const events = yield* ThreadEvents;
  const { sinkOf } = yield* makeRecording();
  const sink = sinkOf(
    id,
    () => history.note(id, { _tag: "Failure", text: "noted" }),
    Effect.void,
    ownNames,
    ({ partial }) => events.publish({ _tag: "Live", threadId: id, live: { partial, tools: [] } }),
  );
  const heard: Array<string> = [];
  yield* events.after(id, null).pipe(
    Stream.runForEach((event) => Effect.sync(() => heard.push(heardOf(event)))),
    Effect.forkChild,
  );
  const told = (what: string) =>
    Effect.sync(() => heard.includes(what)).pipe(waitUntil(`"${what}" to be told`, (isTold) => isTold));
  yield* told("live nothing");
  heard.length = 0;
  return { sink, heard, told };
});

const calling = (name: string, given: Thread.ToolCall["arguments"]) => ({
  ...saying("I look"),
  partial: {
    _tag: "Assistant" as const,
    text: "I look",
    thinking: "",
    toolCalls: [{ callId: CallId.make("s"), name, arguments: given }],
    error: null,
  },
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows nobody the mark that there is nothing to tell, in whatever pieces it comes", () =>
    Effect.gen(function* () {
      const { sink, heard, told } = yield* followed;
      for (const text of ["<", "<noth", "<nothing", "<nothing />"]) {
        yield* sink.live(saying(text));
      }
      yield* sink.live(saying("<nothing new, but look here"));
      yield* told("live <nothing new, but look here");
      expect(new Set(heard)).toEqual(new Set(["live ", "live <nothing new, but look here"]));
    }),
  );

  it.effect("shows what an agent says at work only once it is whole, as half of a secret is not known for one", () =>
    Effect.gen(function* () {
      const { sink, heard, told } = yield* followed;
      yield* sink.live(calling("say", { text: "It is at postgres://tide:half-of-a-pass" }));
      yield* sink.live(calling("status", { answer: "It is done" }));
      yield* told("live I look\n\nIt is done");
      expect(heard).toContain("live I look");
      expect(heard.join()).not.toContain("half-of-a-pass");
    }),
  );

  it.effect("shows an answer in `status` as the same words outside of it, also where a mark is half written", () =>
    Effect.gen(function* () {
      const { sink, heard } = yield* followed;
      const answer =
        '<react emoji="ok" />At six.<reply to="harbour-18" on="2">At <b>seven</b>.</reply><forward id="m" />Bye';
      const shownOf = Effect.fnUntraced(function* (live: Thread.Live) {
        heard.length = 0;
        yield* sink.live(live);
        return yield* Effect.sync(() => heard.find((what) => what.startsWith("live"))).pipe(waitForSome("the piece"));
      });
      const pieces = ["<nothing />", answer].flatMap((whole) => [...whole].map((_, at) => whole.slice(0, at + 1)));
      for (const text of pieces) {
        const outside = yield* shownOf(saying(text));
        const { tools } = saying(text);
        const call = { callId: CallId.make("s"), name: "status", arguments: { state: "done", answer: text } };
        const partial = { _tag: "Assistant" as const, text: "", thinking: "", toolCalls: [call], error: null };
        expect(yield* shownOf({ partial, tools })).toBe(outside);
      }
    }),
  );

  it.effect(
    "has who follows a thread read it again when something was recorded, and not for each piece of an answer",
    () =>
      Effect.gen(function* () {
        const { sink, heard, told } = yield* followed;
        for (let piece = 1; piece <= PIECES; piece += 1) {
          const text = "word ".repeat(piece);
          yield* sink.live(saying(text));
          yield* told(`live ${text}`);
        }
        const pieces = heard.splice(0);
        yield* sink.record([]);
        yield* sink.live({ partial: null, tools: [] });
        yield* told("live nothing");
        const ended = heard;
        expect(pieces.filter((what) => what.startsWith("live"))).toHaveLength(PIECES);
        // The database may still tell of how the thread began.
        expect(pieces.filter((what) => what === "State").length).toBeLessThan(PIECES / 4);
        // The item first, so that nothing vanishes in between.
        expect(ended.indexOf("Turns")).toBeGreaterThanOrEqual(0);
        expect(ended.indexOf("Turns")).toBeLessThan(ended.lastIndexOf("live nothing"));
      }),
  );

  // On one connection, nobody could read the thread before the end of the transaction.
  it.effect("tells of an item that is committed after a piece that came meanwhile, with nothing said after that", () =>
    Effect.gen(function* () {
      const { sink, heard: all, told } = yield* followed;
      yield* atomically(
        Effect.gen(function* () {
          yield* sink.inTransaction.record([]);
          yield* sink.live(saying("a word"));
          // With each reading of the thread its state is told: whoever follows has read it by then, and found nothing yet.
          yield* told("live a word");
          yield* told("State");
        }),
      );
      yield* told("Turns");
      const heard = all;
      expect(heard).toContain("Turns");
    }),
  );
});
