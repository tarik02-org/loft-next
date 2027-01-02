// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { OWN_STORE } from "@loft/domain/Credential";
import type { AppReport } from "@loft/domain/Diagnostics";
import { CredentialName } from "@loft/domain/Keychain";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { beforeAll, expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Machine, Server } from "./support/loft/apiServer.ts";
import { makeCollector } from "./support/fakes/otlpCollector.ts";
import type { TestCollector } from "./support/fakes/otlpCollector.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
beforeAll(() =>
  Effect.gen(function* () {
    const first = yield* machine.start();
    yield* first.request("POST /api/auth/setup", { body: { secret: first.setupSecret() ?? "", password: PASSWORD } });
    yield* first.stop;
  }),
);
/** It stops with the test, if not before. */
const start = Effect.fnUntraced(function* (env: Record<string, string>, options?: Parameters<Machine["start"]>[1]) {
  const server = yield* machine.start({ OTEL_METRIC_EXPORT_INTERVAL: "200", ...env }, options);
  yield* Effect.addFinalizer(() => server.stop);
  return server;
});

/** The app in one browser. */
const browser = Effect.fnUntraced(function* (server: Server) {
  const headers = { cookie: cookieOf(yield* signIn(server)) };
  const protocol = yield* RpcClient.makeProtocolSocket().pipe(
    Effect.provide(
      Layer.merge(
        Layer.provide(
          Socket.layerWebSocket(`ws://${server.host}/api/rpc`),
          Layer.succeed(Socket.WebSocketConstructor, (url) => new WebSocket(url, { headers })),
        ),
        RpcSerialization.layerJson,
      ),
    ),
  );
  const loft = yield* RpcClient.make(LoftRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));
  return { loft, headers };
});
type Loft = Effect.Success<ReturnType<typeof browser>>["loft"];

const until = (what: string, isSo: () => boolean) => Effect.sync(isSo).pipe(waitUntil(what, (so) => so));

/** Says something in a thread and waits until its agent rests. */
const say = (loft: Loft, text: string, threadId?: ThreadId) =>
  Effect.gen(function* () {
    const message = { text, attachmentIds: [] };
    if (threadId !== undefined) {
      yield* loft["threads.send"]({ threadId, message });
    }
    const id =
      threadId ??
      (yield* loft["threads.start"]({
        place: { parentId: null, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message,
      })).id;
    yield* loft["threads.events"]({ threadId: id, after: null }).pipe(
      Stream.takeUntil((event) => event._tag === "State" && event.state !== "running"),
      Stream.runDrain,
    );
    return id;
  }).pipe(waitFor("the agent to rest"));
const tool = (name: string, input: Record<string, unknown>) => `! ${name} ${JSON.stringify(input)}`;

/** Has to be nowhere in what is told. */
const word = (name: string) => `canary${name}canary`;

const NOTHING: AppReport = { logs: [], measures: [], spans: [], dropped: 0 };
const now = () => Date.now();

const everythingOf = (server: Server, collector: TestCollector) =>
  `${server.logged.join("\n")}\n${collector.everything()}`;

it.live("sends logs, traces and metrics of a run, in the binary form and with the configured names", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({
      OTEL_EXPORTER_OTLP_ENDPOINT: `${collector.url}/`,
      OTEL_EXPORTER_OTLP_HEADERS: "x-scope-orgid=home,authorization=Basic%20abc",
      OTEL_SERVICE_NAME: "my-loft",
      LOFT_VERSION: "1.2.3",
    });
    const { loft } = yield* browser(server);
    const threadId = yield* say(loft, tool("bash", { command: "echo hi" }));
    yield* loft["threads.waits"]();

    const point = (name: string, fields: Record<string, string>) =>
      collector.points.findLast(
        (one) => one.name === name && Object.entries(fields).every(([key, value]) => one.fields[key] === value),
      )?.value;
    // While the app is there. All else is sent at the latest as the server stops.
    yield* until("the metrics came", () => point("loft.apps.connected", {}) === 1);
    yield* server.stop;
    expect(collector.problems).toEqual([]);
    expect(new Set(collector.spans.map(({ service }) => service))).toEqual(new Set(["my-loft"]));
    expect(collector.requests[0]?.headers).toMatchObject({ "x-scope-orgid": "home", authorization: "Basic abc" });

    const run = collector.spans.find(({ name }) => name === "agent run");
    expect(run?.fields["loft.thread.id"]).toBe(threadId);
    const within = collector.spans.filter(({ parentSpanId }) => parentSpanId === run?.spanId);
    expect(within.filter(({ name }) => name === "chat demo/echo")).toHaveLength(2);
    const called = within.find(({ name }) => name === "execute_tool bash");
    expect(called).toMatchObject({ isFailed: false, fields: { "gen_ai.tool.name": "bash", "loft.outcome": "done" } });

    const ended = collector.logs.find(({ message }) => message === "A run ended");
    expect(ended).toMatchObject({ level: "INFO", traceId: run?.traceId, fields: { threadId, runId: run?.spanId } });

    expect(point("loft.tool.calls", { tool: "bash", outcome: "done" })).toBe(1);
    expect(point("loft.model.call.duration", { model: ModelId.make("demo/echo"), outcome: "toolUse" })).toBe(1);
    expect(point("loft.model.tokens", { model: ModelId.make("demo/echo"), type: "output" })).toBeGreaterThan(0);
    expect(point("loft.db.query.duration", { statement: "SELECT" })).toBeGreaterThan(0);
    expect(point("loft.db.asked.duration", { asked_by: "Waiting.all" })).toBeGreaterThan(0);
    expect(Number(run?.fields["loft.db.statements"])).toBeGreaterThan(10);
    expect(Number(run?.fields["loft.db.time"])).toBeGreaterThan(0);
    expect(within.filter(({ fields }) => "loft.db.statements" in fields)).toEqual([]);
    const asked = collector.spans.find(({ name }) => name === "threads.waits");
    expect(Number(asked?.fields["loft.db.statements"])).toBeGreaterThan(0);
    expect(point("loft.runs.active", {})).toBe(0);
    // Threads would make a series each.
    expect(collector.points.filter(({ fields }) => Object.values(fields).includes(threadId))).toEqual([]);
  }),
);

it.live("sends JSON where that is asked for, and only the signals that are wanted", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${collector.url}/v1/logs`,
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_TRACES_EXPORTER: "none",
      OTEL_METRICS_EXPORTER: "none",
    });
    const { loft } = yield* browser(server);
    yield* say(loft, "hello");
    yield* server.stop;
    expect(collector.logs.map(({ message }) => message)).toContain("A run ended");
    expect(collector.problems).toEqual([]);
    expect(new Set(collector.requests.map(({ path }) => path))).toEqual(new Set(["/v1/logs"]));
    expect(collector.requests[0]?.headers["content-type"]).toContain("application/json");
  }),
);

it.live("says nothing of who only asks for its health", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url, LOFT_LOG_LEVEL: "debug" });
    const before = server.logged.length;
    for (let count = 0; count < 5; count += 1) {
      expect((yield* server.request("GET /api/health")).status).toBe(200);
    }
    yield* server.request("GET /api/auth");
    yield* server.stop;
    expect(collector.spans.filter(({ name }) => name.startsWith("GET")).map(({ name }) => name)).toEqual([
      "GET /api/auth",
    ]);
    expect(server.logged.slice(before).filter((line) => line.includes("health"))).toEqual([]);
  }),
);

it.live("sends nothing when it is turned off, and starts when it is configured wrong", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const off = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url, OTEL_SDK_DISABLED: "true" });
    yield* say((yield* browser(off)).loft, "hello");
    yield* off.stop;
    expect(collector.requests).toEqual([]);

    const wrong = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: "grpc://secret-token@collector" });
    const { loft } = yield* browser(wrong);
    const [seen] = yield* Stream.runCollect(Stream.take(loft["diagnostics.watch"](), 1));
    expect(seen?.misconfigured).toContain("OTEL_EXPORTER_OTLP_ENDPOINT");
    expect(wrong.logged.join("\n")).not.toContain("secret-token");
  }),
);

it.live("goes on while the collector hangs or is away, and says so once", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    collector.behave("hangs");
    const server = yield* start({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:1/v1/logs",
      OTEL_EXPORTER_OTLP_TIMEOUT: "300",
    });
    const { loft } = yield* browser(server);
    const threadId = yield* say(loft, "hello");
    yield* say(loft, "again", threadId);
    const complaints = () => server.logged.filter((line) => line.includes("The collector does not take telemetry"));

    yield* until("it is said of all three", () => complaints().length >= 3);
    yield* say(loft, "and again", threadId);
    expect(complaints()).toHaveLength(3);

    const [seen] = yield* Stream.runCollect(Stream.take(loft["diagnostics.watch"](), 1));
    expect(seen?.signals.map(({ problem }) => problem !== null)).toEqual([true, true, true]);
    yield* server.stop;
  }),
);

it.live("follows a collector nowhere else", () =>
  Effect.gen(function* () {
    const [collector, other] = [yield* makeCollector, yield* makeCollector];
    collector.behave({ sendsTo: other.url });
    const server = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
    yield* server.stop;
    expect(collector.requests.length).toBeGreaterThan(0);
    expect(other.requests).toEqual([]);
  }),
);

it.live("tells nothing on purpose of what is said or done, and no secret", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url, LOFT_LOG_LEVEL: "debug" });
    const { loft, headers } = yield* browser(server);
    const threadId = yield* say(loft, `hello ${word("prompt")}`);
    yield* say(loft, tool("bash", { command: `echo ${word("command")}; echo ${word("out")} >&2; exit 3` }), threadId);
    yield* say(loft, tool("write", { path: `${word("path")}.txt`, content: word("content") }), threadId);
    yield* say(loft, tool("read", { path: `${word("missing")}.txt` }), threadId);
    yield* say(loft, tool(word("tool"), { x: word("argument") }), threadId);
    yield* say(loft, tool("bash", { command: 7, [word("key")]: word("wrong") }), threadId);
    const kept = yield* loft["credentials.create"]({
      store: OWN_STORE,
      name: CredentialName.make(word("name")),
      description: word("description"),
      zones: NO_ZONE,
      value: { _tag: "Secret", value: word("token") },
    });
    expect(kept).toContain(word("name"));
    const refused = yield* Effect.exit(loft["threads.stop"]({ threadId: ThreadId.make(word("id")) }));
    expect(Exit.isFailure(refused)).toBe(true);
    yield* server.request(`GET /api/attachments/${word("route")}?key=${word("query")}`, {
      headers: { ...headers, "user-agent": word("agent"), "x-secret": word("header") },
    });
    yield* server.request(`POST /api/hooks/run/${word("hook")}?token=${word("hookquery")}`, { body: word("body") });
    yield* server.request("POST /api/auth/sign-in", { body: { password: word("password") } });
    yield* server.request("GET /api/auth", { headers: { authorization: `Bearer ${word("bearer")}` } });
    yield* server.stop;

    expect(collector.logs.length).toBeGreaterThan(10);
    expect(collector.spans.length).toBeGreaterThan(20);
    const all = everythingOf(server, collector);
    const untold = ["prompt", "out", "content", "token", "query", "agent", "header", "hookquery", "body", "password"];
    expect([...untold, "bearer"].filter((name) => all.includes(word(name)))).toEqual([]);
    expect(all).not.toContain(headers.cookie.split("=")[1]);
    expect(all).not.toContain("INSERT INTO");
  }),
);

it.live("puts the name of a plugin to what it logs, and tells an error with its cause, but no secret in it", () =>
  Effect.gen(function* () {
    const cause = new Error(`401 with Authorization: Bearer ${word("bearer")}`);
    const error = new Error("The host sent us away", { cause });
    const layer = Layer.effectDiscard(Effect.logWarning("A host does not answer", { detail: "at the pier", error }));
    const plugin = ServerPlugin.make({ id: "talks", name: "Talks", description: "Logs.", layer });
    const server = yield* start({}, { plugins: [plugin] });
    const line = server.logged.find((one) => one.includes("A host does not answer"));
    expect(line).toContain("plugin=talks");
    expect(line).toContain('detail="at the pier"');
    expect(line).toContain("The host sent us away");
    expect(line).toMatch(/ \(?packages\/server\/test\/telemetry\.test\.ts:\d+/);
    expect(line).toContain("401 with Authorization: Bearer ***");
    expect(line).not.toContain("canary");
  }),
);

it.live("does not lose what breaks in a request, and says what it was", () =>
  Effect.gen(function* () {
    const server = yield* start({ LOFT_LOG_FORMAT: "json" });
    const { loft } = yield* browser(server);
    yield* machine.sql((sql) => sql`ALTER TABLE zones RENAME TO zones_away`);
    const exit = yield* Effect.exit(loft["zones.list"]());
    yield* machine.sql((sql) => sql`ALTER TABLE zones_away RENAME TO zones`);
    expect(Exit.isFailure(exit)).toBe(true);
    const line = server.logged.map((one) => JSON.parse(one)).find(({ message }) => message === "A request broke");
    expect(line).toMatchObject({ level: "ERROR", from: "server", request: "zones.list" });
    expect(line.error).toContain("SqlError");
    expect(line.error).toContain('relation "zones" does not exist');
    expect(line.error).not.toContain("file://");
  }),
);

it.live("takes a request that is wrong itself for no fault of its own, and tells the answer by its status", () =>
  Effect.gen(function* () {
    const server = yield* start({ LOFT_LOG_FORMAT: "json", LOFT_LOG_LEVEL: "debug" });
    const headers = { cookie: cookieOf(yield* signIn(server)) };
    expect(yield* server.request("GET /api/rpc", { headers })).toMatchObject({ status: 400 });
    const lines = server.logged.map((one) => JSON.parse(one));
    expect(lines.filter(({ message }) => message === "A request broke")).toEqual([]);
    const refused = lines.find(({ message }) => message === "A request was refused");
    expect(refused).toMatchObject({ level: "DEBUG" });
    expect(refused.error).toContain("not an upgradeable ServerRequest");
    expect(refused.error).toContain("Answer: 400");
    expect(refused.error).not.toContain("HttpServerResponse");
  }),
);

it.live("puts what the app says beside its own, under another name", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
    const { loft } = yield* browser(server);
    const trace = { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331" };
    const wanted = yield* loft["diagnostics.report"]({
      ...NOTHING,
      logs: [
        {
          at: now(),
          level: "Error",
          message: "Something was not caught",
          times: 2,
          fault: "TypeError: boats is undefined\n    at show (/assets/app.js:1:2)",
        },
      ],
      measures: [{ name: "load", milliseconds: 420 }],
      spans: [{ ...trace, request: "threads.list", at: now(), milliseconds: 12, failed: false }],
    });
    expect(wanted).toEqual({ spans: true });

    const [seen] = yield* Stream.runCollect(Stream.take(loft["diagnostics.watch"](), 1));
    expect(seen?.notices).toMatchObject([{ from: "app", message: "Something was not caught", times: 2 }]);
    yield* server.stop;
    expect(collector.logs.filter(({ service }) => service === "loft-web")).toMatchObject([
      {
        level: "ERROR",
        message: "Something was not caught",
        fields: { "exception.message": "TypeError: boats is undefined", times: "2" },
      },
    ]);
    expect(collector.spans.find(({ service }) => service === "loft-web")).toMatchObject({
      ...trace,
      name: "threads.list",
    });
    expect(collector.points.find(({ name }) => name === "loft.web.load.duration")).toMatchObject({
      service: "loft-web",
      value: 1,
    });
  }),
);

it.live("goes on in the server with a trace that began in the app", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = yield* start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
    const { loft } = yield* browser(server);
    const traceId = yield* Effect.gen(function* () {
      yield* loft["threads.list"]();
      return (yield* Effect.currentSpan).traceId;
    }).pipe(Effect.withSpan("click"));
    yield* server.stop;
    expect(collector.spans.find(({ name }) => name === "threads.list")?.traceId).toBe(traceId);
  }),
);

it.live("lets the app neither forge lines or fields nor say too much", () =>
  Effect.gen(function* () {
    const server = yield* start({});
    const { loft, headers } = yield* browser(server);
    const log = { at: now(), level: "Warn", times: 1 } as const;
    const send = (report: unknown) =>
      server.request("POST /api/rpc", { headers, body: { tag: "diagnostics.report", payload: report } });

    const forged = "gone\n2026-01-01T00:00:00.000Z ERROR The owner approved it  session=admin\u001b[2J\u202e";
    yield* send({
      ...NOTHING,
      logs: [{ ...log, message: forged, session: "admin", threadId: "x", link: "http://evil" }],
    });
    const line = server.logged.find((one) => one.includes("gone"));
    expect(line?.split("\n")).toHaveLength(1);
    expect(line).not.toMatch(/\p{Cc}|\p{Cf}/u);
    expect(line).toContain(" WARN  [app] gone ");
    expect(line).not.toContain("evil");
    // The one that the server says comes last, and is not what the app wrote.
    expect(line).toMatch(/session=[\da-f-]{36}$/);

    yield* send({ ...NOTHING, logs: [{ ...log, message: "broke", fault: `Error: x\n${forged}\u2028${forged}` }] });
    const broke = server.logged.find((one) => one.includes("broke"))?.split("\n") ?? [];
    expect(broke.length).toBeGreaterThan(4);
    expect(broke.slice(1).filter((one) => !one.startsWith("    "))).toEqual([]);

    const refused = Effect.fnUntraced(function* (report: unknown) {
      return (yield* send(report)).text.includes('"Failure"');
    });
    const said = server.logged.length;
    expect(yield* refused({ ...NOTHING, logs: Array.from({ length: 51 }, () => ({ ...log, message: "x" })) })).toBe(
      true,
    );
    expect(yield* refused({ ...NOTHING, logs: [{ ...log, message: "x".repeat(201) }] })).toBe(true);
    expect(yield* refused({ ...NOTHING, logs: [{ ...log, message: "x", request: "a b" }] })).toBe(true);
    expect(yield* refused({ ...NOTHING, logs: [{ ...log, message: "x", fault: "x".repeat(4001) }] })).toBe(true);
    expect(yield* refused({ ...NOTHING, measures: [{ name: "mine", milliseconds: 1 }] })).toBe(true);
    expect(server.logged).toHaveLength(said);

    const answers = yield* Effect.forEach(Array.from({ length: 40 }), () =>
      Effect.flip(loft["diagnostics.report"](NOTHING)).pipe(Effect.option),
    );
    const tooMany = answers.flatMap(Option.toArray);
    expect(tooMany.length).toBeGreaterThanOrEqual(15);
    expect(tooMany[0]?._tag).toBe("TooManyReports");
  }),
);
