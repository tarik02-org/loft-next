// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { CreatedToken } from "@loft/domain/Auth";
import type { News } from "@loft/domain/Change";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { OWN_STORE } from "@loft/domain/Credential";
import { InstanceRef } from "@loft/domain/Equipment";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { ProviderId } from "@loft/domain/Template";
import { ZoneId } from "@loft/domain/Zone";
import { ThreadId } from "@loft/domain/Thread";
import type { Cursor } from "@loft/domain/Thread";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { HOST_KEY_ALIAS } from "../src/environments/hostKeyAlias.ts";
import { browser, connect, cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
const server = await forFile(machine.start());
await forFile(
  server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
);
/** Another process on the same database. */
const other = await forFile(machine.start());

type Headers = Record<string, string>;
const session = Effect.fnUntraced(function* () {
  return { cookie: cookieOf(yield* signIn(server)) };
});
const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(CreatedToken));
let names = 0;
const token = Effect.fnUntraced(function* () {
  const headers = yield* session();
  const { text } = yield* server.request("POST /api/auth/tokens", {
    headers,
    body: { name: `script ${(names += 1)}`, limits: null, days: null },
  });
  const { token: made, secret } = decodeToken(text);
  return { bearer: { authorization: `Bearer ${secret}` }, path: `/api/auth/tokens/${made.id}`, headers };
});

const run = <A, E>(effect: Effect.Effect<A, E, Effect.Services<ReturnType<typeof browser>>>) =>
  effect.pipe(Effect.scoped);

const NEW_THREAD = {
  place: { parentId: null, environmentIds: [] },
  model: ModelId.make("demo/echo"),
  effort: null,
} as const;
const say = (text: string) => ({ text, attachmentIds: [] });

it.live("answers no request there is without a session, over a POST or a WebSocket", () =>
  Effect.gen(function* () {
    // From the group that the server answers, so none can be forgotten.
    const tags = [...LoftRpcs.requests.keys()];
    expect(tags).toEqual(expect.arrayContaining(["threads.list", "threads.events", "changes.watch"]));
    const wrong: ReadonlyArray<Headers> = [
      {},
      { cookie: `${(yield* session()).cookie.split("=")[0]}=wrong` },
      { authorization: "Bearer loft_wrong" },
    ];
    for (const headers of wrong) {
      for (const tag of tags) {
        expect([tag, yield* server.statusOf(tag, headers)]).toEqual([tag, 401]);
      }
      expect(yield* connect(`ws://${server.host}/api/rpc`, headers)).toBeUndefined();
    }
    const { bearer } = yield* token();
    expect(yield* server.statusOf("threads.list", bearer)).toBe(200);
  }),
);

it("has no request that signs in or makes tokens, which a token must not reach", () => {
  const about = [...LoftRpcs.requests.keys()].filter((tag) => /auth|session|password|passkey|token/i.test(tag));
  expect(about).toEqual([]);
});

it.live("refuses the pages of others for a POST and a WebSocket", () =>
  Effect.gen(function* () {
    const headers = { ...(yield* session()), origin: "https://evil.example" };
    expect(yield* server.statusOf("threads.list", headers)).toBe(403);
    expect(yield* connect(`ws://${server.host}/api/rpc`, headers)).toBeUndefined();
  }),
);

it.live("closes the open streams of a session and a token at once when they end", () =>
  Effect.gen(function* () {
    const { bearer, path, headers } = yield* token();
    let opened = 0;
    const endless = Effect.fnUntraced(function* (sent: Headers) {
      const response = yield* Effect.promise(() =>
        fetch(`http://${server.host}/api/rpc`, {
          method: "POST",
          headers: sent,
          body: '{"tag":"changes.watch"}',
        }),
      );
      const reader = response.body?.getReader();
      const first = yield* Effect.promise(() => Promise.resolve(reader?.read()));
      expect(new TextDecoder().decode(first?.value)).toContain('"Chunk"');
      opened += 1;
      // Until it is over, whatever is told before.
      const over = Effect.fnUntraced(function* () {
        let isDone = false;
        while (!isDone) {
          isDone = (yield* Effect.promise(() => Promise.resolve(reader?.read())))?.done ?? true;
        }
        return isDone;
      });
      return yield* over();
    });
    const closed = Effect.fnUntraced(function* (sent: Headers) {
      const socket = yield* connect(`ws://${server.host}/api/rpc`, sent);
      return yield* Effect.callback<boolean>((resume) => {
        socket?.addEventListener("close", () => {
          resume(Effect.succeed(true));
        });
        opened += 1;
      });
    });
    const ofToken = yield* Effect.forkChild(
      Effect.all([endless(bearer), closed(bearer)], { concurrency: "unbounded" }),
      { startImmediately: true },
    );
    const own = yield* session();
    const ofSession = yield* Effect.forkChild(Effect.all([endless(own), closed(own)], { concurrency: "unbounded" }), {
      startImmediately: true,
    });
    yield* Effect.sync(() => opened).pipe(waitUntil("all four to be open", (count) => count === 4));

    const at = Date.now();
    yield* server.request(`DELETE ${path}`, { headers });
    expect(yield* Fiber.join(ofToken)).toEqual([true, true]);
    yield* server.request("POST /api/auth/sign-out", { headers: own });
    expect(yield* Fiber.join(ofSession)).toEqual([true, true]);
    // Each looks again by itself after a minute, so they were told.
    expect(Date.now() - at).toBeLessThan(30_000);
  }),
);

it.live("ends what goes on for somebody at another server than the one where they sign out", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const socket = yield* connect(`ws://${other.host}/api/rpc`, headers);
    const closed = yield* Effect.forkChild(
      Effect.callback<void>((resume) => {
        socket?.addEventListener("close", () => {
          resume(Effect.void);
        });
      }),
      { startImmediately: true },
    );
    const at = Date.now();
    yield* server.request("POST /api/auth/sign-out", { headers });
    yield* Fiber.join(closed);
    // It looks by itself after a minute, so it was told.
    expect(Date.now() - at).toBeLessThan(30_000);
  }),
);

it.live("tells one browser at once what another one did, also through another server", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const heardAfter = (at: Server) =>
      run(
        Effect.gen(function* () {
          const [watching, acting] = [yield* browser(headers, server), yield* browser(headers, at)];
          const isWatching = yield* Latch.make();
          const told: Array<News> = [];
          yield* watching["changes.watch"]().pipe(
            Stream.tap(() => isWatching.open),
            // It has all topics, for what was before.
            Stream.drop(1),
            Stream.runForEach((all) => Effect.sync(() => told.push(...all))),
            Effect.forkChild,
          );
          yield* isWatching.await;
          const started = Date.now();
          const { id } = yield* acting["threads.start"]({ ...NEW_THREAD, message: say("hello") });
          // By itself, or as all threads that there are.
          const isTold = Effect.sync(() =>
            told.some((news) => news === "threads" || (typeof news !== "string" && news.ids.some((one) => one === id))),
          );
          yield* isTold.pipe(waitUntil(`thread ${id} to be told of`, (isSo) => isSo));
          const took = Date.now() - started;
          const some = yield* watching["threads.some"]({ threadIds: [id] });
          return { took, isThere: some.some((one) => one.id === id) };
        }),
      );
    for (const at of [server, other]) {
      const { took, isThere } = yield* heardAfter(at);
      expect(isThere).toBe(true);
      // Without a word from the database it is asked after a minute.
      expect(took).toBeLessThan(30_000);
    }
  }),
);

it.live("tells every browser when a host is trusted, which the database does not know of", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const isTold = yield* run(
      Effect.gen(function* () {
        const [watching, acting] = [yield* browser(headers, server), yield* browser(headers, server)];
        const isWatching = yield* Latch.make();
        let told: ReadonlyArray<News> = [];
        yield* watching["changes.watch"]().pipe(
          Stream.tap(() => isWatching.open),
          Stream.drop(1),
          Stream.runForEach((all) => Effect.sync(() => (told = [...told, ...all]))),
          Effect.forkChild,
        );
        yield* isWatching.await;
        const hears = Effect.sync(() => told.includes("environments"));
        const target = { _tag: "Ssh", host: "wharf" } as const;
        const { id: environmentId } = yield* acting["environments.create"]({ name: "wharf", target, zones: NO_ZONE });
        yield* hears.pipe(waitUntil("the new host to be told of", (isSo) => isSo));
        told = [];
        const lines = [`${HOST_KEY_ALIAS}${environmentId} ssh-ed25519 AAAA`];
        yield* acting["environments.trustHostKey"]({ environmentId, lines, fingerprints: [] });
        return yield* hears.pipe(waitUntil("the trusted host to be told of", (isSo) => isSo));
      }),
    );
    expect(isTold).toBe(true);
  }),
);

it.live("follows a thread that another server runs", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const texts = yield* run(
      Effect.gen(function* () {
        const elsewhere = yield* browser(headers, other);
        const { id } = yield* elsewhere["threads.start"]({ ...NEW_THREAD, message: say("over there") });
        return yield* (yield* browser(headers, server))["threads.events"]({ threadId: id, after: null }).pipe(
          Stream.flatMap((event) =>
            Stream.fromIterable(event._tag === "Turns" ? event.turns.flatMap(({ items }) => items) : []),
          ),
          Stream.map(({ content }) => content._tag),
          Stream.takeUntil((tag) => tag === "Assistant"),
          Stream.runCollect,
        );
      }),
    );
    expect(texts).toEqual(["User", "Assistant"]);
  }),
);

it.live("goes on with a thread after a lost connection, with nothing missing or doubled", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const read = (id: ThreadId, after: Cursor | null, count: number) =>
      run(
        Effect.gen(function* () {
          const rpcs = yield* browser(headers, server);
          const seen: Array<number> = [];
          const last = yield* rpcs["threads.events"]({ threadId: id, after }).pipe(
            Stream.flatMap((event) => (event._tag === "Turns" ? Stream.succeed(event) : Stream.empty)),
            Stream.tap(({ turns }) =>
              Effect.sync(() => seen.push(...turns.flatMap(({ items }) => items.map(({ position }) => position)))),
            ),
            Stream.takeUntil(() => seen.length >= count),
            Stream.runLast,
          );
          return { seen, branchId: Option.getOrThrow(last).branchId };
        }),
      );
    const id = yield* run(
      Effect.gen(function* () {
        return (yield* (yield* browser(headers, server))["threads.start"]({ ...NEW_THREAD, message: say("one") })).id;
      }),
    );
    // A question and its answer; then the connection is gone, and something is said meanwhile.
    const before = yield* read(id, null, 2);
    yield* run(
      Effect.gen(function* () {
        yield* (yield* browser(headers, server))["threads.send"]({ threadId: id, message: say("two") });
      }),
    );
    const after = yield* read(id, { branchId: before.branchId, position: before.seen.at(-1) ?? 0 }, 2);
    const all = yield* read(id, null, 4);
    expect(new Set(all.seen).size).toBe(4);
    expect([...before.seen, ...after.seen]).toEqual(all.seen);
  }),
);

it.live("says that a thread to follow does not exist, and tells its end when it is deleted", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const { missing, last } = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* browser(headers, server);
        const { id } = yield* rpcs["threads.start"]({ ...NEW_THREAD, message: say("bye") });
        const isFollowing = yield* Latch.make();
        const following = yield* rpcs["threads.events"]({ threadId: id, after: null }).pipe(
          Stream.tap(() => isFollowing.open),
          Stream.runDrain,
          Effect.flip,
          Effect.forkChild,
        );
        yield* isFollowing.await;
        yield* machine.sql((sql) => sql`DELETE FROM threads WHERE id::text = ${id}`);
        const gone = yield* Fiber.join(following);
        const again = yield* Effect.flip(Stream.runHead(rpcs["threads.events"]({ threadId: id, after: null })));
        return { missing: again._tag, last: gone._tag };
      }),
    );
    expect({ missing, last }).toEqual({ missing: "NotFound", last: "NotFound" });
  }),
);

it.live("finds nothing by what is no ID, and does not break over it", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const seen = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* browser(headers, server);
        const { id, projectId } = yield* rpcs["threads.start"]({ ...NEW_THREAD, message: say("hello") });
        const asked = yield* Effect.forEach(["harbour", "", "'", `{${id}}`, id.toUpperCase()], (name) =>
          Effect.gen(function* () {
            const threadId = ThreadId.make(name);
            const missing = yield* Effect.flip(rpcs["threads.send"]({ threadId, message: say("hello") }));
            return {
              name,
              missing,
              unfound: yield* Effect.flip(rpcs["search.inThread"]({ threadId, words: "hello" })),
              threads: yield* rpcs["threads.some"]({ threadIds: [threadId, id] }),
              projects: yield* rpcs["projects.some"]({ projectIds: [ProjectId.make(name), projectId] }),
              requests: yield* rpcs["requests.ofThread"]({ threadId }),
            };
          }),
        );
        return { id, projectId, asked };
      }),
    );
    for (const { name, missing, unfound, threads, projects, requests } of seen.asked) {
      expect(missing).toMatchObject({ _tag: "NotFound", entity: "Thread", id: name });
      expect(unfound).toMatchObject({ _tag: "NotFound", entity: "Thread", id: name });
      // The others are there all the same.
      expect(threads.map(({ id }) => id)).toEqual([seen.id]);
      expect(projects.map(({ id }) => id)).toEqual([seen.projectId]);
      expect(requests).toEqual([]);
    }
  }),
);

const TEMPLATE = {
  name: "pier",
  provider: ProviderId.make("nobody"),
  image: "debian:trixie",
  cpus: 1,
  memoryMb: 512,
  setup: "",
  folders: ["~/work"],
  retention: {},
} as const;
const MCP_SERVER = {
  name: McpServerName.make("pier"),
  at: atAddress("http://127.0.0.1:1/mcp", true),
  signIn: { _tag: "None" },
  level: null,
} as const;

it.live("says what is not there when something new names it, and leaves nothing of that behind", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const seen = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* browser(headers, server);
        const { id: threadId } = yield* rpcs["threads.start"]({ ...NEW_THREAD, message: say("hello") });
        const env = { target: { _tag: "Ssh", host: "nimbus" }, zones: NO_ZONE } as const;
        const { id: environmentId } = yield* rpcs["environments.create"]({ ...env, name: "quay" });
        const value = { _tag: "Secret", value: "s3cret" } as const;
        const there = Effect.all({
          zones: rpcs["zones.list"](),
          environments: rpcs["environments.list"](),
          templates: rpcs["machines.templates"](),
          servers: rpcs["mcp.list"](),
          projects: rpcs["projects.list"](),
          credentials: Effect.map(rpcs["credentials.list"](), ({ credentials }) => credentials),
        });
        const before = yield* there;
        const missing = yield* Effect.forEach(["harbour", "0b5f0e52-6f0b-4c1e-9d6c-2d8f5a1b7c3e"], (name) => {
          const zones = onlyIn(ZoneId.make(name));
          const policy = { name: "pier", lines: [] };
          const of = [
            Effect.flip(rpcs["policies.create"]({ ...policy, holds: [{ _tag: "Zone", zoneId: ZoneId.make(name) }] })),
            Effect.flip(
              rpcs["policies.create"]({ ...policy, holds: [{ _tag: "Project", projectId: ProjectId.make(name) }] }),
            ),
            Effect.flip(rpcs["projects.configure"]({ projectId: ProjectId.make(name), settings: {} })),
            Effect.flip(rpcs["environments.create"]({ ...env, name: "pier", zones })),
            Effect.flip(rpcs["environments.update"]({ ...env, environmentId, name: "pier", zones })),
            Effect.flip(rpcs["machines.createTemplate"]({ ...TEMPLATE, zones })),
            Effect.flip(rpcs["mcp.create"]({ ...MCP_SERVER, zones })),
            Effect.flip(rpcs["credentials.create"]({ store: OWN_STORE, name: "pier", description: "", zones, value })),
            Effect.flip(
              rpcs["threads.send"]({
                threadId,
                message: { ...say("take it"), credentials: [{ _tag: "New", name: "pier", value, zones }] },
              }),
            ),
            Effect.flip(
              rpcs["equipment.answerOffer"]({
                projectId: ProjectId.make(name),
                ref: InstanceRef.make("env/quay"),
                keep: false,
              }),
            ),
          ];
          return Effect.map(Effect.all(of), (errors) => ({ name, errors }));
        });
        return { before, missing, after: yield* there };
      }),
    );
    for (const { name, errors } of seen.missing) {
      expect(errors.map((error) => (error._tag === "NotFound" ? [error.entity, error.id] : error))).toEqual([
        ...["Zone", "Project", "Project"].map((entity) => [entity, name]),
        ...["Zone", "Zone", "Zone", "Zone", "Zone", "Zone"].map((entity) => [entity, name]),
        ["Project", name],
      ]);
    }
    expect(seen.after).toEqual(seen.before);
  }),
);

it.live("ends the statement of a search in a thread that nobody waits for any more", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const left = yield* run(
      Effect.gen(function* () {
        const rpcs = yield* browser(headers, server);
        const { id: threadId } = yield* rpcs["threads.start"]({ ...NEW_THREAD, message: say("hello") });
        const find = rpcs["search.inThread"]({ threadId, words: "hello" });
        yield* find.pipe(waitUntil("the question and its answer", (found) => found.length === 2));
        return yield* machine.sql((sql) =>
          Effect.gen(function* () {
            const waiting = sql`
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%wanted AS%'
            `;
            const isHeld = yield* Latch.make();
            yield* sql`LOCK TABLE items IN ACCESS EXCLUSIVE MODE`.pipe(
              Effect.andThen(isHeld.open),
              Effect.andThen(Effect.never),
              sql.withTransaction,
              Effect.forkScoped,
            );
            yield* isHeld.await;
            const search = yield* Effect.forkChild(find);
            yield* waiting.pipe(waitUntil("the search to read", (found) => found.length > 0));
            yield* Fiber.interrupt(search);
            // What it reads is still locked, so it did not go on.
            return yield* waiting.pipe(waitUntil("the statement to end", (found) => found.length === 0));
          }).pipe(Effect.scoped),
        );
      }),
    );
    expect(left).toEqual([]);
  }),
);
