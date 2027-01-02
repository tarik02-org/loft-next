import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

import { EngineFailed, SessionLost } from "../Engine.ts";
import type {
  Engine,
  EngineSession,
  LateResult,
  LeaseLost,
  NewMessage,
  OpenOptions,
  SessionSettings,
} from "../Engine.ts";
import { answerOf } from "../Tool.ts";
import type { Answered, Toolset } from "../Tool.ts";
import { nextStep, roundsOf } from "./simpleModel.ts";
import { makeSimpleTranscript, resultOf } from "./simpleTranscript.ts";
import type { NewEntry, SimpleStore } from "./simpleTranscript.ts";

// An engine with nothing that makes it easy for Loft: it works like a program of its own that dies with the server,
// keeps its records elsewhere and late, takes no message while it works, and does not go on by itself. Its model is a
// stand-in too: `simpleModel.ts`.

export interface SimpleOptions {
  readonly id?: string;
  readonly store: SimpleStore;
  /** When what a step did is in the store: at once, or only once the next one begins. */
  readonly keeps?: "at once" | "late";
  /** How long it takes for a word. */
  readonly wordTime?: `${number} millis`;
  /** Names its calls by their number in the session, so that another session of a thread names some the same. */
  readonly countsCalls?: boolean;
  /** For how long its provider keeps a conversation, in milliseconds. With it, it sums up when it is asked to. */
  readonly cache?: number;
  /** What a summary waits for. */
  readonly summing?: Effect.Effect<void>;
  /** What its model answers on the side. Without it, nobody can ask it so. */
  readonly aside?: (question: string) => Effect.Effect<string>;
}

const MODEL = ModelId.make("simple/echo");
/** A message that it sums the conversation up for before it answers, as an agent whose window is full. */
export const SUMS_UP_AT_WORK = "sum up as you work";

const newId = () => globalThis.crypto.randomUUID();

const openSimple = Effect.fnUntraced(function* (
  {
    store,
    keeps = "late",
    wordTime = "1 millis",
    countsCalls = false,
    cache,
    summing = Effect.void,
    aside,
  }: SimpleOptions,
  { id, from, unsure, tools, toolsets: first, sink }: OpenOptions,
) {
  const native = from._tag === "Resume" ? from.native : `simple-${id}`;
  const transcript = makeSimpleTranscript({ store, keeps, native, from });
  if (transcript === undefined) {
    return yield* new SessionLost({});
  }
  const { save, names: held } = transcript;
  let toolsets: ReadonlyArray<Toolset> = first;
  if (from._tag !== "Resume") {
    yield* save;
    yield* sink.record([{ _tag: "Opened", native }]);
  }

  const scope = yield* Effect.scope;
  let isClosing = false;
  let settings: SessionSettings | undefined;
  let calls = 0;
  /** It counts only totals, as programs do. */
  let total = 0;
  let told = 0;
  const inbox = yield* Queue.unbounded<{ readonly message: NewMessage; readonly taken: Deferred.Deferred<void> }>();
  const seen = new Map<string, Deferred.Deferred<void>>();
  const idle = yield* Latch.make(true);
  let turn: Fiber.Fiber<string | undefined, LeaseLost> | undefined;
  let summary: Fiber.Fiber<void> | undefined;

  const add = (entry: NewEntry, isStopped = false) =>
    Effect.flatMap(transcript.add(entry, isStopped), (event) => sink.record([event]));
  const end = Effect.fnUntraced(function* (state: "done" | "stopped" | "failed", reason?: string) {
    yield* save;
    const last = transcript.all().at(-1);
    const usage = { input: 0, output: total - told, cacheRead: 0, cacheWrite: 0, cost: 0 };
    told = total;
    yield* sink.live({ partial: null, tools: [] });
    yield* sink.record([
      ...(last === undefined ? [] : [{ _tag: "ForkPoint", at: last.id } as const]),
      {
        _tag: "Ended",
        state,
        ...(reason === undefined ? {} : { reason }),
        used: { models: { [MODEL]: usage }, context: total },
      },
    ]);
  });

  let partial = "";
  /** Says it word by word. The first words are thrown away once, as when a connection breaks and the answer begins again. */
  const say = Effect.fnUntraced(function* (text: string) {
    const showPartial = (words: string) => {
      partial = words;
      return sink.live({
        partial: { _tag: "Assistant", text: words, thinking: "", toolCalls: [], error: null },
        tools: [],
      });
    };
    yield* showPartial("This is lost");
    yield* Effect.sleep(wordTime);
    let words = "";
    for (const word of text.split(/(?<= )/)) {
      words += word;
      total += 1;
      yield* showPartial(words);
      yield* Effect.sleep(wordTime);
    }
    partial = "";
    yield* add({ kind: "answer", text });
  });

  const run = Effect.fnUntraced(function* (call: Thread.ToolCall) {
    const tool = [...tools, ...toolsets.flatMap((toolset) => toolset.tools)].find(({ name }) => name === call.name);
    yield* sink.live({ partial: null, tools: [call] });
    const answered: Answered = yield* (
      tool === undefined
        ? Effect.succeed({ output: { text: `There is no tool ${call.name}` }, isError: true })
        : answerOf(tool, call.arguments, { callId: call.callId, resumes: () => isClosing })
    ).pipe(
      Effect.onInterrupt(() =>
        isClosing ? Effect.void : add(resultOf(call, { output: { text: "" }, isError: true }), true),
      ),
    );
    yield* add(resultOf(call, answered));
    return answered.output.endsTurn === true;
  });

  /** Tells of a request to the model, which has said all that it says. */
  const measure = Effect.fnUntraced(function* (began: number, before: number) {
    const used = { input: 0, output: total - before, cacheRead: 0, cacheWrite: 0, cost: 0 };
    yield* sink.measured({
      _tag: "ModelCall",
      model: MODEL,
      from: began,
      to: yield* Clock.currentTimeMillis,
      outcome: "stop",
      used,
      ...(cache === undefined ? {} : { keptUntil: began + cache }),
    });
  });
  /** One step of the model after another, until it has nothing to do. Answers with why it failed, if it did. */
  const think = Effect.gen(function* () {
    for (;;) {
      yield* save;
      const [began, before] = [yield* Clock.currentTimeMillis, total];
      const step = nextStep(
        transcript.all(),
        settings?.effort,
        tools.some(({ name }) => name === STATUS_TOOL),
      );
      if (step._tag === "Refuse") {
        return step.why;
      }
      if (step._tag === "Answer") {
        if (step.text.includes(SUMS_UP_AT_WORK)) {
          yield* sink.live({ partial: null, tools: [], isSummingUp: true });
          yield* summing;
        }
        yield* say(step.text);
        yield* measure(began, before);
        return undefined;
      }
      calls += 1;
      const call = {
        callId: CallId.make(`call-${countsCalls ? calls : newId()}`),
        name: step.name,
        arguments: step.arguments,
      };
      total += 1;
      yield* add({ kind: "answer", text: "", call });
      yield* measure(began, before);
      if (yield* run(call)) {
        return undefined;
      }
      if (typeof settings?.maxSteps === "number" && roundsOf(transcript.all()) >= settings.maxSteps) {
        return "It took too many steps.";
      }
    }
  });

  const work = (before: Effect.Effect<unknown, LeaseLost>) =>
    Effect.gen(function* () {
      yield* idle.close;
      const fiber = yield* Effect.forkChild(Effect.andThen(before, think));
      turn = fiber;
      const exit = yield* Fiber.await(fiber);
      turn = undefined;
      // Only an interruption is a stop. What broke is not told as one.
      if (exit._tag === "Failure" && !Exit.hasInterrupts(exit)) {
        return yield* Effect.failCause(exit.cause);
      }
      if (exit._tag === "Failure" && partial !== "") {
        const text = partial;
        partial = "";
        yield* add({ kind: "answer", text }, true);
      }
      yield* exit._tag === "Failure"
        ? end("stopped")
        : exit.value === undefined
          ? end("done")
          : end("failed", exit.value);
      return yield* idle.open;
    });

  yield* Queue.take(inbox).pipe(
    Effect.flatMap(({ message, taken }) =>
      work(
        Effect.andThen(
          add({ kind: "message", text: message.text, messageId: message.id, images: message.images.length }),
          Deferred.succeed(taken, undefined),
        ),
      ),
    ),
    Effect.forever,
    Effect.catchTag("LeaseLost", () => Effect.void),
    Effect.tapDefect((defect) => Effect.logError("The simple engine broke", { defect })),
    Effect.forkScoped,
  );
  // Closed after this, so whatever runs knows by then that it is no stop.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      isClosing = true;
    }),
  );

  const finish = Effect.fnUntraced(function* (results: ReadonlyArray<LateResult>) {
    const open = results.flatMap(({ callId, output, isError }) => {
      const call = transcript
        .all()
        .flatMap((entry) => (entry.kind === "answer" ? (entry.call ?? []) : []))
        .find((one) => one.callId === callId);
      return call === undefined ? [] : [resultOf(call, { output, isError })];
    });
    // Its record came too late for some.
    if (open.length < results.length) {
      return false;
    }
    yield* idle.close;
    yield* work(Effect.forEach(open, (entry) => add(entry), { discard: true })).pipe(
      Effect.catchTag("LeaseLost", () => Effect.void),
      Effect.forkIn(scope),
    );
    return true;
  });

  const session: EngineSession = {
    held: new Set([...unsure.messages, ...unsure.items].filter((one) => held.has(one))),
    configure: (wanted) =>
      Effect.sync(() => {
        if (settings !== undefined && settings.instructions !== wanted.instructions) {
          return "later";
        }
        settings = wanted;
        return "now";
      }),
    offer: (wanted) =>
      Effect.sync(() => {
        toolsets = wanted;
      }),
    submit: Effect.fnUntraced(function* (message) {
      const before = seen.get(message.id);
      if (before !== undefined) {
        return yield* Deferred.await(before);
      }
      if (held.has(message.id)) {
        return undefined;
      }
      const taken = yield* Deferred.make<void>();
      seen.set(message.id, taken);
      yield* idle.close;
      yield* Queue.offer(inbox, { message, taken });
      return yield* Deferred.await(taken);
    }),
    settled: idle.await,
    stop: Effect.gen(function* () {
      yield* summary === undefined ? Effect.void : Fiber.interrupt(summary);
      yield* turn === undefined ? Effect.void : Effect.andThen(Fiber.interrupt(turn), idle.await);
    }),
    finish,
    ...(aside === undefined
      ? {}
      : {
          aside: (question) =>
            Effect.map(aside(question), (text) => ({
              text,
              used: { [MODEL]: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0 } },
            })),
        }),
    ...(cache === undefined
      ? {}
      : {
          compact: Effect.fnUntraced(function* () {
            // Some say what goes on each time that anything changes, also as they begin with this.
            yield* sink.live({ partial: null, tools: [] });
            summary = yield* Effect.forkChild(summing);
            const exit = yield* Fiber.await(summary);
            summary = undefined;
            if (Exit.isFailure(exit)) {
              return yield* new EngineFailed({ operation: "compact", cause: new Error("It was stopped") });
            }
            return yield* sink
              .record([{ _tag: "Compacted", nativeId: newId(), summary: "All that was said, in short." }])
              .pipe(Effect.mapError((cause) => new EngineFailed({ operation: "compact", cause })));
          }),
        }),
  };
  return session;
});

export const makeSimpleEngine = (options: SimpleOptions): Engine => ({
  id: EngineId.make(options.id ?? "simple"),
  name: "Simple",
  can: { steer: false, goOn: false, ...(options.cache === undefined ? {} : { compact: true }) },
  protocols: [],
  options: Schema.Struct({}),
  models: Effect.succeed([
    {
      id: MODEL,
      name: "Simple echo",
      vendor: "Simple",
      provider: "simple",
      efforts: ["off"],
      defaultEffort: "off",
      superseded: false,
    },
  ]),
  open: (asked) => openSimple(options, asked),
  forget: (native) => Effect.sync(() => void options.store.delete(native)),
});
