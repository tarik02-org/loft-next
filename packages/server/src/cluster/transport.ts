import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { PersistenceError } from "effect/cluster/ClusterError";
import type { Envelope } from "effect/cluster/Envelope";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as RunnerServer from "effect/cluster/RunnerServer";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as SqlRunnerStorage from "effect/cluster/SqlRunnerStorage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";

import { clusterPort } from "./config.ts";

interface Credentials {
  readonly ca: string;
  readonly cert: string;
  readonly key: string;
}

export const makeServer = (address: { readonly host: string; readonly port: number }, credentials: Credentials) =>
  NodeSocketServer.makeTls({ ...address, ...credentials, requestCert: true, rejectUnauthorized: true });

const clientProtocol = (credentials: Credentials) =>
  Layer.effect(Runners.RpcClientProtocol)(
    Effect.gen(function* () {
      const serialization = yield* RpcSerialization.RpcSerialization;

      const codecFor = serialization.codecFor;

      const make: Runners.RpcClientProtocol["Service"]["make"] = Effect.fnUntraced(function* ({ host, port }) {
        const socket = yield* NodeSocket.makeTls({
          host,
          port,
          ...credentials,
          rejectUnauthorized: true,
          openTimeout: 1000,
          timeout: 5500,
        });

        return yield* RpcClient.makeProtocolSocket().pipe(
          Effect.provideService(Socket.Socket, socket),
          Effect.provideService(RpcSerialization.RpcSerialization, serialization),
        );
      });

      return Runners.RpcClientProtocol.of({ codecFor, make });
    }),
  );

const computerRepeatable = new Set([
  "list",
  "waiting",
  "check",
  "besides",
  "home",
  "invitation",
  "present",
  "whyNoWay",
  "measure",
  "traceless",
  "readFrames",
  "writeFrames",
  "closeFrames",
]);
const sandboxRepeatable = new Set([
  "servers",
  "statuses",
  "calledBy",
  "updating",
  "list",
  "vitals",
  "streamWrite",
  "streamRead",
  "streamClose",
]);

const safeToRepeat = (entity: string, method: string) => {
  switch (entity) {
    case "LoftComputerLinks":
      return computerRepeatable.has(method);
    case "LoftMicrosandbox":
      return sandboxRepeatable.has(method);
    case "LoftThread":
      return method === "wake";
    default:
      return false;
  }
};

type Noting = (runners: Runners.Runners["Service"]) => Runners.Runners["Service"];

/** Says once that a neighbor cannot be reached, and once that it can again: those who ask it would each say so. */
export const makeNoting = (): Noting => {
  const gone = new Set<string>();
  const note = (address: RunnerAddress.RunnerAddress, isThere: boolean) =>
    Effect.suspend(() => {
      const neighbor = `${address.host}:${address.port}`;
      if (isThere) {
        return gone.delete(neighbor) ? Effect.logInfo("A neighbor is back", { neighbor }) : Effect.void;
      }
      if (gone.has(neighbor)) {
        return Effect.void;
      }
      gone.add(neighbor);
      return Effect.logWarning("A neighbor cannot be reached", { neighbor });
    });
  const noted =
    (address: RunnerAddress.RunnerAddress) =>
    <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E>) =>
      Effect.onExit(call, (exit) => {
        const error = Option.getOrUndefined(Exit.findErrorOption(exit));
        return Exit.hasInterrupts(exit) ? Effect.void : note(address, error?._tag !== "RunnerUnavailable");
      });
  return (runners) => {
    const ping: Runners.Runners["Service"]["ping"] = Effect.fnUntraced(function* (address) {
      return yield* noted(address)(runners.ping(address));
    });
    const send: Runners.Runners["Service"]["send"] = Effect.fnUntraced(function* (options) {
      return yield* noted(options.address)(runners.send(options));
    });
    return Runners.Runners.of({ ...runners, ping, send });
  };
};

// Sharding.sendOutgoing retries the same message on RunnerUnavailable and on
// pre-dispatch rejection. Let it re-resolve the owner, but never replay a lost
// unsequenced write or a stream. PersistenceError is its terminal, cause-preserving channel.
const shardingWith = (noting: Noting) =>
  Sharding.layer.pipe(
    Layer.updateService(Runners.Runners, (given) => {
      const runners = noting(given);
      const attempts = new WeakMap<Envelope.Any, number>();

      const send: Runners.Runners["Service"]["send"] = Effect.fnUntraced(function* (options) {
        const { message } = options;
        const attempt = (attempts.get(message.envelope) ?? 0) + 1;
        attempts.set(message.envelope, attempt);
        const request = message._tag === "OutgoingRequest";
        const repeat = request && safeToRepeat(message.envelope.address.entityType, message.envelope.tag);

        return yield* Effect.catchTag(
          runners.send(options),
          ["RunnerUnavailable", "EntityNotAssignedToRunner"],
          (cause) => {
            const retry = attempt < 3 && request && (cause._tag === "EntityNotAssignedToRunner" || repeat);
            return Effect.fail(retry ? cause : new PersistenceError({ cause }));
          },
        );
      });

      return Runners.Runners.of({ ...runners, send });
    }),
  );

export const transportWith = (listen = makeServer) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const host = yield* Config.NonEmptyString("LOFT_CLUSTER_HOST");
      const port = yield* clusterPort;
      const address = Option.some(new RunnerAddress.RunnerAddress({ host, port }));

      const fs = yield* FileSystem.FileSystem;
      const credentials = {
        ca: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_CA")),
        cert: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_CERT")),
        key: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_KEY")),
      };
      const server = Layer.effect(SocketServer.SocketServer)(listen({ host, port }, credentials));
      const noting = makeNoting();
      const health = RunnerHealth.layerPing.pipe(
        Layer.updateService(Runners.Runners, noting),
        Layer.provide(Runners.layerRpc),
      );
      const config = ShardingConfig.layer({
        runnerAddress: address,
        runnerListenAddress: address,
        shardsPerGroup: 300,
        sendRetryInterval: "750 millis",
        shardLockExpiration: "12 seconds",
        entityTerminationTimeout: "5 seconds",
        shardLockRefreshInterval: "3 seconds",
        runnerHealthCheckInterval: "3 seconds",
      });

      return RunnerServer.layer.pipe(
        Layer.provideMerge(shardingWith(noting)),
        Layer.provideMerge(Runners.layerRpc),
        Layer.provide(RpcServer.layerProtocolSocketServer),
        Layer.provide([server, health]),
        Layer.provide(clientProtocol(credentials)),
        // The inbox and orders are the durable work. Do not persist or replay the transport.
        Layer.provide(MessageStorage.layerNoop),
        Layer.provide(SqlRunnerStorage.layer),
        Layer.provide([config, RpcSerialization.layerSchemaBinary()]),
      );
    }),
  );

export const transport = transportWith();
