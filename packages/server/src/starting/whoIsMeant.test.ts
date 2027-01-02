import { EngineId } from "@loft/domain/Engine";
import { BUILT_IN } from "@loft/domain/Level";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Effort, Model } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import { resolve } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { pickWork } from "./whoIsMeant.ts";
import type { Asked, Offers } from "./whoIsMeant.ts";

const [PI, AGENT] = [EngineId.make("pi"), EngineId.make("claude-agent")];
const LEVELS: ReadonlyArray<Effort> = ["low", "medium", "high"];
const model = (id: string, name: string, engine: EngineId, more: Partial<Model> = {}): Model => ({
  id: ModelId.make(id),
  engine,
  name,
  vendor: "",
  provider: id.slice(0, id.indexOf("/")),
  efforts: LEVELS,
  defaultEffort: "medium",
  superseded: false,
  facts: { ...NOTHING_KNOWN, efforts: LEVELS },
  ...more,
});
const opus = { made: "anthropic/claude-opus-5-6" };
const offers: Offers = {
  settings: resolve([]),
  models: [
    model("anthropic/claude-opus-5-6", "Claude Opus 5.6", AGENT, opus),
    model("anthropic/claude-opus-5-6", "Claude Opus 5.6", PI, { ...opus, efforts: ["low"] }),
    model("router/anthropic/claude-opus-5.6", "Claude Opus 5.6", PI, opus),
    model("anthropic/claude-opus-5-5", "Claude Opus 5.5", AGENT, { superseded: true }),
    model("openai/gpt-6-sol", "GPT-6 Sol", PI),
    model("openai/gpt-6-luna", "GPT-6 Luna", PI),
  ],
  engines: [
    { id: PI, name: "Pi" },
    { id: AGENT, name: "Claude Agent" },
  ],
  profiles: [
    {
      _tag: "Agent",
      id: ProfileId.make("p"),
      name: "Careful work",
      engine: PI,
      model: ModelId.make("openai/gpt-6-sol"),
      effort: "high",
      compactAt: null,
      maxSteps: null,
      options: {},
    },
  ],
  levels: BUILT_IN.slice(0, 2),
};
const usual = Effect.succeed({ model: ModelId.make("anthropic/claude-opus-5-6"), engine: AGENT });
const pick = (asked: Asked) => pickWork(asked, offers, { usual });

const NEWEST = ModelId.make("anthropic/claude-opus-5-6");
it.effect.each<readonly [Asked, unknown]>([
  [{}, {}],
  [{ model: "opus" }, { model: NEWEST }],
  [{ model: "Opus-5.5" }, { model: "anthropic/claude-opus-5-5" }],
  [{ model: "claude-opus-5-6" }, { model: NEWEST }],
  [{ model: "router/anthropic/claude-opus-5.6" }, { model: "router/anthropic/claude-opus-5.6" }],
  [
    { model: "gpt sol", effort: "high" },
    { model: "openai/gpt-6-sol", effort: "high" },
  ],
  [
    { model: "opus", agent: "pi" },
    { model: NEWEST, engine: PI },
  ],
  [
    { model: "router/anthropic/claude-opus-5.6", agent: "Pi" },
    { model: "router/anthropic/claude-opus-5.6", engine: PI },
  ],
  // Of what is usual there, all else stays.
  [{ effort: "low" }, { model: NEWEST, engine: AGENT, effort: "low" }],
  [{ agent: "Pi" }, { model: NEWEST, engine: PI }],
  [{ profile: "careful" }, { model: { profile: "p" } }],
  [{ level: "read" }, { level: "read" }],
])("takes %j for what it means", ([asked, work]) =>
  Effect.gen(function* () {
    expect((yield* pick(asked)).work).toEqual(work);
  }),
);

it.effect.each<readonly [Asked, ReadonlyArray<string>]>([
  [{ model: "gpt" }, ["openai/gpt-6-sol", "openai/gpt-6-luna"]],
  [{ model: "gemini" }, ["anthropic/claude-opus-5-6", "openai/gpt-6-sol"]],
  [{ model: "gpt sol", agent: "claude" }, ["GPT-6 Sol", "Pi"]],
  [{ model: "opus", agent: "Pi", effort: "high" }, ["Pi", "low"]],
  [{ model: "opus", effort: "max" }, ["Claude Agent", "low, medium, high"]],
  [{ profile: "Quick" }, ["Careful work"]],
  [{ profile: "careful", effort: "low" }, ["a profile", "effort"]],
  // Further than whoever asks goes.
  [{ level: "Full" }, ["Read only, Ask first"]],
])("refuses %j, and says what would do", ([asked, words]) =>
  Effect.gen(function* () {
    const { message } = yield* Effect.flip(pick(asked));
    for (const word of words) {
      expect(message.toLowerCase()).toContain(word.toLowerCase());
    }
  }),
);
