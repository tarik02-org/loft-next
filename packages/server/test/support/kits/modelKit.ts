import { modelIdOf } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type * as Profile from "@loft/domain/Profile";
import type * as Provider from "@loft/domain/Provider";
import { ProviderName } from "@loft/domain/Provider";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AgentRunner } from "../../../src/agent/AgentRunner.ts";
import { Profiles } from "../../../src/profiles/Profiles.ts";
import { Providers } from "../../../src/providers/Providers.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { settled } from "../loft/acting.ts";
import { KEY, serveModelApis } from "../fakes/modelApis.ts";

export const PI = EngineId.make("pi");

let names = 0;
/** The stand-in for all four protocols as a provider of its own, with what is said of its models. */
export const provide = Effect.fnUntraced(function* (models: Readonly<Record<string, Provider.OwnModel>> = {}) {
  const apis = yield* serveModelApis;
  apis.models = Object.keys(models);
  names += 1;
  const name = ProviderName.make(`stand-in-${names}`);
  const store = yield* Providers;
  yield* store.save(name, {
    baseUrl: apis.url,
    protocol: null,
    key: { _tag: "New", value: KEY },
    headers: [],
    offersAll: true,
  });
  yield* store.saveModels(
    name,
    Object.entries(models).map(([id, own]) => ({ id, own })),
  );
  return { apis, name, model: (id: string) => modelIdOf(name, id) };
});

export const profile = Effect.fnUntraced(function* (
  input: Pick<Profile.SaveProfile, "model"> & Partial<Profile.SaveProfile>,
) {
  const name = `profile ${(names += 1)}`;
  const profiles = yield* Profiles;
  const { id } = yield* profiles.create({
    name,
    engine: PI,
    effort: null,
    compactAt: null,
    maxSteps: null,
    options: {},
    ...input,
  });
  return yield* Effect.fromNullishOr((yield* profiles.list).find((one) => one.id === id));
});

/** A thread that has answered its first message. It has a title, so no model is asked for one. */
export const startWith = Effect.fnUntraced(function* (
  model: Profile.Chosen,
  text = "hello",
  place: Thread.StartThread["place"] = { parentId: null, environmentIds: [] },
) {
  const created = yield* (yield* Threads).start("user", {
    place,
    model,
    effort: null,
    title: "made here",
    message: { text, attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(created.id);
  const items = yield* settled(created.id, 0);
  return { ...created, items };
});

const Part = Schema.Struct({ text: Schema.optionalKey(Schema.String) });
const Asked = Schema.Struct({
  system: Schema.Array(Part),
  messages: Schema.Array(
    Schema.Struct({ role: Schema.String, content: Schema.Union([Schema.String, Schema.Array(Part)]) }),
  ),
});
const decodeAsked = Schema.decodeUnknownEffect(Asked);
const textsIn = ({ content }: (typeof Asked.Type)["messages"][number]) =>
  typeof content === "string" ? [{ text: content }] : content;

/** A model that answers with a word, and what it was asked with last. */
export const makeGateway = Effect.gen(function* () {
  const { apis, name, model } = yield* provide({ "claude-opus-5-6": {} });
  const last = Effect.suspend(() => decodeAsked(apis.asked.at(-1)?.body));
  return {
    /** Of its provider. */
    name,
    model: model("claude-opus-5-6"),
    lastPrompt: Effect.map(
      last,
      ({ system, messages }) =>
        // What changed is said again in the conversation.
        [...system, ...messages.filter(({ role }) => role === "system").flatMap(textsIn)]
          .map(({ text = "" }) => text)
          .findLast((text) => text.includes("<instructions>")) ?? "",
    ),
    /** What the last user's message says to the model, with all that Loft puts behind it. */
    lastMessage: Effect.map(last, ({ messages }) => {
      const said = messages.findLast(({ role }) => role === "user");
      return said === undefined
        ? ""
        : textsIn(said)
            .map(({ text = "" }) => text)
            .join("\n");
    }),
  };
});
