// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { mentionHref } from "@loft/domain/Mention";
import { EngineId } from "@loft/domain/Engine";
import type { Model, ModelId } from "@loft/domain/Model";
import type { Restriction } from "@loft/domain/Restriction";
import type { Settings } from "@loft/domain/Settings";
import type { StartThread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { expect, layer } from "@effect/vitest";

import { Engines } from "../src/engines/Engines.ts";
import { SideModels } from "../src/asking/SideModels.ts";
import { Outside } from "../src/outside/Outside.ts";
import { Threads } from "../src/threads/Threads.ts";
import { reaching } from "./support/kits/outsideAccess.ts";
import { PI, profile, provide } from "./support/kits/modelKit.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { configure } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";

// Pi, and beside it a second engine that offers the same models: `docs/internals/models.md` says which one runs what.

const SECOND = EngineId.make("second");
const only = (models: string, engine: EngineId): Restriction => ({ models, rule: "only", by: { engine } });

const withSecond = Effect.fnUntraced(function* () {
  const engines = yield* Engines;
  const pi = yield* engines.find(PI);
  yield* engines.register({ ...(pi ?? (yield* Effect.die("Pi does not run"))).engine, id: SECOND, name: "Second" });
});

let count = 0;
/** A project of its own, with models of a provider of its own. */
const placeWith = Effect.fnUntraced(function* (settings: Settings = {}) {
  count += 1;
  const { model, name: provider } = yield* provide({ "claude-a": {}, "claude-b": {}, "gpt-a": {} });
  const { id, name } = yield* projectIn(null, { name: `Strict ${count}`, settings });
  const begin = Effect.fnUntraced(function* (chosen: ModelId, engine?: EngineId) {
    return yield* (yield* Threads).start("user", {
      place: { projectId: id },
      model: chosen,
      ...(engine === undefined ? {} : { engine }),
      effort: null,
      message: { text: "hello", attachmentIds: [] },
    });
  });
  return { id, name, provider, begin, claude: model("claude-a"), other: model("claude-b"), gpt: model("gpt-a") };
});
const saying = (settings: Settings) => ({ settings });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "runs a model on the engine that settings name, also with no word of it, and on the next one while that is off",
    () =>
      Effect.gen(function* () {
        const place = yield* placeWith({ engines: { Claude: { engine: SECOND } } });
        const on = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* withSecond();
            const [claude, gpt] = [yield* place.begin(place.claude), yield* place.begin(place.gpt)];
            const byHand = yield* place.begin(place.claude, PI);
            return { id: claude.id, engines: [claude.engine, gpt.engine, byHand.engine] };
          }),
        );
        const off = yield* place.begin(place.claude);
        const kept = yield* (yield* Threads).get(on.id);
        const seen = { on: on.engines, off: off.engine, kept: kept.engine };
        expect(seen).toEqual({ on: [SECOND, PI, PI], off: PI, kept: SECOND });
      }),
  );

  it.effect("leaves a thread its engine until somebody chooses a model again", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const { update } = yield* Threads;
      const { id: projectId, begin, claude, other } = yield* placeWith();
      const { id, engine } = yield* begin(claude);
      yield* configure(projectId, saying({ engines: { Claude: { engine: SECOND } } }));
      const thought = yield* update(id, { effort: "low" });
      const chosen = yield* update(id, { model: other });
      const seen = [engine, thought.engine, chosen.engine];
      expect(seen).toEqual([PI, PI, SECOND]);
    }),
  );

  it.effect(
    "starts nothing that is forbidden, by a person, an automation or a profile, and says which rule it is and where",
    () =>
      Effect.gen(function* () {
        yield* withSecond();
        const threads = yield* Threads;
        const {
          id: projectId,
          name,
          begin,
          claude,
          gpt,
        } = yield* placeWith({ restrictions: [only("Claude", SECOND)] });
        const place = { projectId };
        const { id: ofPi } = yield* profile({ model: claude, name: `On Pi ${name}` });
        const message = { text: "hello", attachmentIds: [] };
        const profiled = { place, model: { profile: ofPi }, effort: null, message };
        const seen = {
          name,
          person: (yield* Effect.flip(begin(claude, PI))).message,
          profile: (yield* Effect.flip(threads.start("user", profiled))).message,
          automation: yield* Effect.flip(
            threads.start("automation", {
              place,
              model: claude,
              engine: PI,
              effort: null,
              message: { text: "hello", ceiling: null },
              title: "Each day",
            }),
          ),
          allowed: [(yield* begin(claude)).engine, (yield* begin(gpt)).engine],
        };
        const said = `“All Claude models only on Second” is a rule of the project ${seen.name}`;
        expect(seen.person).toBe(`${said}. Choose another model or harness.`);
        expect(seen.profile).toBe(
          `The profile “On Pi ${seen.name}” may not be used: ${said}. Choose another profile or model.`,
        );
        expect(seen.automation).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
        expect(seen.allowed).toEqual([SECOND, PI]);
      }),
  );

  it.effect("takes no message in a thread that has what is forbidden since, until another agent is chosen", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const threads = yield* Threads;
      const { id: projectId, begin, claude } = yield* placeWith();
      const { id } = yield* begin(claude, PI);
      yield* configure(projectId, saying({ restrictions: [only("Claude", SECOND)] }));
      const more = { source: "user", text: "more" } as const;
      const refused = [
        yield* Effect.flip(threads.enqueue(id, more)),
        yield* Effect.flip(threads.update(id, { engine: PI })),
        yield* Effect.flip(threads.update(id, { model: claude, engine: PI })),
      ].map((error) => error._tag === "Rejected" && error.reason._tag);
      const { engine } = yield* threads.update(id, { model: claude });
      const seen = { refused, engine, taken: yield* threads.enqueue(id, more) };
      expect(seen).toEqual({ refused: ["TurnedOff", "TurnedOff", "TurnedOff"], engine: SECOND, taken: true });
    }),
  );

  it.effect("has subagents and threads that agents start keep to it", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const threads = yield* Threads;
      const place = yield* placeWith();
      const { id: projectId, claude, gpt } = place;
      const { id: ofPi } = yield* profile({ model: claude });
      const { id: parentId } = yield* thread([], projectId);
      yield* configure(
        projectId,
        saying({
          subagentModel: { profile: ofPi },
          restrictions: [only("Claude", SECOND), { models: gpt, rule: "never", by: { provider: place.provider } }],
        }),
      );
      const child = (callId: string, model?: ModelId) =>
        threads.createChild({ parentId, callId: CallId.make(callId), title: "t", task: "t", work: model && { model } });
      const usual = yield* child("usual");
      const chosen = yield* child("chosen", claude);
      const delegated = resultOf(yield* say(parentId, call("delegate", { title: "t", task: "t", model: gpt })));
      const project = mentionHref({ kind: "project", id: projectId });
      const started = resultOf(
        yield* say(parentId, call("start_thread", { title: "t", task: "t", project, model: gpt })),
      );
      const seen = {
        usual: [usual.model, usual.engine],
        chosen: chosen.engine,
        refused: [delegated?.isError, started?.isError],
      };
      // The profile of the settings may not be used, so it works as its parent does.
      expect(seen).toEqual({ usual: ["demo/echo", PI], chosen: SECOND, refused: [true, true] });
    }),
  );

  it.effect("offers programs outside and plugins only what is left, and tells programs no names of places", () =>
    Effect.gen(function* () {
      yield* withSecond();
      const outside = yield* Outside;
      const side = yield* SideModels;
      const {
        id: projectId,
        name,
        claude,
        gpt,
      } = yield* placeWith({
        restrictions: [
          only("Claude", SECOND),
          // Together they leave none.
          only("GPT", PI),
          { models: "GPT", rule: "never", by: { engine: PI } },
        ],
      });
      const who = yield* reaching([{ projectId }]);
      const mine = (all: ReadonlyArray<Pick<Model, "id" | "engine">>) =>
        all.flatMap(({ id, engine }) => (id === claude ? [`claude ${engine}`] : id === gpt ? [`gpt ${engine}`] : []));
      const refused = yield* Effect.flip(
        outside.start(who, { projectId, title: "t", text: "hello", model: gpt, effort: null }),
      );
      const { id: threadId } = yield* thread([], projectId);
      const asked = yield* Effect.option(
        side.ask({
          of: { threadId },
          task: { name: "tides/model", title: "Tides" },
          model: gpt,
          instructions: "",
          text: "hello",
        }),
      );
      const answered = yield* Effect.option(
        side.ask({
          of: { threadId },
          task: { name: "tides/model", title: "Tides" },
          model: claude,
          instructions: "",
          text: "hello",
        }),
      );
      const seen = {
        name,
        outside: mine(yield* outside.models(who)),
        plugins: mine(yield* side.offered(projectId)),
        refused,
        asked: Option.isSome(asked),
        answered: Option.isSome(answered),
      };
      expect(seen).toMatchObject({
        outside: ["claude second"],
        plugins: ["claude second"],
        refused: { _tag: "Rejected", reason: { _tag: "TurnedOff" } },
        asked: false,
        answered: true,
      });
      expect(seen.refused.message).not.toContain(seen.name);
    }),
  );

  it.effect(
    "runs a model through the provider that settings name, if that has the same one, and keeps what a person chose",
    () =>
      Effect.gen(function* () {
        const threads = yield* Threads;
        const [one, other] = [yield* provide({ "claude-opus-5-6": {} }), yield* provide({ "claude-opus-5-6": {} })];
        const engines = { Claude: { engine: PI, providers: [other.name] as const } };
        const { id: projectId } = yield* projectIn(null, { settings: { engines } });
        const begin = (chosen: Pick<StartThread, "model" | "engine">) =>
          Effect.map(
            threads.start("user", {
              ...chosen,
              place: { projectId },
              effort: null,
              message: { text: "hello", attachmentIds: [] },
            }),
            ({ model }) => model,
          );
        const model = one.model("claude-opus-5-6");
        const named = yield* begin({ model });
        const byHand = yield* begin({ model, engine: PI });
        yield* configure(projectId, saying({ providers: { [one.name]: false } }));
        const instead = yield* begin({ model });
        const seen = {
          named: named === other.model("claude-opus-5-6"),
          byHand: byHand === model,
          isElsewhere: !instead.startsWith(`${one.name}/`),
        };
        expect(seen).toEqual({ named: true, byHand: true, isElsewhere: true });
      }),
  );
});
