// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { sendMessage } from "../src/actions/sendMessage.ts";
import { startThread } from "../src/actions/startThread.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { Providers } from "../src/providers/Providers.ts";
import { VoiceMessages } from "../src/actions/VoiceMessages.ts";
import { Threads } from "../src/threads/Threads.ts";
import { SAID } from "./support/fakes/modelApis.ts";
import { provide } from "./support/kits/modelKit.ts";
import { attach, settled, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { itemsOf, lastPosition } from "./support/threads.ts";

const recorded = Effect.map(attach("speech.webm", new Uint8Array([1, 2, 3]), "audio/webm"), ({ id }) => ({
  attachmentId: id,
  seconds: 7,
}));
/** A service whose model writes down what is said, until the test is over. */
const listener = Effect.gen(function* () {
  const { apis, name, model } = yield* onServer(provide({ "whisper-large-v3": {}, "whisper-large-v3-turbo": {} }));
  yield* onServer(saveSettings({ speechModel: model("whisper-large-v3") }));
  yield* Effect.addFinalizer(() =>
    onServer(
      Effect.andThen(
        saveSettings({}),
        Effect.flatMap(Providers, ({ remove }) => remove(name)),
      ),
    ),
  );
  return { apis, model };
});
const speak = Effect.fnUntraced(function* (id: Thread.ThreadId, text = "", newId?: string) {
  const recording = yield* recorded;
  yield* sendMessage(id, { text, attachmentIds: [], recording }, { newId });
  return recording;
});
const waiting = (id: Thread.ThreadId) => Effect.flatMap(Threads, (threads) => threads.waiting(id));
const untilWaiting = (
  id: Thread.ThreadId,
  what: string,
  isSo: (all: ReadonlyArray<Thread.WaitingMessage>) => boolean,
) => waiting(id).pipe(waitUntil(what, isSo));
const untilFailed = (id: Thread.ThreadId) =>
  untilWaiting(id, "the failure", ([first]) => first?.unwritten?._tag === "Failed");
const saidIn = (id: Thread.ThreadId, after = 0) =>
  Effect.map(itemsOf(id, after), (items) =>
    items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : [])),
  );

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows at once what was said, and has the agent answer once the words are there", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          const before = yield* lastPosition(id);
          const recording = yield* speak(id, "About the pier:", "one");
          const [shown] = yield* waiting(id);
          expect(shown).toMatchObject({
            unwritten: { _tag: "Writing" },
            content: { text: "About the pier:", recording, attachments: [{ id: recording.attachmentId }] },
          });
          expect(yield* lastPosition(id)).toBe(before);
          // The connection broke, and nobody knew whether it came.
          yield* sendMessage(id, { text: "About the pier:", attachmentIds: [], recording }, { newId: "one" });
          yield* Deferred.succeed(isHeard, undefined);
          const items = yield* settled(id, before);
          expect(items.filter(({ content }) => content._tag === "User")).toMatchObject([
            { content: { text: `About the pier:\n\n${SAID}`, recording, sentAs: "sent:one" } },
          ]);
          yield* sendMessage(id, { text: "About the pier:", attachmentIds: [], recording }, { newId: "one" });
          expect(yield* waiting(id)).toEqual([]);
          expect(apis.asked).toHaveLength(1);
          expect(yield* Effect.isSuccess((yield* Attachments).get(recording.attachmentId))).toBe(true);
        }),
      );
    }),
  );

  it.effect("keeps the order in which things were said, whatever is written down first", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          const before = yield* lastPosition(id);
          yield* speak(id, "first");
          yield* waitUntil("the service to be asked", (count) => count === 1)(Effect.sync(() => apis.asked.length));
          delete apis.hearing;
          yield* speak(id, "second");
          yield* waitUntil("the other one", (count) => count === 2)(Effect.sync(() => apis.asked.length));
          expect((yield* waiting(id)).map(({ content }) => content.text)).toEqual(["first", "second"]);
          yield* Deferred.succeed(isHeard, undefined);
          yield* saidIn(id, before).pipe(waitUntil("both", (said) => said.length === 2));
          expect(yield* saidIn(id, before)).toEqual([`first\n\n${SAID}`, `second\n\n${SAID}`]);
        }),
      );
    }),
  );

  it.effect("says what failed and keeps the sound, for another try, also with another model", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* listener;
      yield* onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          const before = yield* lastPosition(id);
          apis.failing.push({ status: 500, body: "" });
          const { attachmentId } = yield* speak(id);
          const [failed] = yield* untilFailed(id);
          expect(failed?.unwritten).toMatchObject({ detail: expect.stringContaining("status 500") });
          expect(yield* Effect.isSuccess((yield* Attachments).get(attachmentId))).toBe(true);
          const voices = yield* VoiceMessages;
          const both = yield* (yield* Profiles).create({
            name: "Both",
            _tag: "Order",
            asks: "speech",
            models: [model("whisper-large-v3"), model("whisper-large-v3-turbo")],
          });
          apis.failing.push({ status: 502, body: "" }, { status: 503, body: "" });
          yield* voices.again(id, failed?.id ?? "", { profile: both.id });
          yield* untilWaiting(id, "what each said", ([first]) => {
            const how = first?.unwritten;
            return how?._tag === "Failed" && /status 502\n.*status 503/.test(how.detail);
          });
          yield* voices.again(id, failed?.id ?? "", model("whisper-large-v3-turbo"));
          yield* settled(id, before);
          expect(yield* saidIn(id, before)).toEqual([SAID]);
          expect(apis.asked.map(({ body }) => body["model"])).toEqual(
            ["", "", "-turbo", "-turbo"].map((end) => `whisper-large-v3${end}`),
          );
          expect(yield* Effect.flip(voices.again(id, failed?.id ?? ""))).toMatchObject({ _tag: "NotFound" });
        }),
      );
    }),
  );

  it.effect("lets the person take back what is not written down, and sends nothing of it", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          const before = yield* lastPosition(id);
          yield* speak(id, "", "gone");
          const [shown] = yield* waiting(id);
          yield* (yield* Threads).takeOut(id, shown?.id ?? "");
          yield* speak(id, "", "gone");
          expect(yield* waiting(id)).toEqual([]);
          yield* speak(id, "stays");
          yield* Deferred.succeed(isHeard, undefined);
          yield* settled(id, before);
          expect(yield* saidIn(id, before)).toEqual([`stays\n\n${SAID}`]);
        }),
      );
    }),
  );

  it.effect("leaves the words to the next message where the person stopped the agent meanwhile", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          const before = yield* lastPosition(id);
          yield* speak(id, "first");
          yield* (yield* AgentRunner).stop(id);
          yield* Deferred.succeed(isHeard, undefined);
          const [held] = yield* untilWaiting(
            id,
            "the words",
            ([first]) => first !== undefined && first.unwritten === undefined,
          );
          expect(held?.content.text).toBe(`first\n\n${SAID}`);
          expect(yield* (yield* Threads).get(id)).toMatchObject({ state: "idle" });
          expect(yield* lastPosition(id)).toBe(before);
          yield* sendMessage(id, { text: "Go on", attachmentIds: [] });
          yield* settled(id, before);
          expect(yield* saidIn(id, before)).toEqual([`first\n\n${SAID}`, "Go on"]);
        }),
      );
    }),
  );

  it.effect("lets no failure that comes late undo what was written down, or another try", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const { id } = yield* thread();
          yield* speak(id, "first");
          yield* speak(id, "second");
          const [first, second] = yield* waiting(id);
          const failed = { _tag: "Failed", detail: "away" } as const;
          yield* threads.wrote(id, second?.id ?? "", { _tag: "Written", text: "words" });
          yield* threads.wrote(id, second?.id ?? "", failed);
          expect((yield* waiting(id)).map(({ unwritten }) => unwritten?._tag)).toEqual(["Writing", "Writing"]);
          yield* threads.wrote(id, first?.id ?? "", failed);
          yield* threads.writeAgain(id, first?.id ?? "", model("whisper-large-v3-turbo"));
          yield* threads.wrote(id, first?.id ?? "", failed);
          const [again] = yield* waiting(id);
          expect(again?.unwritten).toEqual({ _tag: "Writing" });
          yield* Deferred.succeed(isHeard, undefined);
        }),
      );
    }),
  );

  it.effect("calls a new thread by what was said in it", () =>
    Effect.gen(function* () {
      const { apis } = yield* listener;
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const recording = yield* recorded;
          const { id, title } = yield* startThread({
            place: { parentId: null, environmentIds: [] },
            model: ModelId.make("demo/echo"),
            effort: null,
            message: { text: "", attachmentIds: [], recording },
          });
          expect(title).toBe("Voice message");
          expect(yield* waiting(id)).toHaveLength(1);
          yield* Deferred.succeed(isHeard, undefined);
          yield* settled(id, 0);
          expect((yield* threads.get(id)).title).toBe(SAID);
        }),
      );
    }),
  );

  it.effect(
    "writes down after a restart what the server before had not, by the model that was chosen as it was sent",
    () =>
      Effect.gen(function* () {
        const { apis, model } = yield* listener;
        const isOver = yield* Deferred.make<void>();
        apis.hearing = Deferred.await(isOver);
        const begun = yield* onServer(
          Effect.gen(function* () {
            const { id } = yield* thread();
            const before = yield* lastPosition(id);
            const threads = yield* Threads;
            yield* threads.update(id, { speechModel: model("whisper-large-v3-turbo") });
            yield* speak(id);
            yield* waitUntil("the service to be asked", (count) => count === 1)(Effect.sync(() => apis.asked.length));
            yield* threads.update(id, { speechModel: model("whisper-large-v3") });
            return { id, before };
          }),
        );
        delete apis.hearing;
        yield* restart();
        yield* onServer(settled(begun.id, begun.before));
        expect(yield* onServer(saidIn(begun.id, begun.before))).toEqual([SAID]);
        expect(apis.asked.map(({ model: one }) => one)).toEqual(["whisper-large-v3-turbo", "whisper-large-v3-turbo"]);
        yield* Deferred.succeed(isOver, undefined);
      }),
  );
});
