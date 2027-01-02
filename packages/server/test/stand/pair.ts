import * as PgClient from "@effect/sql-pg/PgClient";
import { OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ALL_ZONES } from "@loft/domain/Zones";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { findProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { inBucket, makeS3 } from "@loft/plugin-s3/testing/s3Server";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { freePort } from "../support/localServer.ts";
import { makeBalancer } from "./balancer.ts";
import { makeCertificates } from "./certificates.ts";
import { makeLink } from "./links.ts";
import { makeMachine } from "./machine.ts";
import { makeNode } from "./node.ts";
import { makePerson } from "./person.ts";

export const DEMO = ModelId.make("demo/echo");
const SETUP = /#setup=(?<secret>[\w-]+)\s/;

const ownDatabase = Effect.fn("ownDatabase")(function* (server: URL) {
  const outside = yield* PgClient.make({ url: Redacted.make(server.href), maxConnections: 1 });
  const name = `loft_stand_${process.pid}`;
  yield* Effect.acquireRelease(outside`CREATE DATABASE ${outside(name)}`, () =>
    Effect.ignore(outside`DROP DATABASE ${outside(name)} WITH (FORCE)`),
  );
  const own = new URL(server);
  own.pathname = `/${name}`;
  // It could name another database or host, and that would count.
  own.search = "";
  return { name, sql: yield* PgClient.make({ url: Redacted.make(own.href), maxConnections: 4 }) };
});

/** Two servers as the documentation says to set them up, with all around them, and a person who has signed in. */
export const makePair = Effect.fn("makePair")(function* (server: URL) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-stand-" });
  const { name, sql } = yield* ownDatabase(server);
  const s3 = makeS3();
  const endpoint = yield* serveHere(s3.answer);
  const machine = yield* makeMachine(yield* fs.makeTempDirectoryScoped({ prefix: "loft-stand-ssh-" }));
  const [port, clusterPort] = [yield* freePort, yield* freePort];
  const origin = `http://localhost:${port}`;
  const program = yield* Effect.option(findProgram);
  const certificateOf = yield* makeCertificates(folder, ["loft-a", "loft-b"]);

  const makeHost = Effect.fnUntraced(function* (own: string, other: string, nth: number) {
    const database = yield* makeLink(
      { host: "127.0.0.1", port: yield* freePort },
      Effect.succeed({ host: server.hostname, port: Number(server.port || 5432) }),
    );
    // Each listens at an address of its own, and finds the other behind a link.
    const peer = yield* makeLink(
      { host: `127.0.1.${nth}`, port: clusterPort },
      Effect.succeed({ host: `127.0.0.${3 - nth + 1}`, port: clusterPort }),
    );
    const url = new URL(server);
    url.host = `${database.at.host}:${database.at.port}`;
    url.pathname = `/${name}`;
    url.search = "";
    const dataDir = `${folder}/${own}`;
    yield* fs.makeDirectory(dataDir);
    const node = yield* makeNode({
      name: own,
      port: yield* freePort,
      dataDir,
      names: { [own]: `127.0.0.${nth + 1}`, [other]: peer.at.host },
      variables: {
        ...certificateOf(own),
        LOFT_CLUSTER_HOST: own,
        LOFT_CLUSTER_PORT: String(clusterPort),
        LOFT_DATABASE_URL: url.href,
        LOFT_ORIGIN: origin,
        LOFT_DEMO: "true",
        ...(Option.isSome(program) ? { LOFT_CLAUDE_PROGRAM: program.value } : {}),
        LOFT_MODELS_DEV_URL: "off",
      },
    });
    return { node, database, peer };
  });
  const a = yield* makeHost("loft-a", "loft-b", 1);
  const b = yield* makeHost("loft-b", "loft-a", 2);
  const balancer = yield* makeBalancer({ host: "127.0.0.1", port }, [a.node.place, b.node.place]);
  const person = yield* makePerson(origin);

  yield* a.node.start();
  yield* balancer.well.pipe(waitUntil("the balancer to see the first server", ({ length }) => length === 1));
  const secret = yield* Effect.sync(() => SETUP.exec(a.node.log())?.groups?.["secret"]).pipe(
    waitUntil("the setup link", (found) => found !== undefined),
  );
  yield* person.signUp(secret);

  const { loft } = person;
  const create = (named: string, value: Parameters<(typeof loft)["credentials.create"]>[0]["value"]) =>
    loft["credentials.create"]({
      store: OWN_STORE,
      name: CredentialName.make(named),
      description: "",
      zones: ALL_ZONES,
      value,
    });
  const bucket = yield* create("bucket", { _tag: "Login", username: "AKID", password: "a secret of the stand" });
  const storageId = yield* loft["storages.add"]({
    name: "Bucket",
    place: inBucket({ endpoint, region: "auto", bucket: "box", prefix: "" }, bucket),
  });
  yield* loft["storages.use"]({ storageId });

  yield* fs.copyFile(`${a.node.dataDir}/secrets.key`, `${b.node.dataDir}/secrets.key`);
  yield* b.node.start();
  yield* balancer.well.pipe(waitUntil("the balancer to see both servers", ({ length }) => length === 2));

  const login = yield* create("login", { _tag: "Ssh", privateKey: machine.privateKey });
  const environment = yield* loft["environments.create"]({
    name: "machine",
    target: { _tag: "Ssh", host: "127.0.0.1", port: machine.port, credential: login },
    zones: ALL_ZONES,
  });
  const key = yield* loft["environments.hostKey"]({ environmentId: environment.id });
  yield* loft["environments.trustHostKey"]({ environmentId: environment.id, ...key });

  // For both engines, and with a count of what it was asked.
  const standIn = yield* makeStandIn({ wordTime: 25 });
  yield* loft["providers.save"]({
    name: ProviderName.make("standin"),
    baseUrl: standIn.url,
    protocol: null,
    key: { _tag: "New", value: "k" },
    headers: [],
    offersAll: true,
  });
  if (Option.isSome(program)) {
    yield* loft["plugins.turn"]({ id: claudePlugin.id, isOn: true });
  }
  const engines = ["pi", ...(Option.isSome(program) ? [claudePlugin.id] : [])].map((id) => EngineId.make(id));
  const api = { ...standIn, model: ModelId.make("standin/claude-opus-5-6"), engines };

  return { a, b, balancer, person, sql, s3, machine, environment, folder, api };
});
export type Pair = Effect.Success<ReturnType<typeof makePair>>;
export type Host = Pair["a"];
