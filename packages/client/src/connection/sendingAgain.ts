import { isDatabaseAway } from "@loft/domain/databaseAway";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type { Protocol } from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded, RequestEncoded, ResponseExitEncoded } from "effect/rpc/RpcMessage";

/** For how long nobody is told that something was not sent. A server that starts again is back long before. */
const PATIENCE = Duration.seconds(30);
/** Between two tries to send over a connection that is just closing. */
const PAUSE = Duration.millis(100);
/** Between two tries where the server is there, and its database is not. */
const REST = Duration.seconds(1);

/** What was asked and has no answer yet. */
interface Asked {
  readonly clientId: number;
  readonly request: RequestEncoded;
  readonly kind: SentAgain;
  /**
   * It waits for a connection, is just handed to the next one, or was sent over the one that there is. One that rests is
   * sent in a moment, as the server does not reach its database, or behind one of which that is so.
   */
  where: "waiting" | "handed" | "sent" | "resting";
  /** How often it was sent. */
  times: number;
  /** When the server first said so of its database, or of that for one before this, in milliseconds since the epoch. */
  awaySince?: number;
}

interface Client {
  hear: (message: FromServerEncoded) => Effect.Effect<void>;
  /** What fails with its connection. */
  readonly once: Set<string | number>;
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** What the server makes for it has this identity, however often it is sent. */
const named = (request: RequestEncoded): RequestEncoded =>
  isObject(request.payload) && request.payload["newId"] === undefined
    ? { ...request, payload: { ...request.payload, newId: crypto.randomUUID() } }
    : request;

const isAway = ({ exit }: ResponseExitEncoded) =>
  exit._tag === "Failure" && exit.cause.some((reason) => reason._tag === "Die" && isDatabaseAway(reason.defect));
/** What only asks can be asked again by whoever needs it, and is not to hold up what changes something. */
const isChange = ({ kind }: Asked) => kind !== "read";

const isNotFound = ({ exit }: ResponseExitEncoded) =>
  exit._tag === "Failure" &&
  exit.cause.some((reason) => reason._tag === "Fail" && isObject(reason.error) && reason.error["_tag"] === "NotFound");

const keyOf = (clientId: number, id: string | number) => `${clientId}/${id}`;

/**
 * Keeps what is asked while there is no connection, and what was asked over one that is gone, and sends it over the next
 * one, in the order in which it was asked. `kinds` says of each request why nothing is done twice for that, as
 * `sentAgain.ts` does of those of Loft: one that is not in it fails with its connection.
 */
export const sendingAgain = Effect.fnUntraced(function* (
  protocol: Protocol["Service"],
  /** Waits for a connection, unless there is one. */
  connected: Effect.Effect<void>,
  kinds: Readonly<Record<string, SentAgain | undefined>>,
) {
  /** In the order in which it was asked. */
  const asked = new Map<string, Asked>();
  const clients = new Map<number, Client>();
  const clientOf = (id: number): Client => {
    const client = clients.get(id) ?? { hear: () => Effect.void, once: new Set() };
    clients.set(id, client);
    return client;
  };

  /** Looked for anew each time: the connection may be lost again meanwhile, with what was just sent. */
  const nextWaiting = () => [...asked.values()].find(({ where }) => where === "waiting");
  const sendWaiting = Effect.gen(function* () {
    while (nextWaiting() !== undefined) {
      yield* connected;
      const one = nextWaiting();
      if (one === undefined) {
        return;
      }
      one.where = "handed";
      one.times += 1;
      yield* protocol.send(one.clientId, one.request).pipe(
        Effect.tapError(() => Effect.sync(() => (one.where = "waiting"))),
        Effect.andThen(Effect.sync(() => arrived(one))),
      );
    }
  });
  const arrived = (one: Asked) => {
    if (one.where === "handed") {
      one.where = "sent";
    }
  };
  const giveUp = (error: RpcClientError) =>
    Effect.suspend(() => {
      asked.forEach(arrived);
      const left = [...asked].filter(([, { where }]) => where === "waiting" || where === "resting");
      left.forEach(([key]) => {
        asked.delete(key);
      });
      return Effect.forEach(
        Map.groupBy(left, ([, { clientId }]) => clientId),
        ([clientId, all]) =>
          clientOf(clientId).hear({
            _tag: "ClientProtocolError",
            error,
            requestIds: all.map(([, { request }]) => request.id),
          }),
        { discard: true },
      );
    });
  /** Why something waits. One is enough: whoever hears of it sends all that does. */
  const losses = yield* Queue.sliding<RpcClientError>(1);
  yield* Queue.take(losses).pipe(
    Effect.flatMap((error) =>
      sendWaiting.pipe(
        Effect.tapError(() => Effect.sleep(PAUSE)),
        Effect.eventually,
        Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => giveUp(error) }),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  const scope = yield* Effect.scope;
  const nextResting = () => [...asked.values()].find(({ where }) => where === "resting");
  /** One that was told of its database, and has no other answer yet: what changes something waits for that. */
  const isHoldingUp = (one: Asked) => one.awaySince !== undefined && one.where !== "resting";
  /** Sends the first of those that rest. The others follow one by one, as a later change is not to be undone by it. */
  const wakeNext = Effect.suspend(() => {
    const next = nextResting();
    if (next === undefined || [...asked.values()].some(isHoldingUp)) {
      return Effect.void;
    }
    next.where = "waiting";
    // If its connection is gone since, it is sent over the next one.
    return Effect.catchTag(sendWaiting, "RpcClientError", (error) => Queue.offer(losses, error));
  });
  const wakeNextSoon = Effect.suspend(() =>
    nextResting() === undefined ? Effect.void : Effect.asVoid(Effect.forkIn(wakeNext, scope)),
  );
  /** Has it sent again in a moment, unless it has waited for too long already. */
  const restAWhile = Effect.fnUntraced(function* (one: Asked) {
    const now = yield* Clock.currentTimeMillis;
    one.awaySince ??= now;
    if (now - one.awaySince >= Duration.toMillis(PATIENCE)) {
      return false;
    }
    one.where = "resting";
    yield* Effect.forkIn(Effect.delay(wakeNext, REST), scope);
    return true;
  });

  const hearing = (clientId: number, take: Client["hear"]) =>
    Effect.fnUntraced(function* (message: FromServerEncoded) {
      const { once } = clientOf(clientId);
      const own = [...asked].filter(([, one]) => one.clientId === clientId);
      if (message._tag === "ClientProtocolError") {
        // Without any, all that was asked is lost.
        const { requestIds } = message;
        const isLost = (id: string | number) => requestIds === undefined || requestIds.includes(id);
        const lost = [...once].filter(isLost);
        lost.forEach((id) => {
          once.delete(id);
        });
        const left = own.filter(([, { request }]) => isLost(request.id));
        // What rests goes on one by one, over the next connection too.
        for (const [, one] of left) {
          if (one.where !== "resting") {
            one.where = "waiting";
          }
        }
        const next = nextResting();
        // If nothing of it was lost, nobody sends what waits, and it goes on after its rest.
        if (left.length > 0 && next !== undefined && ![...asked.values()].some(isHoldingUp)) {
          next.where = "waiting";
        }
        yield* take({ ...message, requestIds: lost });
        if (left.length > 0) {
          yield* Queue.offer(losses, message.error);
        }
        return;
      }
      if (message._tag === "Defect") {
        // It ends all that was asked.
        once.clear();
        own.forEach(([key]) => {
          asked.delete(key);
        });
        yield* wakeNextSoon;
      }
      if (message._tag !== "Exit") {
        return yield* take(message);
      }
      once.delete(message.requestId);
      const key = keyOf(clientId, message.requestId);
      const one = asked.get(key);
      if (one !== undefined && isChange(one) && isAway(message) && (yield* restAWhile(one))) {
        return undefined;
      }
      asked.delete(key);
      yield* wakeNextSoon;
      const isDone = one?.kind === "gone" && one.times > 1 && isNotFound(message);
      return yield* take(isDone ? { ...message, exit: { _tag: "Success", value: null } } : message);
    });

  return {
    ...protocol,
    run: (clientId, take) => {
      clientOf(clientId).hear = take;
      return protocol.run(clientId, hearing(clientId, take));
    },
    send: (clientId, message, transferables) => {
      const { once } = clientOf(clientId);
      if (message._tag === "Interrupt") {
        const key = keyOf(clientId, message.requestId);
        const where = asked.get(key)?.where;
        const wasWaiting = where === "waiting" || where === "resting";
        asked.delete(key);
        once.delete(message.requestId);
        return Effect.andThen(wakeNextSoon, wasWaiting ? Effect.void : protocol.send(clientId, message, transferables));
      }
      if (message._tag !== "Request") {
        return protocol.send(clientId, message, transferables);
      }
      const kind = kinds[message.tag];
      if (kind === undefined || kind === "stream" || kind === "sight") {
        once.add(message.id);
        return Effect.tapError(protocol.send(clientId, message, transferables), () =>
          Effect.sync(() => once.delete(message.id)),
        );
      }
      const request = kind === "once" ? named(message) : message;
      // Behind what waits already.
      const others = [...asked.values()];
      const away = kind === "read" ? undefined : others.find(({ awaySince }) => awaySince !== undefined);
      const where =
        away !== undefined
          ? "resting"
          : others.some((one) => one.where === "waiting" || one.where === "handed")
            ? "waiting"
            : "sent";
      const isBehind = where !== "sent";
      const one: Asked = {
        clientId,
        request,
        kind,
        where,
        times: isBehind ? 0 : 1,
        ...(where === "resting" && away?.awaySince !== undefined ? { awaySince: away.awaySince } : {}),
      };
      asked.set(keyOf(clientId, message.id), one);
      return isBehind
        ? Effect.void
        : Effect.catchTag(protocol.send(clientId, request, transferables), "RpcClientError", (error) => {
            one.where = "waiting";
            return Effect.asVoid(Queue.offer(losses, error));
          });
    },
  } satisfies Protocol["Service"];
});
