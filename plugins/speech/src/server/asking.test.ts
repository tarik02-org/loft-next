import { KEY, SAID, serveModelApis } from "@loft/engine/testing/modelApis";
import type { WantedTranscript } from "@loft/plugin/server/Generators";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { expect, it } from "@effect/vitest";

import { makeHearing } from "./hearing.ts";
import { makeTranscribing } from "./transcribing.ts";

const NOTHING_KNOWN = {
  window: null,
  longestInput: null,
  longestAnswer: null,
  efforts: null,
  takes: null,
  makes: null,
  price: null,
};
const HINTS = {
  names: ["speech-to-text", "nimbus"],
  instructions: "No full stop at the end.",
  hint: "A server is down.",
  before: "Then look at the logs.",
};

/** A gateway, and what it writes down of a recording. */
const gateway = Effect.gen(function* () {
  const apis = yield* serveModelApis;
  const [transcribe, hear] = [yield* makeTranscribing(), yield* makeHearing()];
  const ask = (model: Partial<WantedTranscript["model"]>, more: Partial<WantedTranscript> = {}): WantedTranscript => ({
    provider: { name: "gateway", key: Redacted.make(KEY), headers: { "x-team": Redacted.make("pier") } },
    model: {
      ...NOTHING_KNOWN,
      id: "whisper-large-v3-turbo",
      name: "A model",
      protocol: "openai-transcriptions",
      baseUrl: `${apis.url}/v1`,
      ...model,
    },
    recording: { mimeType: "audio/webm", bytes: new Uint8Array([1, 2, 3]) },
    names: [],
    instructions: "",
    hint: "",
    before: "",
    ...more,
  });
  return {
    apis,
    transcribe: (id: string, more?: Partial<WantedTranscript>) => transcribe(ask({ id }, more)),
    hear: (model: Partial<WantedTranscript["model"]>, more?: Partial<WantedTranscript>) =>
      hear(ask({ id: "gpt-6.3-astra", ...model }, more)),
  };
}).pipe(Effect.provide(FetchHttpClient.layer));

it.live("sends a service the recording under a name that says what it is, and no more than there is", () =>
  Effect.gen(function* () {
    const { apis, transcribe } = yield* gateway;
    expect(yield* transcribe("whisper-large-v3-turbo")).toEqual({ text: SAID });
    expect(apis.asked[0]?.body).toEqual({ model: "whisper-large-v3-turbo", file: "speech.webm (audio/webm, 3)" });
    expect(apis.asked[0]?.headers).toMatchObject({ "x-team": "pier" });
  }),
);

it.live("gives what it can go by in the prompt, and names apart from it to a model that takes them so", () =>
  Effect.gen(function* () {
    const { apis, transcribe } = yield* gateway;
    yield* transcribe("whisper-large-v3", HINTS);
    yield* transcribe("openai/gpt-transcribe", HINTS);
    expect(apis.asked.map(({ body: { model: _model, file: _file, ...hints } }) => hints)).toEqual([
      { prompt: "No full stop at the end. speech-to-text, nimbus. A server is down. Then look at the logs." },
      {
        prompt: "No full stop at the end. A server is down. Then look at the logs.",
        "keywords[]": ["speech-to-text", "nimbus"],
      },
    ]);
  }),
);

it.live("keeps the text where what is said beside it is strange, and counts tokens where they are said", () =>
  Effect.gen(function* () {
    const { apis, transcribe } = yield* gateway;
    apis.transcript = { text: " Push it. ", usage: { type: "duration", seconds: 3 } };
    expect(yield* transcribe("whisper-large-v3")).toEqual({ text: "Push it." });
    apis.transcript = { text: "Push it.", usage: { type: "tokens", input_tokens: 14, output_tokens: 4 } };
    expect(yield* transcribe("whisper-large-v3")).toEqual({ text: "Push it.", used: { input: 14, output: 4 } });
  }),
);

const WAYS = [
  ["openai-responses", ["input", 0, "content", 0], { audio_url: "data:audio/webm;base64,AQID" }],
  ["openai-completions", ["messages", 1, "content", 0], { input_audio: { data: "AQID", format: "webm" } }],
] as const;
for (const [protocol, place, audio] of WAYS) {
  it.live(`has a model write down what it hears by ${protocol}, with names and what the person wants`, () =>
    Effect.gen(function* () {
      const { apis, hear } = yield* gateway;
      const heard = yield* hear({ protocol }, HINTS);
      expect(heard).toEqual({ text: SAID, used: { input: 187, output: 90 } });
      expect(apis.asked).toHaveLength(1);
      const [asked] = apis.asked;
      expect(asked).toMatchObject({ protocol, model: "gpt-6.3-astra" });
      expect(asked?.body).toHaveProperty([...place], expect.objectContaining(audio));
      expect(asked?.text).toContain("- nimbus");
      expect(asked?.text).toContain("No full stop at the end.");
      expect(asked?.text).toContain('\n"A server is down."');
      expect(asked?.text).toContain('\n"Then look at the logs."');
    }),
  );
}

it.live("has a model think as little as it can, and says nothing of that where nobody knows it", () =>
  Effect.gen(function* () {
    const { apis, hear } = yield* gateway;
    const protocol = "openai-responses";
    yield* hear({ protocol, efforts: ["low", "medium", "high"] });
    yield* hear({ protocol, efforts: ["off", "low"] });
    yield* hear({ protocol });
    expect(apis.asked.map(({ body }) => body["reasoning"])).toEqual([{ effort: "low" }, { effort: "none" }, undefined]);
  }),
);

it.live("asks once, whatever comes of it, and says what the provider had against it", () =>
  Effect.gen(function* () {
    const { apis, transcribe, hear } = yield* gateway;
    apis.failing.push({ status: 500, body: "<html>" }, { status: 400, body: '{"error":{"message":"No such model"}}' });
    expect((yield* Effect.flip(transcribe("whisper-large-v3"))).detail).toBe("gateway refused it with status 500");
    expect((yield* Effect.flip(hear({ protocol: "openai-responses" }))).detail).toBe(
      "gateway refused it with status 400: No such model",
    );
    apis.transcript = { words: 3 };
    expect((yield* Effect.flip(transcribe("whisper-large-v3"))).detail).toBe("What gateway answered has no text in it");
    expect(apis.asked).toHaveLength(3);
  }),
);

it.live("gives nobody half of what was said for all of it", () =>
  Effect.gen(function* () {
    const { apis, hear } = yield* gateway;
    const half = { status: "incomplete", output: [{ type: "message", content: [{ text: "Rebase the" }] }] };
    apis.failing.push({ status: 200, body: JSON.stringify(half) });
    expect((yield* Effect.flip(hear({ protocol: "openai-responses" }))).detail).toBe("A model stopped before the end");
  }),
);
