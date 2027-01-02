// @module-tag database
import { EngineId } from "@loft/domain/Engine";
import { mentionHref } from "@loft/domain/Mention";
import type { ModelId } from "@loft/domain/Model";
import { NOTHING } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Engines } from "../src/engines/Engines.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { Providers } from "../src/providers/Providers.ts";
import { PI, profile, provide } from "./support/kits/modelKit.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { childrenOf, projectIn, startedBy } from "./support/threads.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

// What an agent hears of what it can start, and what comes of it: `docs/guide/agents.md`.

const SECOND = EngineId.make("second");
const withSecond = Effect.fnUntraced(function* () {
  const engines = yield* Engines;
  const pi = yield* engines.find(PI);
  yield* engines.register({ ...(pi ?? (yield* Effect.die("Pi does not run"))).engine, id: SECOND, name: "Second" });
});

let count = 0;
/** A thread in a project of its own, with models that nobody else has. */
const place = Effect.fnUntraced(function* (settingsOf: (model: (id: string) => ModelId) => Settings = () => ({})) {
  const word = `m${(count += 1)}`;
  const { model: idOf, name: provider } = yield* provide({
    [`claude-${word}-large`]: {},
    [`claude-${word}-small`]: {},
  });
  const model = (id: string) => idOf(`claude-${word}-${id}`);
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const project = yield* projectIn(zoneId, { name: `Harbour ${word}`, settings: settingsOf(model) });
  const asker = yield* thread([env], project.id);
  const ask = Effect.fnUntraced(function* (tool: string, input: Record<string, unknown>) {
    const result = resultOf(yield* say(asker.id, call(tool, input)));
    return { isError: result?.isError, text: result?.text ?? "" };
  });
  return { word, model, provider, zoneId, env, project, asker, ask };
});
const newest = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const all = [...(yield* startedBy(id)), ...(yield* childrenOf(id))];
  return yield* Effect.fromNullishOr(all.toSorted((one, other) => other.updatedAt - one.updatedAt)[0]);
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("starts a thread, a project and a subagent with what a person could choose, by the names they have", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const { word, model, asker, ask } = yield* place((id) => ({ model: id("small"), effort: "high", speed: "fast" }));
      yield* projectSays(asker.projectId, ofOwn("projects", "allow"));

      const asked = { model: `${word} large`, harness: "second", effort: "low", level: "Read only" };
      const has = { model: model("large"), engine: SECOND, effort: "low", level: "read" };
      expect((yield* ask("start_thread", { title: "t", task: "hello", wait: false, ...asked })).isError).toBe(false);
      const started = yield* newest(asker.id);
      expect(started).toMatchObject(has);
      expect(started.speed).toBeUndefined();
      expect((yield* ask("start_project", { name: "p", task: "hello", wait: false, ...asked })).isError).toBe(false);
      expect(yield* newest(asker.id)).toMatchObject(has);
      expect((yield* ask("delegate", { title: "s", task: "hello", ...asked })).isError).toBe(false);
      const [child] = yield* childrenOf(asker.id);
      expect(child).toMatchObject(has);

      yield* ask("start_thread", { title: "usual", task: "hello", wait: false });
      const usual = (yield* startedBy(asker.id)).find(({ title }) => title === "usual");
      expect(usual).toMatchObject({ model: model("small"), effort: "high", speed: "fast" });
    }),
  );

  it.effect("starts one by a profile, and none beyond its own level", () =>
    Effect.gen(function* () {
      const { word, model, asker, ask } = yield* place(() => ({ level: "colleague" }));
      const { id } = yield* profile({ model: model("small"), name: `Quick ${word}`, effort: "low" });
      yield* ask("start_thread", { title: "t", task: "hello", wait: false, profile: `quick ${word}` });
      expect(yield* newest(asker.id)).toMatchObject({ model: model("small"), profile: { id } });
      const beyond = yield* ask("start_thread", { title: "t", task: "hello", level: "Full access" });
      expect(beyond).toMatchObject({ isError: true, text: expect.stringContaining("Read only, Ask first, Colleague") });
      expect(beyond.text).not.toContain("Standard");
    }),
  );

  it.effect("says what there is to choose from, and nothing of what may not be used there", () =>
    Effect.gen(function* () {
      const { word, model, asker, ask } = yield* place((id) => ({
        subagentModel: id("small"),
        restrictions: [{ models: id("large"), rule: "never", by: { engine: PI } }],
      }));
      yield* profile({ model: model("small"), name: `Quick ${word}`, purpose: "Small things, cheap" });
      yield* profile({ model: model("large"), name: `Slow ${word}` });
      const other = yield* projectIn(null);
      yield* profile({ model: model("small"), name: `Private ${word}`, projectId: other.id });
      const { text } = yield* ask("start_options", {});
      expect(text).toContain("This thread: demo/echo");
      expect(text).toMatch(new RegExp(`Usual for subagents: .*${word}-small`));
      expect(text).toMatch(new RegExp(`- Quick ${word}: .*small.*For: Small things, cheap`));
      expect(text).toMatch(new RegExp(`- .*${word}-small: Pi`));
      expect(text).not.toContain(`${word}-large`);
      expect(text).not.toContain(`Slow ${word}`);
      expect(text).not.toContain(`Private ${word}`);
      expect(text).toContain("5 subagents");
      expect(text).toContain("Levels: Read only, Ask first, Colleague, Standard\n");
      expect(yield* startedBy(asker.id)).toEqual([]);
    }),
  );

  it.effect("says what makes images, apart from what runs agents, while something may", () =>
    Effect.gen(function* () {
      const { word, ask } = yield* place();
      const none = yield* ask("start_options", {});
      expect(none.text).not.toContain("mages");
      const { name, model } = yield* provide({ [`${word}-image-1`]: {}, [`${word}-image-2`]: {} });
      yield* Effect.addFinalizer(() => Effect.flatMap(Providers, ({ remove }) => remove(name)));
      const all = yield* ask("start_options", {});
      expect(all.text).toContain(`Usual for images: ${model(`${word}-image-2`)}\n`);
      expect(all.text).toMatch(new RegExp(`\nFor images, .*\n- ${model(`${word}-image-1`)}: .*\n- .*image-2: `));
      const found = yield* ask("start_options", { model: `${word} image` });
      expect(found.text).toMatch(new RegExp(`^For images, .*\n- ${model(`${word}-image-1`)}`));
      const both = yield* ask("start_options", { model: word });
      expect(both.text).toContain(`claude-${word}-large: Pi`);
      expect(both.text).toContain(model(`${word}-image-2`));
      yield* saveSettings({ imageModel: NOTHING });
      expect((yield* ask("start_options", {})).text).not.toContain("mages");
      expect((yield* ask("start_options", { model: `${word}-image-1` })).isError).toBe(true);
      yield* saveSettings({});
    }),
  );

  it.effect("gives a script values to choose by", () =>
    Effect.gen(function* () {
      const { word, model, ask } = yield* place();
      const code = `const { models } = await tools.start_options({});
        return models.find(({ model }) => model.includes("${word}-large"));`;
      const { text } = yield* ask("codemode", { code });
      expect(text).toContain(model("large"));
      expect(text).toContain('"harnesses"');
    }),
  );

  it.effect("finds a project by a word, says what is in it, and knows none that it does not reach", () =>
    Effect.gen(function* () {
      const { word, zoneId, project, ask } = yield* place(() => ({ repositories: ["https://github.com/acme/tides"] }));
      const other = yield* projectIn(zoneId, { parentId: project.id, name: `Pier of ${word}`, settings: {} });
      yield* projectIn((yield* zone).id, { name: `Vault of ${word}`, settings: {} });
      const both = yield* ask("start_options", { project: word });
      expect(both.text).toContain(mentionHref({ kind: "project", id: other.id }));
      expect(both.text).toContain(mentionHref({ kind: "project", id: project.id }));
      expect(both.text).not.toContain("Vault");
      const one = yield* ask("start_options", { project: mentionHref({ kind: "project", id: project.id }) });
      expect(one.text).toContain("Repositories: https://github.com/acme/tides");
      expect(one.text).toContain("Usual for new threads:");
      const none = yield* ask("start_options", { project: `vault ${word}` });
      expect(none).toMatchObject({ isError: true, text: expect.stringContaining(`Pier of ${word}`) });
    }),
  );

  it.effect("says of a model by whom it is run, and that one is at its limit now", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const { word, model, asker, ask } = yield* place();
      const store = yield* ThreadStore;
      const given = yield* Effect.fromNullishOr(yield* store.choiceOf(asker.id));
      const until = (yield* Clock.currentTimeMillis) + 3_600_000;
      const limited = { ...given.choice, model: model("large"), engine: PI };
      yield* store.standIn(asker.id, given.choice, { choice: limited, why: "out", until });
      const { text } = yield* ask("start_options", { model: `${word} large` });
      expect(text).toMatch(/Pi.*at its limit until \d{4}-/);
      expect(text).toMatch(/Second(?!.*limit)/);
      expect(text).not.toContain(`${word}-small`);
    }).pipe(Effect.provide(ThreadStoreLive)),
  );
});
