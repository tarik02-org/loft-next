/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import Undici from "@effect/platform-node/Undici";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import { sendingAgain } from "@loft/client/connection/sendingAgain";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { isDatabaseAway } from "@loft/domain/databaseAway";
import { fromPieces } from "@loft/domain/LivePiece";
import { SENT_AGAIN } from "@loft/domain/sentAgain";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { scriptClient } from "../support/loft/scriptClient.ts";

const PASSWORD = "correct horse battery";

/** An answer that is no answer yet: nobody answered, or a proxy or server in trouble did. */
export class NotAnswered extends Schema.TaggedError<NotAnswered>()("NotAnswered", { why: Schema.String }) {}

const LONGEST_REQUEST = "20 seconds";
const NO_ANSWER = new Set(["RpcClientError", "TimeoutError", "NotAnswered"]);
const AGAIN = Schedule.spaced("500 millis");

const decodeExit = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ exit: Schema.Struct({ value: Schema.Json }) })),
);

const json = (body: unknown) => ({ body: JSON.stringify(body), headers: { "content-type": "application/json" } });

/** Until somebody answers, as the app does for whatever can be sent twice. A refusal is an answer. */
const patiently = <A, E extends { readonly _tag: string }, R>(ask: Effect.Effect<A, E, R>) =>
  ask.pipe(
    Effect.timeout(LONGEST_REQUEST),
    Effect.catchDefect((defect) =>
      isDatabaseAway(defect) ? Effect.fail(new NotAnswered({ why: "No database" })) : Effect.die(defect),
    ),
    Effect.retry({ schedule: AGAIN, while: ({ _tag }) => NO_ANSWER.has(_tag) }),
  );

/** Whoever uses Loft through the balancer, and sends again what got no answer, with the same `newId`, as the app does. */
export const makePerson = Effect.fn("makePerson")(function* (origin: string) {
  let cookie = "";
  // A connection for each request: so the next one may come to the other server.
  yield* Effect.sync(() => Undici.setGlobalDispatcher(new Undici.Agent({ pipelining: 0 })));

  const loft = yield* scriptClient(origin, () => ({ cookie }));

  const once = Effect.fn("Person.once")(function* (
    method: string,
    path: string,
    { body, headers = {} }: { readonly body?: string | Uint8Array; readonly headers?: Record<string, string> } = {},
  ) {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        Undici.request(`${origin}${path}`, {
          method,
          headers: { cookie, ...headers },
          body: body ?? null,
          signal,
        }).then(({ statusCode, headers: said, body: given }) =>
          given.arrayBuffer().then((bytes) => ({
            status: statusCode,
            cookie: [said["set-cookie"] ?? ""].flat()[0] ?? "",
            header: (name: string) => [said[name] ?? ""].flat()[0] ?? "",
            bytes: new Uint8Array(bytes),
          })),
        ),
      catch: (error) => new NotAnswered({ why: String(error) }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: LONGEST_REQUEST,
        orElse: () => Effect.fail(new NotAnswered({ why: `Nothing in ${LONGEST_REQUEST}` })),
      }),
    );
    return response.status >= 500
      ? yield* new NotAnswered({ why: `${response.status} ${Buffer.from(response.bytes).toString()}` })
      : response;
  });

  const post = (path: string, body: unknown) => once("POST", path, json(body));

  const signUp = Effect.fn("Person.signUp")(function* (secret: string) {
    const { status, cookie: given } = yield* post("/api/auth/setup", { secret, password: PASSWORD });
    if (status >= 300) {
      return yield* new NotAnswered({ why: `The password was not set: ${status}` });
    }
    cookie = given.split(";")[0] ?? "";
    return undefined;
  });

  /** What a thread shows, up to where it stands now, and all of it. */
  const items = Effect.fn("Person.items")(function* (threadId: ThreadId) {
    const events = yield* loft["threads.events"]({ threadId, after: null }).pipe(
      fromPieces,
      Stream.takeUntil(({ _tag }) => _tag === "State"),
      Stream.runCollect,
      Effect.timeout(LONGEST_REQUEST),
    );
    return events.flatMap((event): ReadonlyArray<Thread.ItemHead> =>
      event._tag === "Turns" ? event.turns.flatMap((turn) => turn.items) : [],
    );
  });

  /** An open page of the app, with its one connection, which asks again as the app does. */
  const openHere = Effect.fn("Person.openPage")(function* () {
    const connected = yield* Latch.make();
    const connection = yield* RpcClient.makeProtocolSocket({
      retryTransientErrors: true,
      retryPolicy: Schedule.spaced("1 second"),
    }).pipe(
      Effect.provideService(RpcClient.ConnectionHooks, {
        onConnect: Effect.asVoid(connected.open),
        onDisconnect: Effect.asVoid(connected.close),
      }),
      Effect.provide(
        Layer.merge(
          Layer.provide(
            Socket.layerWebSocket(`${origin.replace("http", "ws")}/api/rpc`),
            Layer.succeed(Socket.WebSocketConstructor, (url) => new WebSocket(url, { headers: { cookie } })),
          ),
          RpcSerialization.layerJson,
        ),
      ),
    );
    const protocol = yield* sendingAgain(connection, connected.await, SENT_AGAIN);
    const own = yield* RpcClient.make(LoftRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));
    let refused = 0;

    /** Follows a thread until this comes. */
    const seen = Effect.fn("Page.seen")(function* (threadId: ThreadId, text: string) {
      const isThere = (event: Thread.ThreadEvent) =>
        event._tag === "Turns" &&
        event.turns.some((turn) =>
          turn.items.some(({ content }) => content._tag === "Assistant" && content.text.includes(text)),
        );
      yield* own["threads.events"]({ threadId, after: null }).pipe(
        fromPieces,
        Stream.filter(isThere),
        Stream.runHead,
        // A server that stops ends it without an error.
        Effect.flatMap(Effect.fromOption),
        Effect.catchDefect((defect) => Effect.fail(new NotAnswered({ why: String(defect) }))),
        Effect.retry(Schedule.spaced("1 second")),
      );
    });

    /** Where the app says that a message was not sent, the person sends it again a second later. */
    const send = (threadId: ThreadId, text: string) => {
      const newId = crypto.randomUUID();
      return own["threads.send"]({ newId, threadId, message: { text, attachmentIds: [] } }).pipe(
        Effect.catchDefect((defect) => Effect.fail(new NotAnswered({ why: String(defect) }))),
        Effect.tapErrorTag(["NotAnswered", "RpcClientError"], () =>
          Effect.sync(() => {
            refused += 1;
          }),
        ),
        Effect.retry({ schedule: Schedule.spaced("1 second"), while: ({ _tag }) => NO_ANSWER.has(_tag) }),
      );
    };
    return { seen, send, refused: () => refused };
  });

  /** As the app asks a plugin that Loft came with. */
  const automation = Effect.fn("Person.automation")(function* (tag: string, payload: unknown = null) {
    const { bytes } = yield* post("/api/plugins/automation/rpc", { tag, payload });
    return yield* decodeExit(Buffer.from(bytes).toString()).pipe(
      Effect.map(({ exit }) => exit.value),
      Effect.mapError(() => new NotAnswered({ why: `${tag} broke` })),
    );
  });

  return { origin, loft, once, post, patiently, signUp, items, openPage: openHere, automation, cookie: () => cookie };
});
export type Person = Effect.Success<ReturnType<typeof makePerson>>;
