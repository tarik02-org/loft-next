import { isUnreachable } from "@loft/database/statements";
import { DATABASE_AWAY } from "@loft/domain/databaseAway";
import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Predicate from "effect/Predicate";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { FromServerEncoded } from "effect/rpc/RpcMessage";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import { makePluginEnd, sharedWithPlugins } from "./sharedConnection.ts";
import type { PluginEnd } from "./sharedConnection.ts";

const connected = Metric.gauge("loft.apps.connected", { description: "Apps that are connected now" });

/**
 * How many requests of one connection run at once; the others wait. An answer counts until it is sent, so a client that
 * does not read cannot fill the memory with answers. Streams do not count: each waits by itself until what it sent
 * last was read.
 */
const AT_ONCE = 64;

/** Of the connection a request came over. */
const Turns = Context.Reference<Semaphore.Semaphore | undefined>("@loft/server/rpc/serveRpcs/Turns", {
  defaultValue: () => undefined,
});

const inTurn = <A, E, R>(answer: Effect.Effect<A, E, R>) =>
  Effect.provideServiceEffect(answer, Turns, Semaphore.make(AT_ONCE));

/** What somebody is told that has not the right for a request. All else that breaks here is hidden from them. */
export const NOT_ALLOWED = "This access may not do that";
const isNotAllowed = (defect: unknown) => Predicate.hasProperty(defect, "message") && defect.message === NOT_ALLOWED;

/**
 * The request may be done or not. It is told apart, as the app sends it again then: `sendingAgain.ts`. The `DatabaseAway`
 * of stores is not that alone: it is a conflict too, and a statement that took too long.
 */
class Unreachable extends Schema.TaggedError<Unreachable>()("DatabaseUnreachable", { cause: Schema.Defect() }) {
  override readonly message = DATABASE_AWAY.message;
}
const isUnreached = (defect: unknown) => Predicate.hasProperty(defect, "name") && defect.name === "DatabaseUnreachable";
/** Around each handler, as the answer is written already where `onRequest` could look at it. */
class Reaching extends RpcMiddleware.Service<Reaching>()("@loft/server/rpc/Reaching") {}
const reaching = Reaching.of((answer) =>
  Effect.catchDefect(answer, (defect) =>
    Effect.die(isUnreachable(defect) ? new Unreachable({ cause: defect }) : defect),
  ),
);

const BROKEN = { name: "Error", message: "Something went wrong in the server. Its log says what." };

const told = (defect: unknown) => (isUnreached(defect) ? DATABASE_AWAY : isNotAllowed(defect) ? defect : BROKEN);

/**
 * Hides what broke here, which is in the log already. What is wrong with a request itself is told, as its sender has
 * to know: `isRefusal` says so. So is that they may not make it.
 */
const withoutInternals = (response: FromServerEncoded, isRefusal: boolean): FromServerEncoded => {
  if (response._tag === "Defect") {
    return { ...response, defect: BROKEN };
  }
  if (isRefusal || response._tag !== "Exit" || response.exit._tag === "Success") {
    return response;
  }
  const cause = response.exit.cause.map((reason) =>
    reason._tag === "Die" ? { ...reason, defect: told(reason.defect) } : reason,
  );
  return { ...response, exit: { ...response.exit, cause } };
};

/** One request, as a script writes it: only the tag is needed. */
const ScriptRequest = Schema.Struct({
  tag: Schema.String,
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
  payload: Schema.optionalKey(Schema.Unknown),
});
const decodeScript = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Union([ScriptRequest, Schema.Array(ScriptRequest)])),
);

const makeUnsafe: RpcSerialization.RpcSerialization["Service"]["makeUnsafe"] = () => ({
  encode: RpcSerialization.ndjson.makeUnsafe().encode,
  decode: (body) => {
    const said = decodeScript(typeof body === "string" ? body : new TextDecoder().decode(body));
    return [said].flat().map(({ tag, id, payload }, index) => ({
      _tag: "Request",
      id: id ?? String(index + 1),
      tag,
      payload: payload ?? null,
      headers: [],
    }));
  },
});

/** Takes a JSON body, with one request or several, and answers with a line of JSON for each piece of an answer. */
const scriptSerialization = RpcSerialization.RpcSerialization.of({ ...RpcSerialization.ndjson, makeUnsafe });

/** Says in logs and spans what was asked for, and about which thread. */
const named = (tag: string, payload: unknown) => {
  const threadId =
    Predicate.hasProperty(payload, "threadId") && typeof payload.threadId === "string" ? payload.threadId : undefined;
  return <A, E, R>(answer: Effect.Effect<A, E, R>) =>
    threadId === undefined
      ? Effect.annotateLogs(answer, { request: tag })
      : Effect.andThen(
          Effect.annotateCurrentSpan("loft.thread.id", threadId),
          Effect.annotateLogs(answer, { request: tag, threadId }),
        );
};

const nameOf = (clientId: number, requestId: string | number): string => `${clientId}/${requestId}`;

/** Answers a request, whoever is behind it: that is known by then. */
type Answering = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

/** Whose requests they are, if not Loft's own, and what counts those that go on. */
interface OfPlugin {
  readonly plugin: PluginId;
  readonly counted: <A, E, R>(answer: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/** Runs a server of the group on each protocol that it is given. */
const serverOf = <Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>, of?: OfPlugin) => {
  const plugin = of?.plugin;
  const isStream = (tag: string) => {
    // SAFETY: every request is made by `Rpc.make`, which sets the props; `Rpc.Any` only hides them.
    const rpc = group.requests.get(tag) as Rpc.AnyWithProps | undefined;
    return rpc !== undefined && RpcSchema.isStreamSchema(rpc.successSchema);
  };

  // SAFETY: it asks nothing of the handlers and adds no error, and is provided below.
  const served = group.middleware(Reaching) as unknown as typeof group;

  return Effect.fnUntraced(function* (protocol: RpcServer.Protocol["Service"]) {
    const refused = new Set<string>();
    yield* RpcServer.make(served, {
      // Otherwise one that breaks ends all others of its connection.
      disableFatalDefects: true,
      ...(plugin === undefined ? {} : { spanPrefix: plugin, spanAttributes: { "loft.plugin": plugin } }),
      onInvalidRequest: ({ clientId, request }) =>
        Effect.sync(() => {
          refused.add(nameOf(clientId, request.id));
        }),
      onRequest: (answer, { tag, payload }) =>
        Effect.flatMap(Turns, (turns) =>
          turns === undefined || isStream(tag)
            ? answer
            : turns.withPermit(of === undefined ? answer : of.counted(answer)),
        ).pipe(named(tag, payload)),
    }).pipe(
      Effect.provideService(Reaching, reaching),
      Effect.provideService(RpcServer.Protocol, {
        ...protocol,
        send: (clientId, response, transferables) =>
          Effect.suspend(() => {
            const isRefusal = response._tag === "Exit" && refused.delete(nameOf(clientId, response.requestId));
            return protocol.send(clientId, withoutInternals(response, isRefusal), transferables);
          }),
      }),
      Effect.forkScoped,
    );
  });
};

/** Over a POST for each, for scripts. */
const postTo = Effect.fnUntraced(function* <E, R>(
  answering: (protocol: RpcServer.Protocol["Service"]) => Effect.Effect<unknown, E, R>,
) {
  const post = yield* RpcServer.makeProtocolWithHttpEffect().pipe(
    Effect.provideService(RpcSerialization.RpcSerialization, scriptSerialization),
  );
  yield* answering(post.protocol);
  const answer: Answering = inTurn(post.httpEffect);
  return { post: answer };
});

/**
 * Answers the requests of a group: over a WebSocket for the app, which plugins have their part in by `endOf`, and over a
 * POST each for scripts.
 */
export const serveRpcs = Effect.fn("serveRpcs")(function* <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  endOf?: (plugin: PluginId) => Effect.Effect<PluginEnd | undefined>,
) {
  const answering = serverOf(group);
  const socket = yield* RpcServer.makeProtocolWithHttpEffectWebsocket.pipe(
    Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.json),
  );
  // Where they have no part, nobody waits for one: what is asked of a plugin is as unknown as any other name.
  yield* answering(endOf === undefined ? socket.protocol : yield* sharedWithPlugins(socket.protocol, endOf));
  const answer: Answering = Effect.acquireUseRelease(
    Metric.modify(connected, 1),
    () => socket.httpEffect,
    () => Metric.modify(connected, -1),
  );
  return { socket: inTurn(answer), ...(yield* postTo(answering)) };
});

export interface ServedPlugin {
  /** Its part of the WebSockets of the app. */
  readonly end: PluginEnd;
  readonly post: Answering;
}

/** The same for a plugin, which has no WebSocket of its own. */
export const servePluginRpcs = Effect.fn("servePluginRpcs")(function* <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  of: OfPlugin,
) {
  const answering = serverOf(group, of);
  const { protocol, end } = yield* makePluginEnd();
  yield* answering(protocol);
  /** One that has much to do takes no turns of others. */
  const turns = new Map<number, Semaphore.Semaphore>();
  const turnsOf = (clientId: number) => {
    const own = turns.get(clientId) ?? Semaphore.makeUnsafe(AT_ONCE);
    turns.set(clientId, own);
    return own;
  };
  const served: ServedPlugin = {
    end: {
      hear: (clientId, message, say) =>
        Effect.suspend(() => Effect.provideService(end.hear(clientId, message, say), Turns, turnsOf(clientId))),
      leave: (clientId) =>
        Effect.suspend(() => {
          turns.delete(clientId);
          return end.leave(clientId);
        }),
    },
    ...(yield* postTo(answering)),
  };
  return served;
});
