// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { EngineId } from "@loft/domain/Engine";
import { renderMention } from "@loft/domain/Mention";
import { ModelId } from "@loft/domain/Model";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import { fragmentId } from "@loft/domain/Reference";
import type { ThreadId } from "@loft/domain/Thread";
import type { MorePieces, Piece } from "@loft/domain/ThreadContext";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Threads as ThreadsOfPlugins } from "@loft/plugin/server/Threads";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { References } from "../src/references/References.ts";
import { Threads } from "../src/threads/Threads.ts";
import type { SentMessage } from "../src/threads/Threads.ts";
import { profile, provide, startWith } from "./support/kits/modelKit.ts";
import { NOTE, notesPlugin } from "./support/kits/pluginsForTests.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { attach, say, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { PIXEL, call, texts, utf8 } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

/** The way of plugins into threads. */
const door = lettingOut([], ThreadsOfPlugins);
const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(Effect.succeed(makeSimpleEngine({ id: "simple", store: new Map() }))),
});

const note = (id: ThreadId, text: string) =>
  Effect.flatMap(door.services, ({ add }) =>
    add(id, [{ key: text, item: NOTE.make({ text }) }], { wakes: false, remember: Effect.void }),
  );
const ENGINES = {
  simple: { model: ModelId.make("simple/echo"), engine: EngineId.make("simple") },
  pi: { model: ModelId.make("demo/echo"), engine: EngineId.make("pi") },
};
const begin = Effect.fnUntraced(function* (engine: keyof typeof ENGINES, message: Partial<SentMessage>) {
  const { id } = yield* (yield* Threads).start("user", {
    place: { parentId: null, environmentIds: [] },
    effort: null,
    ...ENGINES[engine],
    message: { text: "", attachmentIds: [], ...message },
  });
  yield* (yield* AgentRunner).wake(id);
  yield* settled(id, 0);
  return id;
});
/** What there is as somebody begins to look. */
const piecesOf = Effect.fnUntraced(function* (threadId: ThreadId, withSummedUp = false) {
  const first = yield* Stream.runHead((yield* Contexts).pieces(threadId, { withSummedUp }));
  return Option.getOrThrow(first).pieces;
});
/** Without how its turns end: few of these are about that. */
const saidIn = (pieces: ReadonlyArray<Piece>) =>
  pieces.filter((piece) => !("tool" in piece && piece.tool === STATUS_TOOL));
const read = Effect.fnUntraced(function* (threadId: ThreadId, { position, kind, index }: Piece) {
  return yield* (yield* Contexts).piece({ threadId, position, kind, index });
});
const bytes = (text: string) => utf8(text).length;
const kinds = (pieces: ReadonlyArray<Piece>) => pieces.map(({ kind }) => kind);

layer(LoftTest({ plugins: [notesPlugin, door.plugin, simplePlugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect.each(["simple", "pi"] as const)(
    "has the sizes of all that is said with %s, also of what is long",
    (engine) =>
      Effect.gen(function* () {
        const command = "printf 'é%.0s' $(seq 4500)";
        const input = { at: "workspace", command };
        const id = yield* begin(engine, { text: call("bash", input) });
        const items = yield* itemsOf(id);
        const pieces = yield* piecesOf(id);
        const seen = {
          items,
          pieces,
          texts: yield* Effect.forEach(pieces, (piece) => read(id, piece)),
          shares: (yield* (yield* Contexts).thread(id)).conversation,
        };
        const said = saidIn(seen.pieces).filter(({ kind }) => kind !== "answer");
        expect(kinds(said)).toEqual(["person", "call", "result"]);
        const [message, called, result] = said;
        expect(message).toMatchObject({ size: bytes(call("bash", input)), isHere: true, beside: [] });
        expect(called).toMatchObject({ tool: "bash", arguments: input, place: { _tag: "Call" } });
        expect(called?.size).toBe(bytes(`bash${JSON.stringify(input)}`));
        const output = seen.items
          .flatMap(({ content }) => (content._tag === "ToolResult" ? [content.text] : []))
          .join("");
        expect(output).toContain("é".repeat(4500));
        expect(result).toMatchObject({ tool: "bash", isError: false, size: bytes(output) });
        expect(result?.words.length).toBeLessThanOrEqual(200);
        // Each is as large as what one reads of it, and all of a kind as large as they are together.
        expect(seen.texts.map(({ text }) => bytes(text))).toEqual(seen.pieces.map(({ size }) => size));
        for (const { kind, count, size } of seen.shares) {
          const those = seen.pieces.filter((piece) => piece.kind === kind);
          expect([count, size]).toEqual([those.length, those.reduce((sum, piece) => sum + (piece.size ?? 0), 0)]);
        }
      }),
  );

  it.effect("tells a person an answer by the words of its reply, and has it as it was written", () =>
    Effect.gen(function* () {
      const reply = '<reply to="harbour-18" on="274">At six.</reply>';
      const id = yield* begin("pi", { text: `= ${reply}` });
      const answers = (yield* piecesOf(id)).filter(({ kind }) => kind === "answer");
      expect(answers).toMatchObject([{ words: "At six.", size: bytes(reply) }]);
      expect(yield* Effect.forEach(answers, (piece) => read(id, piece))).toMatchObject([{ text: reply }]);
    }),
  );

  it.effect("counts to a message all that came with it, as the agent has it", () =>
    Effect.gen(function* () {
      const id = yield* begin("simple", { text: "Take the second one" });
      const [first] = yield* itemsOf(id);
      const place = { _tag: "Text", position: first?.position ?? 0 } as const;
      const reference = yield* (yield* References).find({ threadId: id, place, words: "second one" });
      const mention = renderMention({
        kind: "message",
        id: fragmentId(reference),
        label: "second one",
        comment: "why?",
      });
      const [shot, log] = [yield* attach("shot.png", PIXEL, "image/png"), yield* attach("a.log", utf8("log"))];
      const capture = {
        id: "price",
        title: "The price",
        source: null,
        url: null,
        text: "Ten coins",
        attachmentIds: [shot.id],
      };
      yield* note(id, "it rains");
      yield* note(id, "it snows");
      // Nobody has told the agent yet.
      const before = yield* piecesOf(id);
      yield* (yield* Threads).enqueue(id, {
        source: "user",
        text: `Look here\n\n${mention}`,
        attachmentIds: [log.id],
        captures: [capture],
      });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, before.at(-1)?.position ?? 0);
      const pieces = saidIn((yield* piecesOf(id)).slice(before.length));
      const whole = yield* Effect.forEach(pieces.slice(0, 1), (piece) => read(id, piece));
      const seen = { before, pieces, whole: whole[0], known: texts(yield* say(id, "?")).at(-1) ?? "" };
      expect(kinds(saidIn(seen.before))).toEqual(["person", "answer"]);
      expect(kinds(seen.pieces)).toEqual(["person", "image", "answer"]);
      const [message, image] = seen.pieces;
      expect(message?.words).toContain("Look here");
      expect(image).toMatchObject({ words: "shot.png", size: null });
      const { text = "", beside = [] } = seen.whole ?? {};
      expect(text).toBe("Look here");
      expect(beside.map(({ kind, count }) => `${count} ${kind}`)).toEqual([
        "1 quotations",
        "1 captures",
        "2 files",
        "2 events",
      ]);
      expect(beside[0]?.text).toContain("why?");
      for (const one of [text, ...beside.map((other) => other.text)]) {
        expect(one).not.toBe("");
        expect(seen.known).toContain(one);
      }
      expect(message?.beside.map(({ size }) => size)).toEqual(beside.map((one) => bytes(one.text)));
      expect(message?.size).toBe([text, ...beside.map((one) => one.text)].reduce((sum, one) => sum + bytes(one), 0));
    }),
  );

  it.effect("shows events with the message that they came with alone, also if that says what a call came to", () =>
    Effect.gen(function* () {
      const id = yield* begin("simple", { text: "hello" });
      yield* note(id, "it rains");
      const before = (yield* piecesOf(id)).at(-1)?.position ?? 0;
      const outcome = {
        callId: CallId.make("c"),
        call: "call-1",
        name: "codemode",
        state: "done",
        text: "tested",
      } as const;
      yield* (yield* Threads).enqueue(id, { source: "call", outcome, key: "outcome:c" });
      yield* (yield* AgentRunner).wake(id);
      yield* settled(id, before);
      yield* say(id, "and?");
      const pieces = yield* piecesOf(id);
      const besideOf = Effect.fnUntraced(function* (kind: Piece["kind"]) {
        const piece = pieces.findLast((one) => one.kind === kind);
        return piece === undefined ? undefined : (yield* read(id, piece)).beside.map((one) => one.kind);
      });
      const seen = { ofOutcome: yield* besideOf("incoming"), ofMessage: yield* besideOf("person") };
      expect(seen).toEqual({ ofOutcome: ["events"], ofMessage: [] });
    }),
  );

  it.effect("says how much of what a plugin had to tell was left out", () =>
    Effect.gen(function* () {
      const id = yield* begin("simple", { text: "hello" });
      yield* note(id, "n".repeat(5000));
      yield* say(id, "and?");
      const piece = (yield* piecesOf(id)).find((one) => one.beside.length > 0);
      const beside = piece === undefined ? [] : (yield* read(id, piece)).beside;
      // As JSON it is {"text":"…"}, of which an agent is told 4,000 characters.
      expect(beside).toMatchObject([{ kind: "events", leftOut: 5000 + '{"text":""}'.length - 4000 }]);
    }),
  );

  it.effect("tells of what comes, and begins anew with a summary, which stands only for what is gone", () =>
    Effect.gen(function* () {
      const { model } = yield* provide({ "claude-p": { window: 200_000 } });
      // More than the last two messages take, and less than the one before them.
      const { id: chosen } = yield* profile({ model: model("claude-p"), options: { keepRecentTokens: 100 } });
      const long = "a long story ".repeat(400);
      const { id } = yield* startWith({ profile: chosen }, long);
      const told: Array<MorePieces> = [];
      const [first, summed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const looking = yield* (yield* Contexts).pieces(id, { withSummedUp: true }).pipe(
        Stream.runForEach((more) => {
          told.push(more);
          return Effect.andThen(
            Deferred.succeed(first, undefined),
            more.pieces.some(({ isHere }) => !isHere) ? Deferred.succeed(summed, undefined) : Effect.void,
          );
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      yield* say(id, long);
      yield* say(id, "and now");
      // What comes together with the summary is told only with all else, as the list begins anew then.
      yield* Effect.sync(() => kinds(told.flatMap(({ pieces }) => pieces))).pipe(
        waitUntil("three answers to be told", (all) => all.filter((kind) => kind === "answer").length === 3),
      );
      yield* (yield* AgentRunner).compact(id);
      yield* Deferred.await(summed).pipe(waitFor("the summary"));
      yield* Fiber.interrupt(looking);
      const seen = { told, now: yield* piecesOf(id), context: yield* (yield* Contexts).thread(id) };
      const last = seen.told.at(-1);
      const later = seen.told.slice(1, -1);
      expect(seen.told.map(({ isAnew }) => isAnew)).toEqual([true, ...later.map(() => false), true]);
      const before = saidIn(seen.told.slice(0, -1).flatMap(({ pieces }) => pieces));
      const now = saidIn(last?.pieces ?? []);
      expect(kinds(before)).toEqual(["person", "answer", "person", "answer", "person", "answer"]);
      expect(now.map(({ isHere }) => isHere)).toEqual([false, false, true, true, true, true]);
      expect(now.map(({ position }) => position)).toEqual(before.map(({ position }) => position));
      expect(seen.now).toEqual(last?.pieces.filter(({ isHere }) => isHere));
      expect(seen.context.summedUp).toBe(2);
    }),
  );
});
