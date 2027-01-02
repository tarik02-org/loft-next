// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { makeSequence } from "@loft/plugin/server/Programs";
import { RunnerUnavailable } from "effect/cluster/ClusterError";
import * as Entity from "effect/cluster/Entity";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as Runners from "effect/cluster/Runners";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

import { tlsFiles } from "../../test/support/clusterTls.ts";
import { makeDropConnection } from "../../test/support/dropConnection.ts";
import { joiningRunner } from "../../test/support/joiningRunner.ts";
import { freePort } from "../../test/support/localServer.ts";
import { makeNoting, makeServer, transport } from "./transport.ts";

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("only accepts runners with a trusted client certificate", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const credentials = Effect.gen(function* () {
        const files = yield* tlsFiles;
        return {
          cert: yield* fs.readFileString(files.LOFT_CLUSTER_CERT),
          key: yield* fs.readFileString(files.LOFT_CLUSTER_KEY),
        };
      });
      const trusted = yield* credentials;
      const address = { host: "127.0.0.1", port: yield* freePort };
      const ca = trusted.cert;
      const server = yield* makeServer(address, { ca, ...trusted });

      yield* server
        .run((socket) =>
          Effect.scoped(
            Effect.gen(function* () {
              const pull = yield* Socket.readerBytes(socket);
              yield* pull;
              yield* (yield* socket.writer).write("accepted");
            }),
          ),
        )
        .pipe(Effect.forkScoped);

      const accepted = Effect.fnUntraced(
        function* (client: { readonly cert: string; readonly key: string } | undefined) {
          const socket = yield* NodeSocket.makeTls({ ...address, ca, ...client });
          const read = yield* Socket.readerBytes(socket);
          yield* (yield* socket.writer).write("hello");
          return yield* read;
        },
        Effect.scoped,
        Effect.isSuccess,
      );

      expect(yield* accepted(trusted)).toBe(true);
      expect(yield* accepted(undefined)).toBe(false);
      expect(yield* accepted(yield* credentials)).toBe(false);
    }),
  );
});

const dropReply = (method: "run" | "servers" | "connect" | "streamWrite", losses = 1) =>
  Effect.gen(function* () {
    let calls = 0;
    const { transport: loseReply, drop } = yield* makeDropConnection;
    const id = "servers";
    const { before, after } = yield* joiningRunner(id, loseReply);
    const owner = Entity.make("LoftMicrosandbox", [
      Rpc.make("run"),
      Rpc.make("streamWrite", { error: Schema.String }),
      Rpc.make("servers"),
      Rpc.make("connect", { success: Schema.String, stream: true }),
    ]);
    const first = Context.get(yield* before, Sharding.Sharding);
    yield* first.registerEntity(
      owner,
      Effect.succeed(
        owner.of({
          run: () => expect.unreachable("wrong owner"),
          streamWrite: () => expect.unreachable("wrong owner"),
          servers: () => expect.unreachable("wrong owner"),
          connect: () => expect.unreachable("wrong owner"),
        }),
      ),
    );
    const second: Sharding.Sharding["Service"] = Context.get(yield* after, Sharding.Sharding);

    let writes = 0;
    const accept = yield* makeSequence<void, string>("lost");
    const write = Effect.sync(() => {
      writes++;
    });

    const execute = () =>
      Effect.gen(function* () {
        calls++;
        if (calls <= losses) {
          yield* drop;
          return yield* Effect.never;
        }
      });

    const connect = () =>
      Stream.suspend(() => {
        calls++;
        return Stream.concat(Stream.make("connected"), Stream.never);
      });
    yield* second.registerEntity(
      owner,
      Effect.succeed(
        owner.of({
          run: execute,
          streamWrite: () => Effect.andThen(accept(0, write), execute()),
          servers: execute,
          connect,
        }),
      ),
    );

    const client = (yield* first.makeClient(owner))(id);
    const frames: string[] = [];
    const call =
      method === "connect"
        ? Stream.runForEach(client.connect(), (frame) => {
            frames.push(frame);
            return drop;
          })
        : client[method]();
    const result = yield* Effect.result(call);
    return { result, calls, frames, writes };
  });

const nobody = Runners.layerNoop.pipe(Layer.provide([MessageStorage.layerNoop, ShardingConfig.layer()]));

layer(Layer.merge(DatabaseTest, NodeServices.layer), { excludeTestServices: true })((it) => {
  it.effect("does not repeat a program request after losing the runner connection before the reply", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* dropReply("run");
      expect(calls).toBe(1);
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "PersistenceError", cause: { _tag: "RunnerUnavailable" } },
      });
    }),
  );

  it.effect("retries a sequenced write after losing its acknowledgement", () =>
    Effect.gen(function* () {
      const { result, calls, writes } = yield* dropReply("streamWrite");
      expect(writes).toBe(1);
      expect(result._tag).toBe("Success");
      expect(calls).toBe(2);
    }),
  );

  it.effect("recovers a read after losing the runner connection before the reply", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* dropReply("servers");
      expect(result._tag).toBe("Success");
      expect(calls).toBe(2);
    }),
  );

  it.effect("never restarts a stream after delivering its first frame", () =>
    Effect.gen(function* () {
      const { result, calls, frames } = yield* dropReply("connect");
      expect(frames).toEqual(["connected"]);
      expect(calls).toBe(1);
      expect(result._tag).toBe("Failure");
    }),
  );

  it.effect("bounds attempts when every read reply is lost", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* dropReply("servers", 3);
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "PersistenceError", cause: { _tag: "RunnerUnavailable" } },
      });
      // A send during reconnection fails before reaching the handler.
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(3);
    }),
  );

  it.effect("pings the other runner over mutual TLS", () =>
    Effect.gen(function* () {
      const files = yield* tlsFiles;
      const host = "127.0.0.1";
      const start = Effect.fnUntraced(function* () {
        const port = yield* freePort;
        const provider = ConfigProvider.fromUnknown({
          ...files,
          LOFT_CLUSTER_HOST: host,
          LOFT_CLUSTER_PORT: String(port),
        });
        const services = yield* Layer.build(transport).pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, provider),
        );
        return {
          address: new RunnerAddress.RunnerAddress({ host, port }),
          runners: Context.get(services, Runners.Runners),
        };
      });

      const first = yield* start();
      const second = yield* start();
      yield* first.runners.ping(second.address);
      yield* second.runners.ping(first.address);
    }),
  );

  it.effect("says once that a neighbor is gone, and once that it is back", () => {
    const said: Array<unknown> = [];
    const logger = Logger.make(({ message }) => {
      said.push(...[message].flat().filter((part) => typeof part === "string"));
    });
    return Effect.gen(function* () {
      const address = new RunnerAddress.RunnerAddress({ host: "loft-b", port: 5400 });
      const lost = Effect.fail(new RunnerUnavailable({ address }));
      let answer: Effect.Effect<void, RunnerUnavailable> = Effect.void;
      const { ping } = makeNoting()({
        ...Context.get(yield* Layer.build(nobody), Runners.Runners),
        ping: () => answer,
      });
      for (const next of [Effect.void, lost, lost, lost, Effect.void, Effect.void, lost]) {
        answer = next;
        yield* Effect.exit(ping(address));
      }
      expect(said).toEqual(["A neighbor cannot be reached", "A neighbor is back", "A neighbor cannot be reached"]);
    }).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
  });
});
