import { STATUS_TOOL } from "@loft/domain/OwnTool";
import type { AgentProtocol, Protocol } from "@loft/domain/Provider";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as JsonText from "@loft/utils/JsonText";
import { serveHere } from "@loft/utils/testing/serveHere";

/** What a model was asked, by whom it was asked in which protocol. */
export interface AskedFor {
  readonly protocol: Protocol;
  readonly model: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: typeof Body.Type;
  /** All that it was given, as text. */
  readonly text: string;
}

export interface ModelApis {
  readonly url: string;
  readonly asked: Array<AskedFor>;
  /** What the next ones are answered with, instead. */
  readonly failing: Array<{
    readonly status: number;
    readonly body: string;
    readonly headers?: Readonly<Record<string, string>>;
  }>;
  /** After so many requests it answers all others like this. */
  closing?: ModelApis["failing"][number] & { readonly after: number };
  /** Whether it calls no tool but the one with which it answers, whatever it was asked. */
  callsNothing?: boolean;
  /** What it says in the headers of each answer. */
  answerHeaders?: Readonly<Record<string, string>>;
  /** Whether it keeps what it is asked to by Anthropic's protocol, and says how much of a request it has read before. */
  caches?: boolean;
  /** What happens while it is asked for its list, once each. */
  readonly meanwhile: Array<Effect.Effect<unknown>>;
  /** Those that it lists; `undefined` for a service that has no list. */
  models: ReadonlyArray<string> | undefined;
  /** What an image is answered with, in place of `IMAGE`. */
  imageAnswer?: Schema.JsonObject;
  /** It answers for an image only once this is done. */
  drawing?: Effect.Effect<unknown>;
  /** What is answered for a recording by a service for transcripts, in place of `SAID`. */
  transcript?: Schema.JsonObject;
  /** The words that are heard in a recording, in place of `SAID`. */
  hears?: string;
  /** It answers for a recording only once this is done. */
  hearing?: Effect.Effect<unknown>;
}

/** 3 by 2 pixels, whatever was asked for. */
export const IMAGE =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR42mP4UCEHQQxwFgBgaAklaERv9gAAAABJRU5ErkJggg==";
/** Who says that it made it, whichever model was asked. */
export const DRAWER = "gpt-image-stand-in";

/** What it hears in every recording. */
export const SAID = "Rebase the branch onto master";

export const KEY = "sk-stand-in-0123456789";

const Body = Schema.Record(Schema.String, Schema.Json);
const decodeBody = Schema.decodeUnknownEffect(Body);

type Event = Readonly<Record<string, unknown>>;
const events = (all: ReadonlyArray<Event>, isNamed: boolean) =>
  HttpServerResponse.text(
    all
      .map((event) => `${isNamed ? `event: ${String(event["type"])}\n` : ""}data: ${JsonText.of(event)}\n\n`)
      .join("")
      .concat(isNamed ? "" : "data: [DONE]\n\n"),
    { contentType: "text/event-stream" },
  );

const ANSWER = "Yes.";
/** What only a request for a title has in it. */
export const ASKS_FOR_TITLE = "a title, by which the person finds it";
/** As small models put it. */
export const TITLE = "Tides at the pier";
const TITLED = `Here is a title:\n\n**Title: "${TITLE}"**`;
const SUMMARY = "They spoke at length, and this is the summary.";

/** A token is four letters here, and what was read before is not cheaper. */
const inTokens = (text: string) => Math.ceil(text.length / 4);

const MARK = /,"cache_control":\{[^}]*\}/g;
const listOf = (value: Schema.Json | undefined): ReadonlyArray<Schema.Json> =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
/**
 * What it reads, in the order in which it does, up to each mark that the request has. Another model, or another way to
 * think, finds nothing of what this one has read.
 */
const toKeep = (body: typeof Body.Type): ReadonlyArray<string> => {
  const parts = ["tools", "system", "messages"].flatMap((name) => listOf(body[name]).map((part) => JsonText.of(part)));
  const how = JsonText.of(["model", "thinking", "output_config", "tool_choice"].map((name) => body[name] ?? null));
  return parts.flatMap((part, index) =>
    part.search(MARK) === -1 ? [] : [[how, ...parts.slice(0, index + 1)].join("\n").replaceAll(MARK, "")],
  );
};
/** How a provider that keeps what it has read counts a request. */
const makeCache = () => {
  const kept = new Set<string>();
  return (body: typeof Body.Type, input: number) => {
    const marked = toKeep(body);
    const whole = marked.at(-1) ?? "";
    const before = [...kept].filter((one) => whole.startsWith(one)).map(inTokens);
    const read = Math.min(input, Math.max(0, ...before));
    const written = Math.max(0, Math.min(input, inTokens(whole)) - read);
    marked.forEach((one) => kept.add(one));
    return { read, written };
  };
};

/** Whether it was given the tool with which an agent ends its turn, wherever a protocol has the names of tools. */
const hasStatus = (tools: unknown): boolean =>
  Array.isArray(tools)
    ? tools.some(hasStatus)
    : Predicate.isObject(tools) &&
      (tools["name"] === STATUS_TOOL || hasStatus(tools["functionDeclarations"]) || hasStatus([tools["function"]]));

/**
 * What was asked last, in any of the protocols. `LOOP` has the model call a tool again and again, until somebody says `ENOUGH`, and a request for a
 * summary gets one, and one for a title that; all else is answered with a word, by `status` if it has that.
 */
const answerTo = (text: string, tools: unknown, callsNothing = false) => {
  // Only an agent is told how to work, or a model that is to sum up for another one.
  const said = text.includes(ASKS_FOR_TITLE)
    ? TITLED
    : text.includes("<instructions>") && !text.includes("You sum up a conversation")
      ? ANSWER
      : SUMMARY;
  const isLooping = !callsNothing && text.lastIndexOf("LOOP") > text.lastIndexOf("ENOUGH");
  return {
    text: said,
    call: isLooping
      ? { name: "bash", input: { at: "workspace", command: "true" } }
      : said === ANSWER && hasStatus(tools) && !text.includes("not even `status`")
        ? { name: STATUS_TOOL, input: { state: "done", answer: said } }
        : undefined,
    input: inTokens(text),
    output: 2,
  };
};
type Answer = ReturnType<typeof answerTo>;

const anthropic = (
  answer: Answer,
  turn: number,
  { read, written }: { readonly read: number; readonly written: number } = { read: 0, written: 0 },
) => {
  const { call } = answer;
  const block = call
    ? { type: "tool_use", id: `toolu_${turn}`, name: call.name, input: {} }
    : { type: "text", text: "" };
  const delta = call
    ? { type: "input_json_delta", partial_json: JsonText.of(call.input) }
    : { type: "text_delta", text: answer.text };
  return events(
    [
      {
        type: "message_start",
        message: {
          id: `msg_${turn}`,
          type: "message",
          role: "assistant",
          content: [],
          usage: {
            input_tokens: answer.input - read - written,
            output_tokens: 1,
            cache_read_input_tokens: read,
            cache_creation_input_tokens: written,
          },
        },
      },
      { type: "content_block_start", index: 0, content_block: block },
      { type: "content_block_delta", index: 0, delta },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: call ? "tool_use" : "end_turn" },
        usage: { output_tokens: answer.output },
      },
      { type: "message_stop" },
    ],
    true,
  );
};

const responses = (answer: Answer, turn: number, tier: Schema.Json | undefined) => {
  const { call } = answer;
  const id = `${call ? "fc" : "msg"}_${turn}`;
  const part = { type: "output_text", text: answer.text, annotations: [] };
  const written = JsonText.of(call?.input ?? {});
  const item = call
    ? { type: "function_call", id, call_id: `call_${turn}`, name: call.name, arguments: written, status: "completed" }
    : { type: "message", id, role: "assistant", status: "completed", content: [part] };
  const begun = { ...item, status: "in_progress", ...(call ? { arguments: "" } : { content: [] }) };
  const response = {
    id: `resp_${turn}`,
    object: "response",
    ...(tier === undefined ? {} : { service_tier: tier }),
    status: "completed",
    output: [item],
    usage: {
      input_tokens: answer.input,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: answer.output,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: answer.input + answer.output,
    },
  };
  const at = { item_id: id, output_index: 0, content_index: 0 };
  return events(
    [
      { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: begun },
      ...(call
        ? [
            { type: "response.function_call_arguments.delta", item_id: id, output_index: 0, delta: written },
            { type: "response.function_call_arguments.done", item_id: id, output_index: 0, arguments: written },
          ]
        : [
            { type: "response.content_part.added", ...at, part: { ...part, text: "" } },
            { type: "response.output_text.delta", ...at, delta: answer.text },
            { type: "response.output_text.done", ...at, text: answer.text },
          ]),
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response },
    ],
    true,
  );
};

const completions = (answer: Answer, turn: number, model: string) => {
  const { call } = answer;
  const said = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: `call_${turn}`,
            type: "function",
            function: { name: call.name, arguments: JsonText.of(call.input) },
          },
        ],
      }
    : { content: answer.text };
  const chunk = { id: `chatcmpl-${turn}`, object: "chat.completion.chunk", created: 1, model };
  return events(
    [
      { ...chunk, choices: [{ index: 0, delta: { role: "assistant", ...said }, finish_reason: null }] },
      { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] },
      {
        ...chunk,
        choices: [],
        usage: {
          prompt_tokens: answer.input,
          completion_tokens: answer.output,
          total_tokens: answer.input + answer.output,
        },
      },
    ],
    false,
  );
};

const google = (answer: Answer) => {
  const part = answer.call
    ? { functionCall: { name: answer.call.name, args: answer.call.input } }
    : { text: answer.text };
  const said = {
    candidates: [{ index: 0, content: { role: "model", parts: [part] }, finishReason: "STOP" }],
    usageMetadata: {
      promptTokenCount: answer.input,
      candidatesTokenCount: answer.output,
      totalTokenCount: answer.input + answer.output,
    },
  };
  return HttpServerResponse.text(`data: ${JsonText.of(said)}\n\n`, { contentType: "text/event-stream" });
};

/** All texts in a request, wherever a protocol has them. */
const textsIn = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) {
    return value.flatMap(textsIn);
  }
  return Predicate.isObject(value)
    ? Object.entries(value).flatMap(([name, one]) =>
        typeof one === "string"
          ? ["text", "content", "system", "input", "instructions"].includes(name)
            ? [one]
            : []
          : name === "tools"
            ? []
            : textsIn(one),
      )
    : [];
};

/** Services repeat it, or a part of it. */
const refused = (key: string | undefined) =>
  HttpServerResponse.jsonUnsafe({ error: { message: `Incorrect API key provided: ${key}` } }, { status: 401 });

const protocolAt = (path: string): AgentProtocol | undefined => {
  if (path.endsWith("/v1/messages")) {
    return "anthropic-messages";
  }
  if (path.endsWith("/v1/responses")) {
    return "openai-responses";
  }
  if (path.endsWith("/v1/chat/completions")) {
    return "openai-completions";
  }
  return /\/v1beta\/models\/[^/]+:\w+$/.test(path) ? "google" : undefined;
};

/** A form, whose fields that come several times are lists, and whose files are only their names and types. */
const wantedTranscript = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const type = request.headers["content-type"] ?? "";
  const bytes = yield* request.arrayBuffer;
  const form = yield* Effect.promise(() => new Response(bytes, { headers: { "content-type": type } }).formData());
  const plain = [...form].map(
    ([name, value]) =>
      [name, typeof value === "string" ? value : `${value.name} (${value.type}, ${value.size})`] as const,
  );
  const names = [...new Set(plain.map(([name]) => name))];
  return yield* decodeBody(
    Object.fromEntries(
      names.map((name) => {
        const values = plain.flatMap(([one, value]) => (one === name ? [value] : []));
        return [name, name.endsWith("[]") ? values : values[0]];
      }),
    ),
  );
});
const readModel = Schema.decodeUnknownEffect(Schema.Struct({ model: Schema.String }));

/** Whether a request has a recording in it, wherever a protocol has it. */
const hasRecording = (value: unknown): boolean =>
  Predicate.isObject(value) &&
  (value["type"] === "input_audio" ||
    Object.values(value).some((one) => hasRecording(one) || (Array.isArray(one) && one.some(hasRecording))));

/** What a model answers that is asked for all at once what it hears. */
const heardIn = (protocol: AgentProtocol, text: string): Event => {
  switch (protocol) {
    case "openai-responses":
      return {
        status: "completed",
        output: [
          { type: "reasoning", summary: [] },
          { type: "message", content: [{ type: "output_text", text }] },
        ],
        usage: { input_tokens: 187, output_tokens: 90 },
      };
    case "openai-completions":
      return {
        choices: [{ message: { content: text }, finish_reason: "stop" }],
        usage: { prompt_tokens: 187, completion_tokens: 90 },
      };
    // Neither is asked for this.
    case "anthropic-messages":
    case "google":
      return {};
  }
};

/** With pictures to go by it is a form, and `image` has the names of their files. */
const decodeWish = Schema.decodeUnknownEffect(Schema.Struct({ model: Schema.String, prompt: Schema.String }));
const wantedImage = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const type = request.headers["content-type"] ?? "";
  if (!type.startsWith("multipart/")) {
    return yield* Effect.flatMap(request.json, decodeBody);
  }
  const bytes = yield* request.arrayBuffer;
  const form = yield* Effect.promise(() => new Response(bytes, { headers: { "content-type": type } }).formData());
  const said = [...form].flatMap(([name, value]) => (typeof value === "string" ? [[name, value] as const] : []));
  const files = form.getAll("image[]").flatMap((value) => (typeof value === "string" ? [] : [value.name]));
  return yield* decodeBody({ ...Object.fromEntries(said), image: files });
});

/** Stands in for a gateway that speaks all protocols, as far as they are asked here. It keeps what it is asked. */
export const makeModelApis = (url = "") => {
  let turn = 0;
  const counted = makeCache();
  const apis: ModelApis = {
    url,
    asked: [],
    failing: [],
    meanwhile: [],
    models: ["claude-opus-5-6", "gpt-6-sol", "gemini-2.5-pro", "something-new"],
  };
  const app = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = new URL(request.url, "http://here").pathname;
    const { headers } = request;
    const key = headers["x-api-key"] ?? headers["x-goog-api-key"] ?? headers["authorization"]?.replace("Bearer ", "");
    if (key !== KEY) {
      return refused(key);
    }
    if (request.method === "GET") {
      yield* apis.meanwhile.shift() ?? Effect.void;
      const { models } = apis;
      if (models === undefined) {
        return HttpServerResponse.empty({ status: 404 });
      }
      return HttpServerResponse.jsonUnsafe(
        path.includes("/v1beta/")
          ? {
              models: models.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ["generateContent"] })),
            }
          : { data: [...models, "text-embedding-3-small"].map((id) => ({ id })) },
      );
    }
    if (/\/v1\/images\/(?:generations|edits)$/.test(path)) {
      const body = yield* wantedImage(request);
      const { model, prompt } = yield* decodeWish(body);
      apis.asked.push({ protocol: "openai-images", model, headers, body, text: prompt });
      yield* apis.drawing ?? Effect.void;
      const { status, body: told } = apis.failing.shift() ?? {
        status: 200,
        body: JsonText.of(
          apis.imageAnswer ?? {
            data: [{ b64_json: IMAGE }],
            model: DRAWER,
            quality: "low",
            usage: { input_tokens: 24, output_tokens: 343 },
          },
        ),
      };
      return HttpServerResponse.text(told, { status, contentType: "application/json" });
    }
    if (path.endsWith("/v1/audio/transcriptions")) {
      const body = yield* wantedTranscript(request);
      const { model } = yield* readModel(body);
      apis.asked.push({ protocol: "openai-transcriptions", model, headers, body, text: JsonText.of(body) });
      yield* apis.hearing ?? Effect.void;
      const { status, body: told } = apis.failing.shift() ?? {
        status: 200,
        body: JsonText.of(apis.transcript ?? { text: apis.hears ?? SAID }),
      };
      return HttpServerResponse.text(told, { status, contentType: "application/json" });
    }
    const protocol = protocolAt(path);
    const body = yield* Effect.flatMap(request.json, decodeBody);
    if (protocol === undefined) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const inPath = /\/models\/(?<model>[^/:]+):/.exec(path)?.groups?.["model"];
    const model = inPath ?? (typeof body["model"] === "string" ? body["model"] : "");
    const text = textsIn(body).join("\n");
    apis.asked.push({ protocol, model, headers, body, text });
    const { closing } = apis;
    const failure =
      apis.failing.shift() ?? (closing !== undefined && apis.asked.length > closing.after ? closing : undefined);
    if (failure !== undefined) {
      const { status, body: told, headers: also = {} } = failure;
      return HttpServerResponse.text(told, { status, headers: also, contentType: "application/json" });
    }
    if (hasRecording(body)) {
      yield* apis.hearing ?? Effect.void;
      return HttpServerResponse.jsonUnsafe(heardIn(protocol, apis.hears ?? SAID));
    }
    turn += 1;
    const answer = answerTo(text, body["tools"], apis.callsNothing);
    switch (protocol) {
      case "anthropic-messages":
        return anthropic(answer, turn, apis.caches === true ? counted(body, inTokens(text)) : undefined);
      case "openai-responses":
        return responses(answer, turn, body["service_tier"]);
      case "openai-completions":
        return completions(answer, turn, model);
      case "google":
        return google(answer);
    }
  }).pipe(Effect.map((response) => HttpServerResponse.setHeaders(response, apis.answerHeaders ?? {})));
  return { apis, app };
};

/** The same at an address of its own. */
export const serveModelApis = Effect.gen(function* () {
  const { apis, app } = makeModelApis();
  return Object.assign(apis, { url: yield* serveHere(app) });
});
