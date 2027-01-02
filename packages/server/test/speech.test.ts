// @module-tag database
import type { AttachmentId } from "@loft/domain/Attachment";
import { ModelId } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import { NOTHING } from "@loft/domain/Settings";
import { SpeechRpcs } from "@loft/domain/SpeechRpcs";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { Providers } from "../src/providers/Providers.ts";
import { speechRpcs } from "../src/speech/rpcs.ts";
import { Threads } from "../src/threads/Threads.ts";
import { SAID } from "./support/fakes/modelApis.ts";
import { provide } from "./support/kits/modelKit.ts";
import { attach, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { configure, saveSettings } from "./support/saidSettings.ts";

/** A provider that has these, until the test is over. */
const gateway = Effect.fnUntraced(function* (...models: ReadonlyArray<string>) {
  const made = yield* provide(Object.fromEntries(models.map((id) => [id, {}])));
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      saveSettings({}),
      Effect.flatMap(Providers, ({ remove }) => remove(made.name)),
    ),
  );
  return made;
});
const client = Effect.flatMap(Layer.build(speechRpcs), (answering) =>
  Effect.provideContext(RpcTest.makeClient(SpeechRpcs, { flatten: true }), answering),
);
const recorded = attach("speech.webm", new Uint8Array([1, 2, 3]), "audio/webm");
const isThere = (id: AttachmentId) =>
  Effect.gen(function* () {
    return yield* Effect.isSuccess((yield* Attachments).get(id));
  });
const usedBy = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ used: unknown }>`SELECT side_used AS used FROM threads WHERE id = ${id}`;
  return row?.used;
});

// How a provider is asked is in the tests of `plugins/speech`, and which model is taken in `speechModels.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  /** Speaks for a place, with a new recording. */
  const speak = Effect.fnUntraced(function* (
    at: SpeechPlace,
    more: { readonly model?: Chosen; readonly uses?: ModelId; readonly before?: string } = {},
  ) {
    const { id } = yield* recorded;
    const ask = yield* client;
    return {
      id,
      written: yield* Effect.result(
        ask("speech.write", { newId: crypto.randomUUID(), attachmentId: id, seconds: 3, at, ...more }),
      ),
    };
  });

  it.effect("writes down a recording with what is chosen, and forgets it once the text is there", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* gateway("whisper-large-v3-turbo");
      const { id: threadId, projectId } = yield* thread();
      yield* configure(projectId, {
        settings: {
          speechModel: model("whisper-large-v3-turbo"),
          speechInstructions: "nimbus, without a full stop",
          repositories: ["https://github.com/acme/pier"],
        },
      });
      const { title } = yield* (yield* Threads).get(threadId);
      const { id, written } = yield* speak({ _tag: "Thread", threadId }, { before: "And then" });
      expect(written).toMatchObject({ success: { text: SAID, model: model("whisper-large-v3-turbo") } });
      expect(yield* isThere(id)).toBe(false);
      const prompt = apis.asked[0]?.body["prompt"];
      expect(prompt).toMatch(/^nimbus, without a full stop /);
      expect(prompt).toContain("pier");
      expect(prompt).toContain(title.slice(0, 20));
      expect(prompt).toMatch(/And then$/);
    }),
  );

  it.effect("goes by the presets of a zone for a project that is still to begin", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* gateway("whisper-large-v3");
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      yield* saveSettings({ speechInstructions: "numbers as words" });
      const preset = yield* catalog.createPreset({
        name: "Dictation",
        description: "",
        mode: "enforced",
        priority: 0,
        settings: { speechModel: model("whisper-large-v3"), speechInstructions: "numbers as digits" },
        holds: [{ _tag: "Zone", zoneId }],
      });
      yield* Effect.addFinalizer(() => Effect.orDie(catalog.removePreset(preset.id)));
      expect((yield* speak({ _tag: "Zone", zoneId })).written).toMatchObject({ success: { text: SAID } });
      expect(apis.asked[0]?.body["prompt"]).toBe("numbers as digits");
    }),
  );

  it.effect("keeps the recording where that failed, for another try, also with another model", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* gateway("whisper-large-v3-turbo", "whisper-large-v3");
      const { id: threadId } = yield* thread();
      const { id: attachmentId } = yield* recorded;
      const ask = yield* client;
      const write = (name: string) =>
        ask("speech.write", {
          newId: crypto.randomUUID(),
          attachmentId,
          seconds: 3,
          at: { _tag: "Thread", threadId },
          model: model(name),
        });
      apis.failing.push({ status: 500, body: "" });
      const failed = yield* Effect.flip(write("whisper-large-v3"));
      expect(failed).toMatchObject({ reason: "Failed", detail: expect.stringContaining("status 500") });
      apis.transcript = { text: "  " };
      expect(yield* Effect.flip(write("whisper-large-v3"))).toMatchObject({
        reason: "Failed",
        detail: expect.stringContaining("heard no words"),
      });
      delete apis.transcript;
      expect(yield* isThere(attachmentId)).toBe(true);
      expect(yield* write("whisper-large-v3-turbo")).toMatchObject({ text: SAID });
      expect(yield* Effect.flip(write("whisper-large-v3-turbo"))).toMatchObject({ reason: "Gone" });
    }),
  );

  it.effect("asks nobody whom the person did not mean, and says that one has to be chosen", () =>
    Effect.gen(function* () {
      const { apis, name, model } = yield* gateway("whisper-large-v3-turbo");
      const { id: threadId, projectId } = yield* thread();
      const nobody = { failure: { reason: "NoModel" } };
      expect((yield* speak({ _tag: "Thread", threadId })).written).toMatchObject(nobody);
      expect(
        (yield* speak({ _tag: "Project", projectId }, { uses: ModelId.make("elsewhere/gpt-6-sol") })).written,
      ).toMatchObject(nobody);
      yield* saveSettings({ speechModel: NOTHING });
      expect((yield* speak({ _tag: "Project", projectId }, { uses: model("gpt-6-sol") })).written).toMatchObject(
        nobody,
      );
      yield* saveSettings({ speechModel: model("gone") });
      expect((yield* speak({ _tag: "Thread", threadId })).written).toMatchObject(nobody);
      yield* saveSettings({
        restrictions: [{ models: model("whisper-large-v3-turbo"), rule: "never", by: { provider: name } }],
      });
      expect(
        (yield* speak({ _tag: "Thread", threadId }, { model: model("whisper-large-v3-turbo") })).written,
      ).toMatchObject(nobody);
      expect(apis.asked).toEqual([]);
      yield* saveSettings({});
      const own = yield* speak({ _tag: "Project", projectId }, { uses: model("gpt-6-sol") });
      expect(own.written).toMatchObject({ success: { text: SAID } });
    }),
  );

  it.effect("pays once for a try whose connection broke, and answers whoever asks for it again", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* gateway("whisper-large-v3");
      const isHeard = yield* Deferred.make<void>();
      apis.hearing = Deferred.await(isHeard);
      const { projectId } = yield* thread();
      const { id: attachmentId } = yield* recorded;
      const ask = yield* client;
      const wish = {
        newId: crypto.randomUUID(),
        attachmentId,
        seconds: 3,
        at: { _tag: "Project", projectId },
        model: model("whisper-large-v3"),
      } as const;
      const first = yield* Effect.forkChild(ask("speech.write", wish));
      yield* waitUntil("the service to be asked", (count) => count === 1)(Effect.sync(() => apis.asked.length));
      yield* Fiber.interrupt(first);
      const second = yield* Effect.forkChild(ask("speech.write", wish));
      yield* Deferred.succeed(isHeard, undefined);
      expect(yield* Fiber.join(second)).toMatchObject({ text: SAID });
      expect(yield* ask("speech.write", wish)).toMatchObject({ text: SAID });
      expect(apis.asked).toHaveLength(1);
    }),
  );

  it.effect("counts what it took and cost for the thread", () =>
    Effect.gen(function* () {
      const { name, model } = yield* gateway("gpt-6.3-astra");
      yield* (yield* Providers).saveModels(name, [
        {
          id: "gpt-6.3-astra",
          own: {
            takes: ["text", "audio"],
            makes: ["text"],
            price: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
          },
        },
      ]);
      const { id: threadId } = yield* thread();
      const hearing = model("gpt-6.3-astra");
      yield* saveSettings({ speechModel: hearing });
      yield* speak({ _tag: "Thread", threadId });
      expect(yield* usedBy(threadId)).toMatchObject({ [hearing]: { input: 187, output: 90, cost: 0.005096 } });
    }),
  );

  it.effect("takes only a recording that belongs to no message", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* gateway("whisper-large-v3");
      const { projectId } = yield* thread();
      const ask = yield* client;
      const write = (attachmentId: AttachmentId) =>
        Effect.flip(
          ask("speech.write", {
            newId: crypto.randomUUID(),
            attachmentId,
            seconds: 3,
            at: { _tag: "Project", projectId },
            model: model("whisper-large-v3"),
          }),
        );
      const note = yield* attach("notes.txt", new Uint8Array([1]));
      expect(yield* write(note.id)).toMatchObject({ reason: "Failed", detail: "notes.txt is no recording" });
      const song = yield* attach("song.mp3", new Uint8Array([1]), "audio/mpeg");
      yield* (yield* Attachments).claim([song.id], projectId);
      expect(yield* write(song.id)).toMatchObject({ reason: "Failed" });
      expect(apis.asked).toEqual([]);
    }),
  );
});
