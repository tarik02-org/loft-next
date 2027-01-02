// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { NOTHING } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { ImageModels } from "../src/images/ImageModels.ts";
import { Providers } from "../src/providers/Providers.ts";
import { Threads } from "../src/threads/Threads.ts";
import { DRAWER } from "./support/fakes/modelApis.ts";
import { provide } from "./support/kits/modelKit.ts";
import { attach, attached, outcomeIn, say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { PIXEL, call, resultOf, texts } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { lastPosition } from "./support/threads.ts";
import { ask } from "./support/tools.ts";

const WISH = { title: "A fox at night", prompt: "A red fox under the moon" };
const wish = (more: object = {}) => call("generate_image", { ...WISH, ...more });
const shown = (all: ReadonlyArray<{ readonly name: string }> | undefined) => all?.map(({ name }) => name);

/** A provider whose one model makes images, which is taken by itself as long as no other test has one. */
const drawing = Effect.gen(function* () {
  const { apis, name, model } = yield* provide({ "gpt-image-2": {} });
  yield* Effect.addFinalizer(() => Effect.flatMap(Providers, ({ remove }) => remove(name)));
  return { apis, name, model: model("gpt-image-2") };
});
const usedBy = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ used: unknown }>`SELECT side_used AS used FROM threads WHERE id = ${id}`;
  return row?.used;
});

// How a provider is asked is in the tests of `plugins/openai-images`, and which model is taken in `imageModels.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "has another model make an image, which the person and the agent see, and says what came of the wishes",
    () =>
      Effect.gen(function* () {
        const { apis, model } = yield* drawing;
        const { id } = yield* thread();
        const result = resultOf(yield* say(id, wish({ shape: "portrait", quality: "high" })));
        expect(result).toMatchObject({
          isError: false,
          attachments: [{ name: "A fox at night.png", mimeType: "image/png" }],
        });
        expect(shown(result?.images)).toHaveLength(1);
        expect(result?.text).toContain("/attachments/A fox at night.png in `workspace`: 3×2");
        expect(result?.text).toContain(`${DRAWER}, asked for as ${model}`);
        expect(result?.text).toContain("landscape and not portrait, and of low quality and not high");
        expect(texts(yield* say(id, "images?")).at(-1)).toContain("I see: 1");
        expect(apis.asked).toHaveLength(1);
        expect(yield* usedBy(id)).toMatchObject({ [model]: { input: 24, output: 343, cost: null } });
      }),
  );

  it.effect("has the one that is named make it, if that may be used there, and says which can", () =>
    Effect.gen(function* () {
      const { apis, model } = yield* drawing;
      const other = yield* provide({ "gpt-image-1": {}, "fox-image-3": {} });
      yield* Effect.addFinalizer(() => Effect.flatMap(Providers, ({ remove }) => remove(other.name)));
      const { id } = yield* thread();
      const named = (name: string) => ask(id, "generate_image", { ...WISH, model: name });
      expect(yield* named("Fox image")).toContain(`asked for as ${other.model("fox-image-3")}`);
      expect(other.apis.asked.at(-1)?.model).toBe("fox-image-3");
      expect(yield* named(other.model("gpt-image-1"))).toContain(`asked for as ${other.model("gpt-image-1")}`);
      const many = yield* named("gpt");
      expect(many).toContain("not one image model alone");
      expect(many).toContain(model);
      expect(many).not.toContain("fox");
      yield* saveSettings({
        restrictions: [{ models: other.model("fox-image-3"), rule: "never", by: { provider: other.name } }],
      });
      const refused = yield* named("fox-image-3");
      expect(refused).toContain("no image model “fox-image-3”");
      expect(refused).toContain(model);
      yield* saveSettings({ imageModel: NOTHING });
      expect(yield* named(model)).not.toContain("3×2");
      yield* saveSettings({});
      expect([apis.asked.length, other.apis.asked.length]).toEqual([0, 2]);
    }),
  );

  it.effect("goes by images of the person and of its own", () =>
    Effect.gen(function* () {
      const { apis } = yield* drawing;
      const file = yield* attach("pier.png", PIXEL, "image/png");
      const { id } = yield* thread();
      yield* (yield* Threads).enqueue(id, { source: "user", text: "look", attachmentIds: [file.id] });
      yield* say(id, wish());
      const references = [
        { at: "workspace", path: "/attachments/pier.png" },
        { at: "workspace", path: "/attachments/A fox at night.png" },
      ];
      const made = resultOf(yield* say(id, wish({ references })));
      expect(made).toMatchObject({ isError: false, attachments: [{ name: "A fox at night.png" }] });
      expect(made?.text).toContain("/attachments/A fox at night-2.png");
      expect(apis.asked.at(-1)?.body).toMatchObject({ image: ["pier.png", "A fox at night.png"] });
      // Nothing is asked of a provider for what cannot be.
      const { projectId } = yield* (yield* Threads).get(id);
      yield* (yield* WorkspaceFiles).write(projectId, "/workspace/notes.png", new TextEncoder().encode("no image"));
      const strange = yield* ask(id, "generate_image", {
        ...WISH,
        references: [{ at: "workspace", path: "/workspace/notes.png" }],
      });
      expect(strange).toContain("no PNG, JPEG or WebP");
      expect(apis.asked).toHaveLength(2);
    }),
  );

  it.effect("gives a script what came of it as a value, and the person the image", () =>
    Effect.gen(function* () {
      yield* drawing;
      const { id } = yield* thread();
      const code = `return await tools.generate_image(${JSON.stringify(WISH)})`;
      const result = resultOf(yield* say(id, call("codemode", { code })));
      expect(JSON.parse(result?.text ?? "")).toEqual({
        path: "/attachments/A fox at night.png",
        model: DRAWER,
        width: 3,
        height: 2,
      });
      expect(shown(result?.attachments)).toEqual(["A fox at night.png"]);
    }),
  );

  it.effect("is there only while something makes images, and nothing has turned that off", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const isThere = Effect.map(ask(id, "generate_image", WISH), (text) => text.includes("3×2"));
      const before = yield* isThere;
      const { name } = yield* drawing;
      const now = yield* isThere;
      yield* saveSettings({ imageModel: NOTHING });
      const off = yield* isThere;
      yield* saveSettings({ providers: { [name]: false } });
      const without = yield* isThere;
      yield* saveSettings({ imageModel: ModelId.make("gone/gpt-image-9") });
      const gone = yield* isThere;
      yield* saveSettings({});
      expect({ before, now, off, without, gone }).toEqual({
        before: false,
        now: true,
        off: false,
        without: false,
        gone: false,
      });
    }),
  );

  it.effect("lists what makes images apart from what runs agents, and asks for none to look at a provider", () =>
    Effect.gen(function* () {
      const { apis, name, model } = yield* provide({ "gpt-image-2": {}, "claude-opus-5-6": {} });
      const providers = yield* Providers;
      const check = yield* providers.check(name);
      expect(check.probes.map(({ model: asked }) => asked)).toEqual(["claude-opus-5-6"]);
      expect(apis.asked.map(({ protocol }) => protocol)).not.toContain("openai-images");
      const makers = (yield* (yield* ImageModels).models).filter(({ provider }) => provider === name);
      expect(makers.map(({ id }) => id)).toEqual([model("gpt-image-2")]);
      yield* providers.remove(name);
    }),
  );

  it.effect("shows the agent an image that it went on without, and asks for none again", () =>
    Effect.gen(function* () {
      const { apis } = yield* drawing;
      const isDrawn = yield* Deferred.make<void>();
      apis.drawing = Deferred.await(isDrawn);
      const { id } = yield* thread();
      yield* start(id, wish());
      yield* waitUntil("a wish for an image", (count) => count === 1)(Effect.sync(() => apis.asked.length));
      const position = yield* lastPosition(id);
      yield* start(id, "be quick");
      yield* settled(id, position);
      yield* Deferred.succeed(isDrawn, undefined);
      const outcome = yield* waitForSome("the image that was left")(outcomeIn(id));
      expect(outcome).toMatchObject({ state: "done", attachments: [{ name: "A fox at night.png" }] });
      expect(outcome.text).not.toMatch(/again/);
      expect(texts(yield* say(id, "images?")).at(-1)).toContain("I see: 1");
      expect(apis.asked).toHaveLength(1);
      const [file] = outcome.attachments ?? [];
      expect(file === undefined ? 0 : (yield* attached(file.id)).length).toBeGreaterThan(50);
    }),
  );
});
