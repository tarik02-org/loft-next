// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { DatabaseLive } from "../src/database/Database.ts";
import { SecretsLive } from "../src/secrets/SecretsLive.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { pooler } from "./support/NodePooler.ts";

const SERVER = process.env["LOFT_TEST_DATABASE_URL"] ?? "";

const settings = Effect.fnUntraced(function* (path: string, port?: number) {
  const outside = yield* SqlClient.SqlClient;
  const [own] = yield* outside`SELECT current_database() AS name`;
  const url = new URL(SERVER);
  url.pathname = `/${String(own?.["name"])}`;
  if (port !== undefined) {
    url.host = `127.0.0.1:${port}`;
  }
  const database = DatabaseLive.pipe(
    Layer.provideMerge(SecretsLive),
    Layer.provide(Layer.succeed(DataDirectory, { path })),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_DATABASE_URL: url.href }))),
  );
  return yield* Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`SELECT current_setting('jit') AS jit, current_setting('random_page_cost') AS cost`,
  ).pipe(Effect.provide(database));
});

layer(Layer.mergeAll(DatabaseTest, NodeServices.layer, NodeCrypto.layer))((it) => {
  it.effect("plans for small questions, and starts behind a pooler that refuses to", () =>
    Effect.gen(function* () {
      const path = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      expect(yield* settings(path)).toEqual([{ jit: "off", cost: "1.1" }]);

      expect(yield* settings(path, yield* pooler(new URL(SERVER)))).toHaveLength(1);
    }),
  );
});
