import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { DatabaseAway } from "@loft/database/Store";
import { DATABASE_AWAY } from "@loft/domain/databaseAway";
import { NotFound } from "@loft/domain/error";
import * as Cause from "effect/Cause";
import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import * as SqlError from "effect/sql/SqlError";
import { expect, it } from "@effect/vitest";

import { Caller } from "../src/auth/Auth.ts";
import type { Identity } from "../src/auth/Auth.ts";
import { serveRpcs } from "../src/rpc/serveRpcs.ts";
import { SignedIn, SignedInLive } from "../src/http/SignedIn.ts";
import { listenAt } from "./support/localServer.ts";
import { forFile } from "./support/forFile.ts";

const MEGABYTE = "x".repeat(1_000_000);
const SECRET = "postgres://owner:hunter2@db";

class Rpcs extends RpcGroup.make(
  Rpc.make("quick", { success: Schema.String }),
  Rpc.make("never"),
  Rpc.make("large", { success: Schema.String }),
  Rpc.make("pages", { success: Schema.String, stream: true }),
  Rpc.make("refused", { error: NotFound }),
  Rpc.make("broken"),
  Rpc.make("busy"),
  Rpc.make("away"),
  Rpc.make("brokenLater", { success: Schema.String, stream: true }),
  Rpc.make("number", { payload: { value: Schema.Finite }, success: Schema.Finite }),
  Rpc.make("whoami", { success: Schema.String }),
).middleware(SignedIn) {}

const made = { large: 0, pages: 0 };
const handlers = Rpcs.toLayer({
  quick: () => Effect.succeed("here"),
  never: () => Effect.never,
  large: () =>
    Effect.sync(() => {
      made.large += 1;
      return MEGABYTE;
    }),
  pages: () =>
    Stream.fromEffectRepeat(
      Effect.sync(() => {
        made.pages += 1;
        return MEGABYTE;
      }),
    ),
  refused: () => Effect.fail(new NotFound({ entity: "Thread", id: "7" })),
  broken: () => Effect.die(new Error(SECRET)),
  // As it comes of a statement alone.
  away: () => Effect.die(new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: new Error(SECRET) }) })),
  // The database is there, and others were in the way.
  busy: () =>
    Effect.die(
      new DatabaseAway({
        cause: new SqlError.SqlError({ reason: new SqlError.LockTimeoutError({ cause: new Error(SECRET) }) }),
      }),
    ),
  brokenLater: () => Stream.concat(Stream.succeed("first"), Stream.die(new Error(SECRET))),
  number: ({ value }) => Effect.succeed(value),
  whoami: () => Effect.map(Caller, ({ identity }) => `${identity?._tag} ${identity?.id}`),
});

/** Two ways in, of which one forgot to ask who comes. */
const routes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const { socket, post } = yield* serveRpcs(Rpcs);
    // SAFETY: the test makes up who asks.
    const owner = { _tag: "Token", id: "t1", name: "script", isLimited: false, resource: null } as Identity;
    const asOwner = Effect.provideService(Caller, { identity: owner });
    yield* router.add("GET", "/rpc", asOwner(socket));
    yield* router.add("POST", "/rpc", asOwner(post));
    yield* router.add("POST", "/open", post);
    yield* router.add("POST", "/nobody", Effect.provideService(post, Caller, { identity: undefined }));
  }),
).pipe(Layer.provide([handlers, SignedInLive]));

const server = await forFile(
  Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(Layer.provideMerge(listenAt(0))),
  ),
);
const { address } = await forFile(Effect.provideContext(HttpServer.HttpServer, server));
const host = `127.0.0.1:${"port" in address ? address.port : 0}`;

const clientOf = Effect.fnUntraced(function* <Asked extends Rpc.Any>(group: RpcGroup.RpcGroup<Asked>) {
  const protocol = yield* RpcClient.makeProtocolSocket().pipe(
    Effect.provide(
      Layer.merge(
        Layer.provide(Socket.layerWebSocket(`ws://${host}/rpc`), Socket.layerWebSocketConstructorGlobal),
        RpcSerialization.layerJson,
      ),
    ),
  );
  return yield* RpcClient.make(group).pipe(Effect.provideService(RpcClient.Protocol, protocol));
});
const client = clientOf(Rpcs);
const run = <A, E>(effect: Effect.Effect<A, E, Effect.Services<typeof client>>) => effect.pipe(Effect.scoped);

/** A request in a frame of a WebSocket, with a mask of zeros. */
const frameOf = (tag: string, id: string) => {
  const text = new TextEncoder().encode(JSON.stringify({ _tag: "Request", tag, id, payload: null, headers: [] }));
  return Uint8Array.from([0x81, 0x80 | text.length, 0, 0, 0, 0, ...text]);
};

/** Waits until something was made, and for a while nothing more: what goes on for ever never comes to that. */
const settledDown = (count: () => number) =>
  Effect.gen(function* () {
    const before = count();
    const after = yield* Effect.sync(count).pipe(stays((now) => now === before));
    return before > 0 && after === before;
  }).pipe(Effect.repeat({ until: (isSo) => isSo }));

const post = Effect.fnUntraced(function* (body: string, path = "/rpc") {
  return yield* Effect.flatMap(
    Effect.promise(() => fetch(`http://${host}${path}`, { method: "POST", body })),
    (given) => Effect.promise(() => given.text()),
  );
});

it.live("answers others of a connection while one never ends, and after one that broke", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* client;
        const waiting = yield* Effect.forkChild(rpcs.never());
        const broken = yield* Effect.exit(rpcs.broken());
        const quick = yield* rpcs.quick();
        return { broken: broken._tag, quick, waiting: waiting.pollUnsafe() };
      }),
    );
    expect(seen).toEqual({ broken: "Failure", quick: "here", waiting: undefined });
  }),
);

const told = <A, E>(broken: Effect.Effect<A, E>) =>
  Effect.map(Effect.sandbox(broken).pipe(Effect.flip), (cause) => Cause.pretty(cause));

it.live("refuses at once what is asked of a plugin where plugins have no part", () =>
  Effect.gen(function* () {
    const ofPlugin = yield* clientOf(RpcGroup.make(Rpc.make("notes/add")));
    // It does not wait for the plugin to start.
    expect(yield* told(ofPlugin["notes/add"]())).toContain("Unknown request tag: notes/add");
  }).pipe(Effect.scoped),
);

it.live("keeps the type of an error, and tells nothing of what broke", () =>
  Effect.gen(function* () {
    const { refused, broken } = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* client;
        return { refused: yield* Effect.flip(rpcs.refused()), broken: yield* told(rpcs.broken()) };
      }),
    );
    expect(refused).toEqual(new NotFound({ entity: "Thread", id: "7" }));
    expect(broken).toContain("Something went wrong in the server");
    const away = yield* post('{"tag":"away"}');
    expect(away).toContain(DATABASE_AWAY.name);
    expect(away).not.toContain("hunter2");
    // The app would send it again for half a minute.
    expect(yield* post('{"tag":"busy"}')).toContain("Something went wrong in the server");
    const answers = [broken, yield* post('{"tag":"broken"}'), yield* post('{"tag":"brokenLater"}')];
    expect(answers.join("\n")).not.toContain("hunter2");
  }),
);

it.live("takes a request as short as a script can write it, and answers in lines", () =>
  Effect.gen(function* () {
    const lines = Effect.fnUntraced(function* (body: string) {
      return (yield* post(body))
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));
    });
    expect(yield* lines('{"tag":"quick"}')).toEqual([
      { _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: "here" } },
    ]);
    const several = yield* lines('[{"tag":"quick","id":"a"},{"tag":"number","payload":{"value":4},"id":"b"}]');
    expect(Object.fromEntries(several.map(({ requestId, exit }) => [requestId, exit.value]))).toEqual({
      a: "here",
      b: 4,
    });
    // What is wrong with the request itself is for its sender to know.
    expect(yield* post('{"tag":"number","payload":{"value":"four"}}')).toContain("value");
    expect(yield* post('{"tag":"nothing"}')).toContain("Unknown request tag: nothing");
  }),
);

it.live("tells handlers who asks, and answers nobody whom a route let through by mistake", () =>
  Effect.gen(function* () {
    expect(yield* post('{"tag":"whoami"}')).toContain("Token t1");
    for (const path of ["/open", "/nobody"]) {
      for (const tag of ["quick", "whoami", "pages"]) {
        const answer = yield* post(`{"tag":"${tag}"}`, path);
        expect([path, tag, answer.includes('"Failure"'), answer.length < 1000]).toEqual([path, tag, true, true]);
      }
    }
  }),
);

it.live("makes no more answers than a client reads", () =>
  Effect.gen(function* () {
    yield* run(
      Effect.gen(function* () {
        // Bytes by hand, as WebSocket clients of Node read on their own. Nothing is ever taken from this one, so the
        // buffers of the operating system are full after some answers.
        const [name = "", port = ""] = host.split(":");
        const lazy = yield* NodeSocket.makeNet({ host: name, port: Number(port) });
        const writer = yield* lazy.writer;
        yield* lazy.reader;
        yield* writer.write(
          [
            "GET /rpc HTTP/1.1",
            `Host: ${host}`,
            "Connection: Upgrade",
            "Upgrade: websocket",
            "Sec-WebSocket-Version: 13",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
            "\r\n",
          ].join("\r\n"),
        );
        yield* writer.write(frameOf("pages", "p"));
        for (let id = 0; id < 1000; id += 1) {
          yield* writer.write(frameOf("large", String(id)));
        }
        yield* settledDown(() => made.large);
        // Another one is not kept waiting by it.
        expect(yield* (yield* client).quick()).toBe("here");
      }),
    );
    // The stream waits for its first page to be read.
    expect(made.pages).toBeLessThanOrEqual(2);
    expect(made.large).toBeGreaterThan(0);
    expect(made.large).toBeLessThan(100);
  }),
);

it.live("stops what a client that left had asked for", () =>
  Effect.gen(function* () {
    const isSettled = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* client;
        const until = yield* Latch.make();
        const reading = yield* Effect.forkChild(Stream.runDrain(Stream.tap(rpcs.pages(), () => until.open)));
        yield* until.await;
        yield* Fiber.interrupt(reading);
        return yield* settledDown(() => made.pages);
      }),
    );
    expect(isSettled).toBe(true);
  }),
);
