import type { Server } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import * as JsonText from "@loft/utils/JsonText";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Headers from "effect/http/Headers";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

// Speaks as Anthropic's API does, with a stand-in for a model: `! tool {json}` calls a tool, and several such lines
// call several at once, but one behind `then ` waits for those above it; `$ command` runs it; `?` is answered with all messages that it was given, `end?` with the end of what the last tool answered,
// `images?` with how many it sees, `effort?` with how hard it is to think, `refuse?` with an error; anything else with
// itself, word by word. `% words` before calls is a block of thinking. Where it has `status`, it gives its answers with that, but not `= words`, which are said alone. If that is refused, it says that it waits.

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  is_error: Schema.optionalKey(Schema.Boolean),
  content: Schema.optionalKey(Schema.Json),
});
const Asked = Schema.Struct({
  model: Schema.String,
  output_config: Schema.optionalKey(Schema.Struct({ effort: Schema.optionalKey(Schema.String) })),
  tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
  messages: Schema.Array(
    Schema.Struct({ role: Schema.String, content: Schema.Union([Schema.String, Schema.Array(Block)]) }),
  ),
});
type Message = (typeof Asked.Type)["messages"][number];
const decodeBody = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));
const decodeAsked = Schema.decodeUnknownEffect(Asked);
const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

const CALL = /^! (?<name>[\w-]+) (?<input>\{.*\})$/;
const THOUGHT = /^% (?<words>.+)$/;
const COMMAND = /^\$ (?<command>.+)$/s;
const STEERED = /^The user sent a new message while you were working:\n(?<text>.*)\n\nThis is how /s;
const ALONE = "= ";
const GO_ON = "Continue from where you left off.";
/** Told after an image: where the program has put it. */
const PLACE = /^\[Image: source: /;
const SUM_UP = "Respond with TEXT ONLY";
export const SUMMARY = "They spoke of fruit, and this is the summary of it.";

const blocksOf = ({ content }: Message) => (typeof content === "string" ? [{ type: "text", text: content }] : content);
const textsOf = (message: Message) => blocksOf(message).flatMap(({ text }) => (text === undefined ? [] : [text]));
const decodeAnswered = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
);
const answeredIn = (content: Schema.Json | undefined): string =>
  typeof content === "string"
    ? content
    : Option.getOrElse(decodeAnswered(content), () => [])
        .flatMap(({ text }) => (text === undefined ? [] : [text]))
        .join("\n");
/** What was said to the model, however the program words it. */
const saidIn = (message: Message): ReadonlyArray<string> =>
  message.role === "system"
    ? textsOf(message).flatMap((text) => STEERED.exec(text)?.groups?.["text"] ?? [])
    : message.role === "user"
      ? textsOf(message).filter((text) => text !== GO_ON && !PLACE.test(text))
      : [];

interface Answer {
  readonly thoughts?: ReadonlyArray<string>;
  readonly text: string;
  readonly calls: ReadonlyArray<{ readonly name: string; readonly input: Schema.Json }>;
}
const isImage = Schema.is(Schema.Struct({ type: Schema.Literal("image") }));
/** Also those that calls have answered with. */
const imagesIn = (message: Message): number =>
  blocksOf(message).reduce((sum, block) => sum + [block, block.content].flat().filter(isImage).length, 0);
const REFUSED: Refusal = { status: 400, type: "invalid_request_error", message: "Not today" };

const answerTo = ({ messages, output_config: { effort = "as usual" } = {} }: typeof Asked.Type): Answer | Refusal => {
  const said = messages.flatMap(saidIn);
  const isNew = (message: Message | undefined) => message !== undefined && saidIn(message).length > 0;
  const last = messages.findLast((message) => blocksOf(message).length > 0);
  const results = last === undefined ? [] : blocksOf(last).filter(({ type }) => type === "tool_result");
  const steps = (said.at(-1) ?? "").split("\nthen ");
  const since = messages.slice(messages.findLastIndex(isNew) + 1);
  // The next step comes after the results of those before.
  const next = steps[since.filter((message) => blocksOf(message).some(({ type }) => type === "tool_result")).length];
  const isFailed = results.some((result) => result.is_error === true);
  if (results.length > 0 && !isNew(last) && (next === undefined || isFailed)) {
    return { text: isFailed ? "The call failed." : "Done.", calls: [] };
  }
  const asked = next ?? "";
  if (asked.includes(SUM_UP)) {
    return { text: `<analysis>Fruit.</analysis>\n<summary>\n${SUMMARY}\n</summary>`, calls: [] };
  }
  if (asked.startsWith(ALONE)) {
    return { text: asked.slice(ALONE.length), calls: [] };
  }
  if (asked === "?") {
    return { text: `I know: ${said.join(" | ")}`, calls: [] };
  }
  if (asked === "end?") {
    const result = messages.flatMap(blocksOf).findLast(({ type }) => type === "tool_result");
    return { text: `It ended with: ${answeredIn(result?.content).slice(-40)}`, calls: [] };
  }
  if (asked === "images?") {
    return { text: `I see: ${messages.reduce((sum, message) => sum + imagesIn(message), 0)}`, calls: [] };
  }
  if (asked === "effort?") {
    return { text: `I think: ${effort}`, calls: [] };
  }
  if (asked === "refuse?") {
    return REFUSED;
  }
  const command = COMMAND.exec(asked)?.groups?.["command"];
  if (command !== undefined) {
    return { text: "Running it.", calls: [{ name: "bash", input: { command } }] };
  }
  const calls = asked.split("\n").flatMap((line) => {
    const groups = CALL.exec(line)?.groups;
    const input = decodeInput(groups?.["input"]);
    return groups === undefined || Option.isNone(input) ? [] : [{ name: groups["name"] ?? "", input: input.value }];
  });
  const thoughts = asked.split("\n").flatMap((line) => THOUGHT.exec(line)?.groups?.["words"] ?? []);
  return calls.length > 0 ? { thoughts, text: "", calls } : { text: `You said: ${asked}`, calls: [] };
};

const isStatus = (name: string) => name === STATUS_TOOL || name.endsWith(`__loft__${STATUS_TOOL}`);

/** As an agent that another one gave work: with the tool for that, unless something is wrong or the words are to be alone. */
const finished = (answer: Answer | Refusal, { messages, tools = [] }: typeof Asked.Type): Answer | Refusal => {
  const isFailed = messages
    .slice(-1)
    .flatMap(blocksOf)
    .some((block) => block.is_error === true);
  const calledLast = messages.findLast(({ role }) => role === "assistant");
  if (isFailed && calledLast !== undefined && blocksOf(calledLast).some(({ name = "" }) => isStatus(name))) {
    return { text: "", calls: [{ name: STATUS_TOOL, input: { state: "waiting" } }] };
  }
  const isAlone = messages.flatMap(saidIn).at(-1)?.startsWith(ALONE) === true;
  const has = tools.some(({ name }) => isStatus(name));
  return !has ||
    "status" in answer ||
    answer.calls.length > 0 ||
    isFailed ||
    isAlone ||
    answer.text.includes("<summary>")
    ? answer
    : { text: "", calls: [{ name: STATUS_TOOL, input: { state: "done", answer: answer.text } }] };
};

export interface Refusal {
  readonly status: number;
  readonly type: string;
  readonly message: string;
  /** In seconds. */
  readonly retryAfter?: number;
}

export interface AskedRequest {
  readonly path: string;
  readonly headers: Headers.Headers;
  readonly body: Readonly<Record<string, Schema.Json>>;
}

export interface StandInOptions {
  readonly port?: number;
  /** How long a word takes, in milliseconds. */
  readonly wordTime?: number;
  readonly model?: string;
  /** Whether it puts some of each request into a cache, and says for how long, as it was asked. */
  readonly caches?: boolean;
}

/** Serves on this machine until the scope ends, and tells where. */
const listen = Effect.fnUntraced(function* <E>(
  server: Server,
  port: number,
  answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, HttpServerRequest.HttpServerRequest | Scope.Scope>,
) {
  const { address, serve } = yield* NodeHttpServer.make(() => server, {
    port,
    host: "127.0.0.1",
    disablePreemptiveShutdown: true,
  });
  yield* serve(answer);
  // The program keeps connections open, and nobody waits for them.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      server.close();
      server.closeAllConnections();
    }),
  );
  return HttpServer.formatAddress(address);
}, Effect.orDie);

type Event = { readonly type: string } & Readonly<Record<string, Schema.Json>>;
const encoder = new TextEncoder();
const eventStream = Stream.map((event: Event) =>
  encoder.encode(`event: ${event.type}\ndata: ${JsonText.of(event)}\n\n`),
);

/** About as many as the real one counts: four bytes are one, so scripts other than Latin take more. */
const tokensIn = (text: string): number => Math.ceil(encoder.encode(text).length / 4);

/** In tokens. */
const CACHED = 10;

export const makeStandIn = Effect.fnUntraced(function* ({
  port = 0,
  wordTime = 2,
  model = "claude-opus-5-6",
  caches = false,
}: StandInOptions = {}) {
  const requests: Array<AskedRequest> = [];
  /** Requests that it refuses from now on, one for each. */
  const refusals: Array<Refusal> = [];
  /** After so many requests for an answer it refuses all others like this. */
  const closing: { at?: { readonly after: number; readonly refusal: Refusal } } = {};
  let answered = 0;
  /** How large the next requests are said to be, in tokens. */
  const sizes: Array<number> = [];
  /** How many of the next requests it takes and never answers. */
  let hushed = 0;
  /** What the next answers wait for in their middle, one for each. */
  const halts: Array<Deferred.Deferred<void>> = [];
  /** What ends the next answers in the middle of their call: they are as long as they may be, or the connection breaks. */
  const cutOffs: Array<"longest" | "broken"> = [];
  let count = 0;

  const refuse = ({ status, type, message, retryAfter }: Refusal) =>
    HttpServerResponse.jsonUnsafe(
      { type: "error", error: { type, message }, request_id: "req_1" },
      { status, headers: retryAfter === undefined ? {} : { "retry-after": `${retryAfter}` } },
    );
  const say = (asked: typeof Asked.Type, isForHour: boolean) => {
    const answer = finished(answerTo(asked), asked);
    if ("status" in answer) {
      return refuse(answer);
    }
    const { thoughts = [], text, calls } = answer;
    const words = text === "" ? [] : text.split(/(?<= )/);
    const cached = caches ? CACHED : 0;
    const usage = {
      input_tokens: (sizes.shift() ?? 100) - cached,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: cached,
      cache_creation: {
        ephemeral_5m_input_tokens: isForHour ? 0 : cached,
        ephemeral_1h_input_tokens: isForHour ? cached : 0,
      },
    };
    count += 1;
    const message = { id: `msg_${count}`, type: "message", role: "assistant", model: asked.model, content: [] };
    const start: Event = {
      type: "message_start",
      message: { ...message, stop_reason: null, stop_sequence: null, usage },
    };
    const halt = halts.shift();
    const middle = Math.floor(words.length / 2);
    // Each word after the one before.
    const spoken = Stream.fromIterable(words.entries()).pipe(
      Stream.flatMap(([at, word]) => {
        const event: Event = { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: word } };
        const next = halt !== undefined && at === middle ? Deferred.await(halt) : Effect.sleep(wordTime);
        return Stream.concat(Stream.make(event), Stream.drain(Stream.fromEffect(next)));
      }),
    );
    // It calls them as it was told of them, which is with a prefix by the Claude Agent, and another one by OpenCode.
    const givenAs = (name: string) =>
      asked.tools?.find((one) => one.name.endsWith(`__loft__${name}`) || one.name === `loft_${name}`)?.name ?? name;
    const called = calls.map(({ name, input }, at): ReadonlyArray<Event> => {
      const index = at + thoughts.length + (words.length > 0 ? 1 : 0);
      const id = `toolu_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
      return [
        { type: "content_block_start", index, content_block: { type: "tool_use", id, name: givenAs(name), input: {} } },
        ...(JsonText.of(input).match(/[^]{1,64}/g) ?? []).map((piece): Event => ({
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: piece },
        })),
        { type: "content_block_stop", index },
      ];
    });
    const cutOff = calls.length > 0 ? cutOffs.shift() : undefined;
    const reason = cutOff === "longest" ? "max_tokens" : calls.length > 0 ? "tool_use" : "end_turn";
    const stop = { stop_reason: reason, stop_sequence: null };
    const end: ReadonlyArray<Event> = [
      { type: "message_delta", delta: stop, usage: { output_tokens: words.length + calls.length } },
      { type: "message_stop" },
    ];
    const thinking = thoughts.flatMap((thought, index): ReadonlyArray<Event> => [
      { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: thought } },
      { type: "content_block_delta", index, delta: { type: "signature_delta", signature: `c2lnbmVk${index}AAA` } },
      { type: "content_block_stop", index },
    ]);
    const opened: Event = { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } };
    const closed: Event = { type: "content_block_stop", index: 0 };
    const sent = called.flat();
    // Between two calls, or in the middle of the only one.
    const before =
      called.length === 1 ? Math.floor(sent.length / 2) : called.slice(0, Math.floor(called.length / 2)).flat().length;
    const half = words.length === 0 ? before : 0;
    const calling = Stream.fromIterable(sent.slice(0, half)).pipe(
      Stream.concat(
        halt === undefined || half === 0 ? Stream.empty : Stream.drain(Stream.fromEffect(Deferred.await(halt))),
      ),
      Stream.concat(
        cutOff === "broken"
          ? Stream.die(new Error("The connection breaks"))
          : Stream.fromIterable(sent.slice(cutOff === "longest" ? -1 : half)),
      ),
    );
    const events =
      words.length === 0
        ? Stream.fromIterable([start, ...thinking])
        : Stream.make(start, opened).pipe(Stream.concat(spoken), Stream.concat(Stream.make(closed)));
    return HttpServerResponse.stream(
      events.pipe(Stream.concat(calling), Stream.concat(Stream.fromIterable(end)), eventStream),
      {
        contentType: "text/event-stream",
      },
    );
  };

  const url = yield* listen(
    createServer(),
    port,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const raw = yield* request.text;
      const path = `${request.method} ${request.url}`;
      const body = raw === "" ? {} : yield* decodeBody(raw);
      requests.push({ path, headers: request.headers, body });
      if (path.startsWith("GET /v1/models")) {
        return HttpServerResponse.jsonUnsafe({ data: [{ id: model }, { id: "claude-sonnet-5-6" }] });
      }
      if (path.startsWith("POST /v1/messages/count_tokens")) {
        return HttpServerResponse.jsonUnsafe({ input_tokens: tokensIn(raw) });
      }
      answered += 1;
      const { at } = closing;
      const refusal = refusals.shift() ?? (at !== undefined && answered > at.after ? at.refusal : undefined);
      if (refusal !== undefined) {
        return refuse(refusal);
      }
      if (hushed > 0) {
        hushed -= 1;
        // Until its connection ends: what answers a request is not interrupted by itself.
        return yield* Effect.interruptible(Effect.never);
      }
      return say(yield* decodeAsked(body), JsonText.of(body).includes('"ttl":"1h"'));
    }),
  );
  /** It says nothing to the next request, as a model that thinks for long. */
  const hush = () => {
    hushed += 1;
  };
  /** It says only half of the next answer, of its words or else of its calls, and the rest once what this answers with is done. */
  const halt = Effect.sync(() => {
    const goesOn = Deferred.makeUnsafe<void>();
    halts.push(goesOn);
    return Effect.asVoid(Deferred.succeed(goesOn, undefined));
  });
  return { url, requests, refusals, closing, sizes, cutOffs, hush, halt };
});
export type StandIn = Effect.Success<ReturnType<typeof makeStandIn>>;

/** Refuses every connection, and keeps where it was to go. */
export const makeWall = Effect.gen(function* () {
  const wanted: Array<string> = [];
  const server = createServer();
  // Effect's server knows no tunnels.
  server.on("connect", (request, socket) => {
    wanted.push(request.url ?? "");
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  const url = yield* listen(
    server,
    0,
    Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      wanted.push(request.url);
      return HttpServerResponse.empty({ status: 403 });
    }),
  );
  return { wanted, url };
});
