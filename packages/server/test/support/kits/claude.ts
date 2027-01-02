import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { FILES } from "@loft/domain/PluginBuild";
import { ProviderName } from "@loft/domain/Provider";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { inject } from "@effect/vitest";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Plugins } from "../../../src/plugins/Plugins.ts";
import { Providers } from "../../../src/providers/Providers.ts";
import { filesIn } from "../../../src/plugins/filesIn.ts";
import type { Process } from "../loft/spawnedServer.ts";
import { zipped } from "./pluginFiles.ts";

// The engine that is Claude's program, with a stand-in for Anthropic as the provider of its model.

/** What a thread with it is started with. */
export const CLAUDE = { engine: EngineId.make("claude"), model: ModelId.make("standin/claude-opus-5-6") };

/** Where the program is there, nothing is got. Where it is not, no test asks npm for it. */
const NO_REGISTRY = { pluginOptions: { "claude/registry": "http://127.0.0.1:9" } };

const NAME = ProviderName.make("standin");
const providerAt = (url: string) =>
  ({
    baseUrl: url,
    protocol: null,
    key: { _tag: "New", value: "k" },
    headers: [],
    offersAll: true,
  }) as const;

/** Turns it on in the server of the test, with the stand-in at this address. */
export const turnOnClaude = Effect.fnUntraced(function* (url: string) {
  yield* (yield* Providers).save(NAME, providerAt(url));
  yield* (yield* Catalog).changeSettings(NO_REGISTRY);
  yield* (yield* Plugins).turn(claudePlugin.id, true);
});

/** Adds it to a server that is a process of its own, as a person does, and turns it on. */
export const turnOnClaudeIn = Effect.fnUntraced(function* ({ loft }: Pick<Process, "loft">, url: string) {
  yield* loft["providers.save"]({ name: NAME, ...providerAt(url) });
  const { hash } = yield* loft["plugins.open"]({ file: inject("claudeFile") });
  yield* loft["plugins.take"]({ build: hash });
  yield* loft["settings.change"](NO_REGISTRY);
  yield* loft["plugins.turn"]({ id: claudePlugin.id, isOn: true });
});

/** A folder with another build of it, as the next version of Loft brings one along. */
export const nextClaude = Effect.gen(function* () {
  const files = yield* filesIn(inject("claudeFile"));
  const code = new TextDecoder().decode(files.get(FILES.server));
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const file = yield* zipped({ ...Object.fromEntries(files), [FILES.server]: `${code}\n// The next one.\n` });
  yield* fs.writeFile(`${folder}/claude.loft`, file);
  return folder;
});
