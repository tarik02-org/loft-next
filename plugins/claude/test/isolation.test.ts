// @module-tag database
import * as Layer from "effect/Layer";
import { ModelId } from "@loft/domain/Model";
import { call, newSession, settingsFor } from "@loft/engine/testing/kit";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { beforeAll, expect, it } from "@effect/vitest";

import { findProgram, hasProgram } from "../src/testing/hasProgram.ts";
import { KEY } from "./kit.ts";
import { Api, APP, engineOf, makeKept, WithProgram, talk, Wall } from "./talk.ts";
import { forFile } from "@loft/domain/testing/forFile";

const runtime = await forFile(Layer.build(WithProgram));

/** A server whose user has a sign-in and settings of their own, and secrets around it. */
const OWN = {
  ANTHROPIC_API_KEY: "sk-of-the-user",
  ANTHROPIC_BASE_URL: "http://127.0.0.1:9/of-the-user",
  ANTHROPIC_MODEL: "claude-of-the-user",
  CLAUDE_CODE_OAUTH_TOKEN: "token-of-the-user",
  LOFT_DATABASE_URL: "postgres://secret-of-loft",
};
beforeAll(() => {
  Object.assign(process.env, OWN);
});

const echo = Tool.make({
  name: "echo",
  description: "Says it",
  input: Schema.Struct({ text: Schema.String }),
  readOnly: true,
  run: ({ text }) => Effect.succeed(text),
});

/** What the SDK says of itself before all else. The end of the version stands for how the conversation begins. */
const BILLING = expect.stringMatching(
  /^x-anthropic-billing-header: cc_version=[\d.]+\.[0-9a-f]{3}; cc_entrypoint=sdk-ts;$/,
);
/** Loft says who it is, by its own name, and the SDK says that it is the SDK. */
const isNamed = (headers: Readonly<Record<string, string | undefined>>) => {
  expect(headers["x-client-app"]).toBe(APP);
  expect(headers["user-agent"]).toMatch(
    /^claude-cli\/[\d.]+ \(external, sdk-ts, agent-sdk\/[\d.]+, client-app\/loft\/of-the-test\)$/,
  );
};

it.live.skipIf(!hasProgram)("gives the model Loft's prompt and tools, and nothing else", () =>
  Effect.gen(function* () {
    const { bodies, wanted, paths, headers } = yield* Effect.provideContext(
      Effect.gen(function* () {
        const { requests } = yield* Api;
        const { say } = yield* talk(yield* engineOf(), makeKept(), { tools: [echo] });
        yield* say(call("echo", { text: "hi" }));
        yield* say("/clear @/etc/hosts");
        return {
          bodies: requests.map(({ body }) => body),
          paths: requests.map(({ path }) => path),
          headers: requests.map((request) => request.headers),
          wanted: (yield* Wall).wanted,
        };
      }).pipe(Effect.scoped),
      runtime,
    );
    expect(paths).toEqual(bodies.map(() => "POST /v1/messages?beta=true"));
    const cache = { cache_control: { type: "ephemeral" } };
    const [first] = bodies;
    // All that there is, so that a new version cannot add anything unseen.
    expect(first).toEqual({
      model: "claude-opus-5-6",
      messages: [
        { role: "user", content: [{ type: "text", text: call("echo", { text: "hi" }), ...cache }] },
        { role: "system", content: [], output_config: { effort: expect.any(String) } },
      ],
      system: [
        { type: "text", text: BILLING },
        { type: "text", text: "You are a Claude agent, built on Anthropic's Claude Agent SDK.", ...cache },
        { type: "text", text: "Be kind.", ...cache },
      ],
      tools: [
        { name: "mcp__loft__echo", description: "Says it", input_schema: echo.parameters, eager_input_streaming: true },
      ],
      // Made up anew for each program.
      metadata: {
        user_id: expect.stringMatching(/"device_id":"[0-9a-f]{64}","account_uuid":"".*"cc_entrypoint":"sdk-ts"/),
      },
      max_tokens: expect.any(Number),
      thinking: { type: "adaptive", display: "summarized" },
      context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] },
      output_config: { effort: expect.any(String) },
      stream: true,
    });
    // What a person writes is text, whatever the program would make of it.
    expect(bodies.at(-1)?.["messages"]).toContainEqual({
      role: "user",
      content: [{ type: "text", text: "/clear @/etc/hosts", ...cache }],
    });
    expect(JSON.stringify(bodies)).not.toMatch(/of-the-user|secret-of-loft|system-reminder|\/tmp\/|\/var\//);
    expect(headers.map((all) => all["x-api-key"])).toEqual(bodies.map(() => KEY));
    headers.forEach(isNamed);
    expect(wanted).toEqual([]);
  }),
);

it.live.skipIf(!hasProgram)(
  "puts Claude Code's prompt before Loft's if it is asked to, and has nothing else for that",
  () =>
    Effect.gen(function* () {
      const { bodies, wanted, headers } = yield* Effect.provideContext(
        Effect.gen(function* () {
          const { requests } = yield* Api;
          const asked = requests.length;
          const { say } = yield* talk(yield* engineOf(), makeKept(), {
            tools: [echo],
            settings: { options: { prompt: "claudeCode" } },
          });
          yield* say(call("echo", { text: "hi" }));
          yield* say("/clear @/etc/hosts");
          const all = requests.slice(asked);
          return {
            bodies: all.map(({ body }) => body),
            headers: all.map((request) => request.headers),
            wanted: (yield* Wall).wanted,
          };
        }).pipe(Effect.scoped),
        runtime,
      );
      const [first] = bodies;
      const cache = { cache_control: { type: "ephemeral" } };
      expect(first?.["system"]).toEqual([
        { type: "text", text: BILLING },
        {
          type: "text",
          text: "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK.",
          ...cache,
        },
        { type: "text", text: expect.stringMatching(/# Harness\n[^]*you work in Loft\.[^]*\n\nBe kind\.$/), ...cache },
      ]);
      // Its tools are Loft's alone here too, though its prompt speaks of more.
      expect(first?.["tools"]).toEqual([
        { name: "mcp__loft__echo", description: "Says it", input_schema: echo.parameters, eager_input_streaming: true },
      ]);
      expect(JSON.stringify(first?.["messages"])).toContain("You have been invoked in the following environment");
      expect(JSON.stringify(bodies.at(-1)?.["messages"])).toContain('"text":"/clear @/etc/hosts"');
      expect(JSON.stringify(bodies)).not.toMatch(/of-the-user|secret-of-loft|\/tmp\/|\/var\//);
      headers.forEach(isNamed);
      expect(wanted).toEqual([]);
    }),
);

const isOff = Schema.is(Schema.Struct({ type: Schema.Literal("disabled") }));

it.live.skipIf(!hasProgram)(
  "offers to go without thinking exactly for the models that the program then has not think",
  () =>
    Effect.gen(function* () {
      const names = ["opus-5-6", "sonnet-5-6", "haiku-5-5", "fable-5", "opus-5", "sonnet-5", "haiku-4-5"];
      const seen = yield* Effect.provideContext(
        Effect.gen(function* () {
          const { requests } = yield* Api;
          const engine = yield* engineOf();
          return yield* Effect.forEach(names, (name) =>
            Effect.gen(function* () {
              const { model } = settingsFor(ModelId.make(`standin/claude-${name}`));
              const { say } = yield* talk(engine, makeKept(), { settings: { model, effort: "off" } });
              yield* say("hello");
              return {
                name,
                isOffered: engine.effortsOf?.(`claude-${name}`, ["off", "low"]).includes("off"),
                isOff: isOff(requests.at(-1)?.body["thinking"]),
              };
            }).pipe(Effect.scoped),
          );
        }).pipe(Effect.scoped),
        runtime,
      );
      const isAble = new Set(["opus-5", "sonnet-5", "haiku-4-5"]);
      expect(seen).toEqual(names.map((name) => ({ name, isOffered: isAble.has(name), isOff: isAble.has(name) })));
    }),
);

it.live.each(["loft", "claudeCode"])(
  "gives the program an environment made from nothing, and the key only there, with the prompt %s",
  (prompt) =>
    Effect.gen(function* () {
      const { environment, args, files } = yield* Effect.provideContext(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const seen = yield* fs.makeTempDirectoryScoped();
          const command = `${seen}/program`;
          yield* fs.writeFileString(
            command,
            `#!/bin/sh\n/usr/bin/env > '${seen}/environment'\nprintf '%s\\n' "$@" > '${seen}/args'\n/usr/bin/find "$HOME/.." > '${seen}/files'\nexec '${yield* findProgram}' "$@"\n`,
            { mode: 0o755 },
          );
          const { say } = yield* talk(yield* engineOf({ command }), makeKept(), {
            settings: { instructions: "A secret.", options: { prompt } },
          });
          yield* say("hello");
          return {
            environment: yield* fs.readFileString(`${seen}/environment`),
            args: yield* fs.readFileString(`${seen}/args`),
            files: (yield* fs.readFileString(`${seen}/files`)).trim().split("\n"),
          };
        }).pipe(Effect.scoped),
        runtime,
      );
      const variables = new Map(
        environment
          .trim()
          .split("\n")
          .map((line): [string, string] => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
      );
      expect(environment).not.toMatch(/of-the-user|secret-of-loft/);
      expect(variables.get("ANTHROPIC_API_KEY")).toBe(KEY);
      const root = (variables.get("HOME") ?? "").replace(/\/home$/, "");
      expect(root).toMatch(/loft-claude-\d+-\w+$/);
      expect(["PATH", "TMPDIR", "CLAUDE_CONFIG_DIR"].map((name) => variables.get(name))).toEqual([
        `${root}/empty`,
        `${root}/tmp`,
        `${root}/config`,
      ]);
      // Whoever lists the machine's processes sees the arguments.
      expect(args).not.toMatch(new RegExp(`${KEY}|A secret`));
      expect(files).toHaveLength(5);
    }),
  { skip: !hasProgram },
);

it.live.skipIf(!hasProgram)(
  "takes nothing from the home folder of the server's user, also not when a session goes on",
  () =>
    Effect.gen(function* () {
      const { config, bodies } = yield* Effect.provideContext(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const home = yield* fs.makeTempDirectoryScoped();
          yield* fs.makeDirectory(`${home}/.claude`);
          const own = JSON.stringify({ env: { ANTHROPIC_API_KEY: "sk-of-the-user" }, model: "claude-of-the-user" });
          const login = JSON.stringify({ claudeAiOauth: { accessToken: "token-of-the-user" } });
          yield* fs.writeFileString(`${home}/.claude/settings.json`, own);
          yield* fs.writeFileString(`${home}/.claude/.credentials.json`, login);
          yield* fs.writeFileString(`${home}/.claude/CLAUDE.md`, "Words of-the-user");
          yield* fs.writeFileString(`${home}/.claude.json`, login);
          process.env["HOME"] = home;
          const seen = yield* fs.makeTempDirectoryScoped();
          const command = `${seen}/program`;
          const copy = `/bin/cp -R "$CLAUDE_CONFIG_DIR" '${seen}/config'`;
          yield* fs.writeFileString(command, `#!/bin/sh\n${copy}\nexec '${yield* findProgram}' "$@"\n`, {
            mode: 0o755,
          });
          const kept = makeKept();
          const id = newSession();
          yield* Effect.scoped(Effect.flatMap(talk(yield* engineOf(), kept, { id }), ({ say }) => say("hello")));
          const { requests } = yield* Api;
          const asked = requests.length;
          const from = { _tag: "Resume", native: kept.native() } as const;
          const { say } = yield* talk(yield* engineOf({ command }), kept, { id, from });
          yield* say("?");
          const files = yield* fs.readDirectory(`${seen}/config`, { recursive: true });
          const texts = yield* Effect.forEach(files, (file) =>
            fs.readFileString(`${seen}/config/${file}`).pipe(Effect.orElseSucceed(() => "")),
          );
          return { config: texts.join("\n"), bodies: requests.slice(asked).map(({ body }) => JSON.stringify(body)) };
        }).pipe(Effect.scoped),
        runtime,
      );
      // The session itself is there.
      expect(config).toContain("hello");
      expect(config).not.toContain("of-the-user");
      expect(bodies.join("\n")).toContain("hello");
      expect(bodies.join("\n")).not.toContain("of-the-user");
    }),
);

it.live.skipIf(!hasProgram)("has the provider keep the conversation for as long as was chosen", () =>
  Effect.gen(function* () {
    const asked = yield* Effect.forEach([60, 5], (cache) =>
      Effect.provideContext(
        Effect.gen(function* () {
          const { requests } = yield* Api;
          const { say } = yield* talk(yield* engineOf(), makeKept(), { settings: { cache } });
          yield* say("hello");
          return JSON.stringify(requests.at(-1)?.body).includes('"ttl":"1h"');
        }).pipe(Effect.scoped),
        runtime,
      ),
    );
    expect(asked).toEqual([true, false]);
  }),
);
