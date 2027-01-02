// @module-tag database
import { AgentId } from "@loft/domain/AgentId";
import { TokenId } from "@loft/domain/Auth";
import { AttachmentId } from "@loft/domain/Attachment";
import { MayAskId, Tag } from "@loft/domain/MayAsk";
import { ModelId } from "@loft/domain/Model";
import type { News } from "@loft/domain/Change";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { renderMention } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import { waitUntil } from "@loft/domain/testing/waiting";
import { fragmentId } from "@loft/domain/Reference";
import type { Fragment } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import { ACCESSES } from "@loft/domain/TurnedOff";
import { expect, it } from "@effect/vitest";

import { browser, connect } from "./support/loft/apiServer.ts";
import { makeOutside, message, NOWHERE } from "./support/kits/outsideKit.ts";
import { forFile } from "./support/forFile.ts";

const { machine, owner, project, server, session, thread, token, turnAccess, within } = await forFile(makeOutside);

const REFUSED = "This access may not do that";

/** All that such an access can ask for, whatever its limits. What is not here is refused to it, also if it is new. */
const OPEN: Readonly<Record<string, "read" | "act">> = {
  "changes.watch": "read",
  "projects.list": "read",
  "projects.some": "read",
  "references.find": "read",
  "references.read": "read",
  "search.find": "read",
  "search.inThread": "read",
  "threads.content": "read",
  "threads.events": "read",
  "threads.list": "read",
  "threads.some": "read",
  "threads.turns": "read",
  "threads.versions": "read",
  "threads.send": "act",
  "providers.models": "act",
  "threads.start": "act",
  "threads.stop": "act",
};
const harbour = await forFile(project("Harbour"));
const pier = await forFile(project("Pier", harbour.id));
const vault = await forFile(project("Vault"));
const [mine, below, secret] = await forFile(
  Effect.gen(function* () {
    return [
      yield* thread(harbour, "a lighthouse of ours"),
      yield* thread(pier, "a lighthouse on the pier"),
      yield* thread(vault, "a lighthouse nobody knows"),
    ];
  }),
);

const FIRST_WORDS = { path: "/text", start: 0, end: 5, position: 1 };
/** A place as a message quotes it. */
const quote = (place: Fragment) =>
  renderMention({ kind: "message", id: fragmentId(place), label: "words", comment: "" });

/** What is answered to one request, as a script reads it. */
const ask = Effect.fnUntraced(function* (headers: Record<string, string>, tag: string, payload: unknown = null) {
  return (yield* server.request("POST /api/rpc", { headers, body: { tag, payload } })).text;
});
/** The same of a stream that goes on, up to its first piece. */
const firstOf = Effect.fnUntraced(function* (headers: Record<string, string>, tag: string, payload: unknown = null) {
  const response = yield* Effect.promise(() =>
    fetch(`http://${server.host}/api/rpc`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tag, payload }),
    }),
  );
  const reader = response.body?.getReader();
  const first = new TextDecoder().decode((yield* Effect.promise(() => Promise.resolve(reader?.read())))?.value);
  yield* Effect.promise(() => Promise.resolve(reader?.cancel()));
  return first;
});
const ENDLESS = new Set(["changes.watch", "threads.events"]);
const answerTo = (headers: Record<string, string>, tag: string, payload?: unknown) =>
  ENDLESS.has(tag) ? firstOf(headers, tag, payload) : ask(headers, tag, payload);

/** A good request of each kind, about a thread and a project. */
const requestsAbout = (threadId: ThreadId, projectId: ProjectId): Readonly<Record<string, unknown>> => {
  const place = { _tag: "Text", position: 1 };
  return {
    "changes.watch": null,
    "projects.list": null,
    "projects.some": { projectIds: [projectId] },
    "references.find": { threadId, place },
    "references.read": { threadId, position: 1, path: "/text", start: 0, end: 5 },
    "search.find": { words: "lighthouse", projectIds: [projectId] },
    "search.inThread": { threadId, words: "lighthouse" },
    "threads.content": { threadId, position: 1, path: "/text" },
    "threads.events": { threadId, after: null },
    "threads.list": null,
    "threads.some": { threadIds: [threadId] },
    "threads.turns": { threadId, before: 100 },
    "threads.versions": { threadId },
    "threads.send": { threadId, message: message("hello") },
    "providers.models": null,
    "threads.start": { place: { projectId }, model: "demo/echo", effort: null, message: message("begin") },
    "threads.stop": { threadId },
  };
};

/** What there is of threads, and what was said in one: agents may still be at work in others. */
const stateOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const threads = (yield* owner["threads.list"]()).map(({ id }) => id).toSorted();
    return { threads, said: yield* owner["threads.turns"]({ threadId, before: 1000 }) };
  });

const client = (headers: Record<string, string>) => server.loft(headers);
const inBrowser = <A, E>(effect: Effect.Effect<A, E, Effect.Services<ReturnType<typeof browser>>>) =>
  Effect.scoped(effect);

it.live("refuses each request there is but those that are open, whatever the access may do and wherever", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token([{ level: "full", reach: { _tag: "Everywhere" } }]);
    const tags = [...LoftRpcs.requests.keys()];
    expect(tags).toEqual(expect.arrayContaining(Object.keys(OPEN)));
    for (const tag of tags.filter((one) => !(one in OPEN))) {
      expect([tag, yield* ask(bearer, tag)]).toEqual([tag, expect.stringContaining(`Unknown request tag: ${tag}`)]);
    }
    // As one that never was.
    const closed = yield* ask(bearer, "settings.change", { settings: {} });
    expect(closed.replace("change", "nothing")).toBe(yield* ask(bearer, "settings.nothing", { settings: {} }));
    const requests = requestsAbout(mine.id, mine.projectId);
    expect(Object.keys(requests).toSorted()).toEqual(Object.keys(OPEN).toSorted());
    for (const [tag, payload] of Object.entries(requests)) {
      const answer = yield* answerTo(bearer, tag, payload);
      expect([tag, answer]).toEqual([tag, expect.not.stringMatching(/may not do that|Unknown request/)]);
      // A short message has no long part, so that is asked for and not there.
      expect([tag, answer.includes('"Failure"')]).toEqual([tag, tag === "threads.content"]);
    }
  }),
);

it.live("refuses each request that does something to an access that is only to read, and does nothing", () =>
  Effect.gen(function* () {
    const quiet = yield* thread(harbour, "left alone");
    const before = yield* stateOf(quiet.id);
    const { bearer } = yield* token([{ level: "read", reach: { _tag: "Everywhere" } }]);
    const all = Object.entries(requestsAbout(quiet.id, quiet.projectId));
    for (const [tag, payload] of all.filter(([one]) => OPEN[one] === "act")) {
      expect([tag, yield* ask(bearer, tag, payload)]).toEqual([tag, expect.stringContaining(REFUSED)]);
    }
    expect(yield* stateOf(quiet.id)).toEqual(before);
  }),
);

const refusalOf = <A, E, R>(answer: Effect.Effect<A, E, R>) =>
  answer.pipe(
    Effect.orDie,
    Effect.as("It was answered"),
    Effect.catchDefect((defect) => Effect.succeed(String(defect))),
  );

it.live("holds to the limits over a WebSocket too", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id, "read");
    const seen = yield* inBrowser(
      Effect.gen(function* () {
        const rpcs = yield* browser(bearer, server);
        return {
          threads: (yield* rpcs["threads.list"]()).map(({ id }) => id),
          refused: [
            yield* refusalOf(rpcs["settings.get"]()),
            yield* refusalOf(rpcs["credentials.list"]()),
            yield* refusalOf(rpcs["threads.stop"]({ threadId: mine.id })),
          ],
          missing: yield* Effect.flip(rpcs["threads.versions"]({ threadId: secret.id })),
        };
      }),
    );
    expect(seen.threads).toEqual(expect.arrayContaining([mine.id, below.id]));
    expect(seen.threads).not.toContain(secret.id);
    expect(seen.refused).toEqual([
      expect.stringContaining("Unknown request tag"),
      expect.stringContaining("Unknown request tag"),
      expect.stringContaining(REFUSED),
    ]);
    expect(seen.missing).toMatchObject({ _tag: "NotFound", entity: "Thread", id: secret.id });
  }),
);

it.live("closes every route to it but those for programs, also those that make accesses and sign in", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token([{ level: "full", reach: { _tag: "Everywhere" } }]);
    const status = Effect.fnUntraced(function* (route: string) {
      return (yield* server.request(route.replaceAll(/:\w+/g, NOWHERE), { headers: bearer })).status;
    });
    // Those answer without credentials, or find out themselves whom they are asked by.
    const open = [
      /^GET \/api\/(?:auth|health|mcp\/callback|mcp\/client|connections\/callback)$/,
      /^POST \/api\/auth\/(?:setup|sign-in|sign-in\/(?:app|here|passkey)|challenge)$/,
      /^POST \/api\/hooks\//,
      /^GET \/api\/(?:link|program\/:program)$/,
      /^GET \/link\//,
      /^GET \/(?:sw\.js|assets\/:part)$/,
      /^GET \/\.well-known\/oauth-/,
      /^POST \/oauth\/(?:register|token|device|revoke)$/,
    ];
    const routes = server.routes.filter((route) => !open.some((one) => one.test(route)));
    expect(routes).toEqual(
      expect.arrayContaining(["POST /api/auth/tokens", "GET /api/auth/sessions", "POST /api/rpc"]),
    );
    const closed = routes.filter((one) => !/ \/(?:api\/rpc|api\/cli.*|mcp)$/.test(one));
    for (const route of closed) {
      expect([route, yield* status(route)]).toEqual([route, 403]);
    }
    for (const route of closed.filter((one) => one.startsWith("GET "))) {
      const url = `ws://${server.host}${route.slice(4).replaceAll(/:\w+/g, NOWHERE)}`;
      expect([route, yield* connect(url, bearer)]).toEqual([route, undefined]);
    }
  }),
);

it.live("answers about a thread or a project out of reach as about one that never was", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const before = yield* stateOf(secret.id);
    const [there, nowhere] = [
      requestsAbout(secret.id, secret.projectId),
      requestsAbout(ThreadId.make(NOWHERE), ProjectId.make(NOWHERE)),
    ];
    // The others are about no thread and no project.
    for (const [tag, payload] of Object.entries(there).filter(([, asked]) => asked !== null)) {
      const answer = yield* ask(bearer, tag, payload);
      expect(answer).not.toContain("lighthouse nobody");
      expect([tag, answer.replaceAll(secret.id, NOWHERE).replaceAll(secret.projectId, NOWHERE)]).toEqual([
        tag,
        yield* ask(bearer, tag, nowhere[tag]),
      ]);
    }
    expect(yield* stateOf(secret.id)).toEqual(before);
  }),
);
it.live("finds only what is in reach, and not by the name of what is above it", () =>
  Effect.gen(function* () {
    const rpcs = yield* client((yield* within(pier.id)).bearer);
    const find = Effect.fnUntraced(function* (words: string, projectIds?: ReadonlyArray<ProjectId>) {
      return (yield* rpcs["search.find"]({ words, ...(projectIds === undefined ? {} : { projectIds }) })).threads.map(
        ({ threadId }) => threadId,
      );
    });
    expect(yield* find("lighthouse")).toEqual([below.id]);
    expect(yield* find("lighthouse", [secret.projectId, below.projectId])).toEqual([below.id]);
    expect(yield* find("Pier")).toEqual([below.id]);
    expect(yield* find("Harbour")).toEqual([]);
    expect(yield* find("Vault")).toEqual([]);
  }),
);

it.live("ends a stream of a thread that is moved out of reach, and tells that it is gone", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const moving = yield* project("Barge", harbour.id);
    const aboard = yield* thread(moving, "aboard");
    const seen = yield* inBrowser(
      Effect.gen(function* () {
        const rpcs = yield* browser(bearer, server);
        const [isFollowing, isWatching] = [yield* Latch.make(), yield* Latch.make()];
        const following = yield* rpcs["threads.events"]({ threadId: aboard.id, after: null }).pipe(
          Stream.tap(() => isFollowing.open),
          Stream.runDrain,
          Effect.flip,
          Effect.forkChild,
        );
        const told: Array<News> = [];
        yield* rpcs["changes.watch"]().pipe(
          Stream.tap(() => isWatching.open),
          Stream.drop(1),
          Stream.runForEach((all) => Effect.sync(() => told.push(...all))),
          Effect.forkChild,
        );
        yield* Effect.andThen(isFollowing.await, isWatching.await);
        yield* Effect.orDie(owner["projects.move"]({ projectId: moving.id, parentId: vault.id }));
        const end = yield* Fiber.join(following);
        yield* Effect.succeed(told).pipe(
          waitUntil("both lists to be told", (all) => all.includes("projects") && all.includes("threads")),
        );
        return {
          end,
          listed: (yield* rpcs["threads.list"]()).some(({ id }) => id === aboard.id),
          again: yield* Effect.flip(rpcs["threads.send"]({ threadId: aboard.id, message: message("still there?") })),
        };
      }),
    );
    expect(seen.end).toMatchObject({ _tag: "NotFound", entity: "Thread" });
    expect(seen.listed).toBe(false);
    expect(seen.again).toMatchObject({ _tag: "NotFound", entity: "Thread" });
  }),
);

const renaming = (threadId: ThreadId, title: string) => Effect.orDie(owner["threads.update"]({ threadId, title }));
it.live("goes by other limits from the next request on, and ends what it follows that is out of reach then", () =>
  Effect.gen(function* () {
    const { bearer, path } = yield* within(harbour.id);
    const change = (limits: unknown, headers: Record<string, string> = session) =>
      Effect.map(server.request(`PUT ${path}/limits`, { headers, body: { limits } }), ({ status }) => status);
    const seen = yield* inBrowser(
      Effect.gen(function* () {
        const rpcs = yield* browser(bearer, server);
        const isFollowing = yield* Latch.make();
        const following = yield* rpcs["threads.events"]({ threadId: mine.id, after: null }).pipe(
          Stream.tap(() => isFollowing.open),
          Stream.runDrain,
          Effect.flip,
          Effect.forkChild,
        );
        yield* isFollowing.await;
        const changed = yield* change([{ level: "read", reach: { _tag: "Projects", projectIds: [vault.id] } }]);
        return {
          changed,
          end: yield* Fiber.join(following),
          // Over the connection that was there before.
          listed: (yield* rpcs["threads.list"]()).map(({ id }) => id),
          refused: yield* refusalOf(rpcs["threads.stop"]({ threadId: secret.id })),
        };
      }),
    );
    expect(seen.changed).toBeLessThan(300);
    expect(seen.end).toMatchObject({ _tag: "NotFound", entity: "Thread" });
    expect(seen.listed).toContain(secret.id);
    expect(seen.listed).not.toContain(mine.id);
    expect(seen.refused).toContain(REFUSED);
    // Nobody widens their own, and there are none for nothing.
    const everywhere = [{ level: "full", reach: { _tag: "Everywhere" } }];
    expect(yield* change(everywhere, bearer)).toBe(403);
    expect(yield* change([])).toBe(400);
    expect(yield* ask(bearer, "threads.list")).not.toContain(mine.id);
    yield* server.request(`DELETE ${path}`, { headers: session });
    expect(yield* change(everywhere)).toBe(409);
  }),
);

/** Has something open over a POST and over a WebSocket, does this, and waits until both are closed. */
const closesBy = <E>(bearer: Record<string, string>, change: Effect.Effect<unknown, E>) =>
  Effect.gen(function* () {
    const response = yield* Effect.promise(() =>
      fetch(`http://${server.host}/api/rpc`, {
        method: "POST",
        headers: bearer,
        body: JSON.stringify({ tag: "threads.events", payload: { threadId: mine.id, after: null } }),
      }),
    );
    const reader = response.body?.getReader();
    yield* Effect.promise(() => Promise.resolve(reader?.read()));
    const over = Effect.fnUntraced(function* () {
      let isDone = false;
      while (!isDone) {
        isDone = (yield* Effect.promise(() => Promise.resolve(reader?.read())))?.done ?? true;
      }
      return isDone;
    });
    const socket = yield* connect(`ws://${server.host}/api/rpc`, bearer);
    expect(socket).toBeDefined();
    const closed = yield* Effect.forkChild(
      Effect.callback<boolean>((resume) => {
        socket?.addEventListener("close", () => {
          resume(Effect.succeed(true));
        });
      }),
      { startImmediately: true },
    );
    const at = Date.now();
    yield* change;
    expect(yield* Effect.all([over(), Fiber.join(closed)], { concurrency: "unbounded" })).toEqual([true, true]);
    // It looks again by itself after a minute, so it was told.
    expect(Date.now() - at).toBeLessThan(30_000);
  });

it.live("closes what an access has open when it is removed, over a POST and a WebSocket", () =>
  Effect.gen(function* () {
    const { bearer, path } = yield* within(harbour.id, "read");
    yield* closesBy(bearer, server.request(`DELETE ${path}`, { headers: session }));
    expect(yield* server.statusOf("threads.list", bearer)).toBe(401);
  }),
);

it.live("refuses an access that is turned off, closes what it has open, and has it back as it was", () =>
  Effect.gen(function* () {
    const { bearer, id, name } = yield* within(harbour.id, "read");
    const before = yield* ask(bearer, "threads.list");
    expect(before).toContain(mine.id);
    yield* closesBy(bearer, turnAccess(id, true));
    const refused = yield* server.request("POST /api/rpc", { headers: bearer, body: { tag: "threads.list" } });
    // Not 401, or a program would sign in anew.
    expect(refused).toMatchObject({ status: 503, text: `${name} is turned off in Settings.` });
    expect(yield* connect(`ws://${server.host}/api/rpc`, bearer)).toBeUndefined();
    yield* turnAccess(id, false);
    expect(yield* ask(bearer, "threads.list")).toBe(before);
  }),
);

it.live("lets only a person turn an access off or on, and forgets that with the access", () =>
  Effect.gen(function* () {
    const [all, other] = [yield* token(null), yield* token(null)];
    yield* turnAccess(other.id, true);
    expect(yield* server.statusOf("threads.list", other.bearer)).toBe(503);
    const row = { page: ACCESSES, row: other.id };
    const scripted = yield* client(all.bearer);
    expect(yield* Effect.flip(scripted["turnedOff.set"]({ ...row, isOff: false }))).toMatchObject({
      _tag: "SessionNeeded",
    });
    expect(yield* server.statusOf("threads.list", other.bearer)).toBe(503);
    yield* server.request(`DELETE ${other.path}`, { headers: session });
    expect(yield* server.statusOf("threads.list", other.bearer)).toBe(401);
    expect(yield* owner["turnedOff.list"]()).not.toContainEqual(row);
  }),
);

it.live("refuses a restart by token, and tells the owner when there is no launcher", () =>
  Effect.gen(function* () {
    const scripted = yield* client((yield* token(null)).bearer);
    for (const mode of ["soft", "hard"] as const) {
      const asked = { server: "this one", mode };
      expect(yield* Effect.flip(scripted["updates.restart"](asked))).toMatchObject({ _tag: "SessionNeeded" });
      expect(yield* Effect.flip(owner["updates.restart"](asked))).toMatchObject({
        _tag: "Rejected",
        reason: { _tag: "Unavailable" },
      });
    }
  }),
);

it.live("lets only a person take the limit of an access off a turn", () =>
  Effect.gen(function* () {
    const [all, other] = [yield* token(null), yield* token(null)];
    const asked = { threadId: mine.id, askerId: TokenId.make(other.id), isLifted: true };
    const scripted = yield* client(all.bearer);
    expect(yield* Effect.flip(scripted["threads.lift"](asked))).toMatchObject({ _tag: "SessionNeeded" });
    // It has no hand in it.
    expect(yield* Effect.flip(owner["threads.lift"](asked))).toMatchObject({
      _tag: "Rejected",
      reason: { _tag: "Invalid" },
    });
  }),
);

it.live("has only a person say what others may ask for, and nobody take a place that is gone for everywhere", () =>
  Effect.gen(function* () {
    const one = {
      id: MayAskId.make(crypto.randomUUID()),
      words: "a deploy to staging",
      whom: {
        _tag: "Accounts",
        name: "Anna",
        accounts: [{ service: "quay", place: "harbour", id: "7", name: "Anna K" }],
      } as const,
      projectId: mine.projectId,
    };
    const scripted = yield* client((yield* token(null)).bearer);
    expect(yield* Effect.flip(scripted["requests.letAsk"](one))).toMatchObject({ _tag: "SessionNeeded" });
    const gone = { ...one, projectId: ProjectId.make("no project") };
    expect(yield* Effect.flip(owner["requests.letAsk"](gone))).toMatchObject({ _tag: "NotFound" });
    expect(yield* owner["requests.mayAsk"]()).toEqual([]);
    yield* owner["requests.letAsk"](one);
    yield* owner["requests.letAsk"]({ ...one, words: "a deploy to production" });
    const kept = yield* owner["requests.mayAsk"]();
    // Names change, and are not what it goes by.
    expect(kept).toMatchObject([{ words: "a deploy to production", projectId: mine.projectId, used: 0 }]);
    expect(kept[0]?.accounts).toEqual([{ service: "quay", place: "harbour", id: "7" }]);
    expect(yield* Effect.flip(scripted["requests.endMayAsk"]({ id: one.id }))).toMatchObject({ _tag: "SessionNeeded" });
    yield* owner["requests.endMayAsk"]({ id: one.id });
    expect(yield* owner["requests.mayAsk"]()).toEqual([]);
    const given = { tag: Tag.make("work"), name: "Anna", accounts: [{ service: "quay", place: "harbour", id: "7" }] };
    expect(yield* Effect.flip(scripted["requests.giveTag"](given))).toMatchObject({ _tag: "SessionNeeded" });
    yield* owner["requests.giveTag"](given);
    expect(yield* Effect.flip(scripted["requests.takeTag"](given))).toMatchObject({ _tag: "SessionNeeded" });
    expect(yield* owner["requests.tagged"]()).toEqual([{ tag: "work", name: "Anna", who: given.accounts[0] }]);
    yield* owner["requests.takeTag"](given);
    expect(yield* owner["requests.tagged"]()).toEqual([]);
  }),
);

it.live("takes a level for the person's own choice only from themselves, and not from an access to everything", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token(null);
    const scripted = yield* client(bearer);
    const { id } = yield* thread(harbour, "chosen");
    const chosen = yield* owner["threads.update"]({ threadId: id, level: "full" });
    const given = yield* scripted["threads.update"]({ threadId: id, level: "full" });
    expect([chosen, given].map(({ level, levelChosenAt }) => [level, levelChosenAt !== undefined])).toEqual([
      ["full", true],
      ["full", false],
    ]);
    const place = { projectId: harbour.id };
    const wanted = {
      place,
      model: ModelId.make("demo/echo"),
      effort: null,
      level: "full",
      message: { text: "Go", attachmentIds: [] },
    } as const;
    const [own, theirs] = [
      yield* owner["threads.start"]({ ...wanted, newId: crypto.randomUUID() }),
      yield* scripted["threads.start"]({ ...wanted, newId: crypto.randomUUID() }),
    ];
    expect([own, theirs].map(({ levelChosenAt }) => levelChosenAt !== undefined)).toEqual([true, false]);
  }),
);

it.live("sends text and nothing beside it, and starts threads only in projects that there are", () =>
  Effect.gen(function* () {
    const rpcs = yield* client((yield* within(harbour.id)).bearer);
    const refused = yield* Effect.all([
      Effect.flip(
        rpcs["threads.send"]({
          threadId: mine.id,
          message: { ...message("use it"), attachmentIds: [AttachmentId.make("a")] },
        }),
      ),
      Effect.flip(
        rpcs["threads.start"]({
          place: { parentId: null, environmentIds: [] },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: message("begin"),
        }),
      ),
    ]);
    expect(refused).toMatchObject([{ reason: { _tag: "Invalid" } }, { reason: { _tag: "Invalid" } }]);
    const asAgent = rpcs["threads.start"]({
      place: { projectId: harbour.id },
      model: ModelId.make("demo/echo"),
      effort: null,
      agentId: AgentId.make(crypto.randomUUID()),
      message: message("begin"),
    });
    expect(yield* Effect.flip(asAgent)).toMatchObject({ detail: "Only the person chooses an agent for a thread." });
    const { bearer } = yield* within(harbour.id);
    const send = (more: object) =>
      ask(bearer, "threads.send", { threadId: mine.id, message: { ...message("use it"), ...more } });
    expect(yield* send({ credentials: [{ _tag: "Stored", ref: "loft/x" }] })).toContain(
      "can send text, and nothing beside",
    );
    // Neither what it could not read, nor anything else: who hands words on speaks for them.
    const quoting = [secret.id, below.id].map((threadId) => quote({ ...FIRST_WORDS, threadId })).join("\n");
    const notes = yield* thread(harbour, "Notes");
    yield* rpcs["threads.send"]({ threadId: notes.id, message: message(quoting) });
    const sent = yield* Effect.map(owner["threads.turns"]({ threadId: notes.id, before: 1000 }), ({ turns }) =>
      turns.flatMap(({ items }) => items).find(({ content }) => content._tag === "User" && content.text === quoting),
    ).pipe(waitUntil("the message of the access", (item) => item !== undefined));
    expect(sent.content).not.toHaveProperty("citations");
    const begun = yield* rpcs["threads.start"]({
      place: { projectId: mine.projectId },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: message("Look at the tide"),
    });
    expect(begun).toMatchObject({ projectId: mine.projectId, title: "Look at the tide" });
  }),
);

const statusOfMaking = Effect.fnUntraced(function* (limits: unknown) {
  return (yield* server.request("POST /api/auth/tokens", {
    headers: session,
    body: { name: "forgotten", days: null, ...(limits === undefined ? {} : { limits }) },
  })).status;
});

const rename = (threadId: ThreadId, title: string) => owner["threads.update"]({ threadId, title });
/** The last message there that quotes something. */
const quotingIn = (threadId: ThreadId) =>
  Effect.map(owner["threads.turns"]({ threadId, before: 1000 }), ({ turns }) =>
    turns
      .flatMap(({ items }) => items)
      .findLast(({ content }) => content._tag === "User" && content.citations !== undefined),
  ).pipe(waitUntil(`a quotation in thread ${threadId}`, (item) => item !== undefined));

/** Hands all of a message on, as a person does. */
const forward = (from: ThreadId, position: number, to: ThreadId) =>
  Effect.gen(function* () {
    const said = yield* owner["references.find"]({
      threadId: from,
      place: { _tag: "Text", position },
      path: "/text",
    });
    yield* owner["threads.send"]({ threadId: to, message: message(quote(said)) });
    return (yield* quotingIn(to)).position;
  });

it.live("reads words that were handed on into a thread, and nothing of the way that they came", () =>
  Effect.gen(function* () {
    const [first, second] = [yield* thread(vault, "The code is seven"), yield* thread(vault, "Notes")];
    yield* rename(first.id, "Plans of the vault");
    yield* rename(second.id, "Minutes of the vault");
    const middle = yield* forward(first.id, 1, second.id);
    const position = yield* forward(second.id, middle, mine.id);

    const { bearer } = yield* within(harbour.id, "read");
    const cited = { threadId: mine.id, position, path: "/citations/0/words", start: 0, end: 8 };
    const asked: ReadonlyArray<readonly [string, unknown]> = [
      ["threads.turns", { threadId: mine.id, before: 1000 }],
      ["threads.events", { threadId: mine.id, after: null }],
      ["references.read", cited],
    ];
    for (const [tag, payload] of asked) {
      const all = yield* answerTo(session, tag, payload);
      expect([tag, all]).toEqual([tag, expect.stringContaining("Plans of the vault")]);
      const some = yield* answerTo(bearer, tag, payload);
      expect([tag, some]).toEqual([tag, expect.stringContaining("The code")]);
      expect([tag, some]).toEqual([tag, expect.not.stringMatching(/(?:Plans|Minutes) of the vault/)]);
    }
    const way = { threadId: mine.id, position, path: "/citations/0/way" };
    expect(yield* ask(bearer, "threads.content", way)).toContain("NotFound");
  }),
);

it.live("makes no token whose limits are not said, or are for nothing", () =>
  Effect.gen(function* () {
    expect(yield* statusOfMaking(undefined)).toBe(400);
    expect(yield* statusOfMaking([])).toBe(400);
    expect(yield* statusOfMaking([{ level: "read", reach: { _tag: "Projects", projectIds: [] } }])).toBe(400);
    expect(yield* statusOfMaking([{ level: "approve", reach: { _tag: "Everywhere" } }])).toBe(400);
    expect(yield* statusOfMaking([{ level: "read", reach: { _tag: "Everywhere" } }])).toBe(200);
  }),
);

it.live("is unknown to a version from before limits, which looks for a token where those without are", () =>
  Effect.gen(function* () {
    const { name } = yield* within(harbour.id);
    const all = yield* token(null);
    const known = yield* machine.sql((sql) => sql`SELECT name FROM api_tokens WHERE name IN (${name}, ${all.name})`);
    expect(known).toEqual([{ name: all.name }]);
  }),
);

it.live("lets nobody in by a token whose limits cannot be read", () =>
  Effect.gen(function* () {
    const { bearer, name } = yield* within(harbour.id);
    expect(yield* server.statusOf("threads.list", bearer)).toBe(200);
    yield* machine.sql((sql) => sql`UPDATE limited_tokens SET limits = '[{"level":"read"}]' WHERE name = ${name}`);
    expect(yield* server.statusOf("threads.list", bearer)).not.toBe(200);
    yield* machine.sql((sql) => sql`DELETE FROM limited_tokens WHERE name = ${name}`);
  }),
);

const make = Effect.fnUntraced(function* (name: string, limits: unknown) {
  return (yield* server.request("POST /api/auth/tokens", { headers: session, body: { name, limits, days: null } }))
    .status;
});
it.live("gives no two accesses one name, as messages say by it who wrote them", () =>
  Effect.gen(function* () {
    const { name } = yield* token(null);
    const limits = [{ level: "ask", reach: { _tag: "Everywhere" } }];
    for (const same of [name, name.toUpperCase(), `  ${name} `, name.replace(" ", "  ")]) {
      expect([same, yield* make(same, limits)]).toEqual([same, 409]);
    }
    // Nor one that has something in it that nobody sees.
    for (const alike of [`${name}\u200B`, `\u202E${name}`, `${name}\u00AD`]) {
      expect([alike, yield* make(alike, limits)]).toEqual([alike, 409]);
    }
    // Nor to two that are made at the same moment.
    const both = yield* Effect.all([make("Same", limits), make("Same", null)], { concurrency: "unbounded" });
    expect(both.toSorted((one, other) => one - other)).toEqual([200, 409]);
  }),
);

it.live("does not name a project above its reach in what it is refused, and offers no models that it cannot use", () =>
  Effect.gen(function* () {
    const above = yield* owner["projects.create"]({
      parentId: null,
      name: "Covert operation",
      settings: { providers: { demo: false } },
    });
    const under = yield* project("Pier", above.id);
    const { bearer } = yield* within(under.id);
    const refused = yield* ask(bearer, "threads.start", {
      place: { projectId: under.id },
      model: "demo/echo",
      effort: null,
      message: message("begin"),
    });
    expect(refused).toContain("Failure");
    expect(refused).not.toContain("Covert operation");
    expect(yield* ask(bearer, "providers.models")).not.toContain("demo/echo");
    expect(yield* ask((yield* within(harbour.id)).bearer, "providers.models")).toContain("demo/echo");
  }),
);

it.live("names nothing out of reach that a message links to, nor finds it by that name", () =>
  Effect.gen(function* () {
    const { id } = yield* thread(
      harbour,
      `Go on as in ${renderMention({ kind: "thread", id: secret.id, label: "the narwhal plans" })} of ${renderMention({ kind: "project", id: vault.id, label: "Narwhal vault" })}. ${"The tide comes in. ".repeat(300)}`,
    );
    // It is called as its first message begins, and that is its own name.
    yield* renaming(id, "Tides");
    const { bearer } = yield* within(harbour.id, "read");
    const text = { threadId: id, position: 1, path: "/text" };
    expect(yield* ask(session, "threads.content", text)).toContain(secret.id);
    const told = yield* ask(bearer, "threads.content", text);
    expect(told).toContain("Go on as in");
    const place = { _tag: "Text", position: 1 };
    const selected = { threadId: id, place, path: "/text", words: "Go on as in" };
    const fragment = { ...text, start: 0, end: 60 };
    const found = yield* ask(bearer, "search.find", { words: "go tide" });
    expect(found).toContain("Go on as in");
    const passage = yield* ask(bearer, "references.read", fragment);
    expect(passage).toContain("Go on as in");
    // The demo says all that again in its answer.
    const answered = yield* ask(bearer, "threads.content", { ...text, position: 2 });
    expect(answered).toMatch(/You said: \**Go on as in/);
    for (const answer of [told, found, passage, answered, yield* ask(bearer, "references.find", selected)]) {
      expect(answer).not.toMatch(/narwhal/i);
      expect(answer).not.toContain(secret.id);
      expect(answer).not.toContain(vault.id);
    }
    // The person finds it by that name.
    expect(yield* ask(session, "search.find", { words: "narwhal" })).toContain(id);
    expect(yield* ask(bearer, "search.find", { words: "narwhal" })).not.toContain(id);
    const inThread = { threadId: id, words: "narwhal" };
    expect(yield* ask(session, "search.inThread", inThread)).toContain("place");
    expect(yield* ask(bearer, "search.inThread", inThread)).not.toContain("place");
    expect(yield* ask(bearer, "search.inThread", { ...inThread, words: "Go on as in" })).toContain("place");
  }),
);

it.live("finds what programs wrote, and says nothing of who had a hand in a turn, wherever it is asked", () =>
  Effect.gen(function* () {
    const { id } = yield* thread(harbour, "Begin");
    const { bearer, id: access, name } = yield* within(harbour.id);
    yield* ask(bearer, "threads.send", { threadId: id, message: message("a bollard is loose") });
    const page = { threadId: id, before: 1000 };
    const all = yield* ask(session, "threads.turns", page).pipe(
      waitUntil("the turn that the program began", (text) => text.includes('"askedBy"')),
    );
    expect(all).toContain(name);
    // For the person, with where that access is.
    expect(all).toContain(`"row":"${access}"`);
    const asked: ReadonlyArray<readonly [string, unknown]> = [
      ["threads.turns", page],
      ["threads.events", { threadId: id, after: null }],
    ];
    for (const [tag, payload] of asked) {
      const some = yield* answerTo(bearer, tag, payload);
      expect([tag, some]).toEqual([tag, expect.stringContaining("bollard")]);
      expect([tag, some]).toEqual([tag, expect.not.stringMatching(/"askedBy"|"places"/)]);
    }
    expect(yield* ask(bearer, "search.find", { words: "bollard" })).toContain(id);
  }),
);

it.live("tells of calls only which they were, wherever it is asked", () =>
  Effect.gen(function* () {
    const { id } = yield* thread(harbour, '! list_schedules {"note":"barnacle"}');
    const { bearer } = yield* within(harbour.id, "read");
    const asked: ReadonlyArray<readonly [string, unknown]> = [
      ["threads.turns", { threadId: id, before: 1000 }],
      ["threads.events", { threadId: id, after: null }],
    ];
    const positions = Array.from({ length: 20 }, (_, index) => index + 1);
    const all = yield* ask(session, "threads.heads", { threadId: id, positions });
    expect(all).toContain("Nothing is scheduled");
    for (const [tag, payload] of asked) {
      const some = yield* answerTo(bearer, tag, payload);
      expect([tag, some]).toEqual([tag, expect.stringContaining("list_schedules")]);
      // The person's own words are told, and stand there once.
      expect([tag, some.split("barnacle").length - 1]).toEqual([tag, 1]);
      expect([tag, some]).toEqual([tag, expect.not.stringContaining("Nothing is scheduled")]);
    }
    expect(yield* ask(session, "search.inThread", { threadId: id, words: "Nothing is scheduled" })).toContain("place");
    expect(yield* ask(bearer, "search.inThread", { threadId: id, words: "Nothing is scheduled" })).not.toContain(
      "place",
    );
  }),
);

it.live("writes and starts once for the same request, however often it comes", () =>
  Effect.gen(function* () {
    const rpcs = yield* client((yield* within(harbour.id)).bearer);
    const text = `Once ${crypto.randomUUID()}`;
    const sending = { threadId: mine.id, message: message(text), newId: crypto.randomUUID() };
    yield* rpcs["threads.send"](sending);
    yield* rpcs["threads.send"](sending);
    const starting = {
      place: { projectId: mine.projectId },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: message("Begin once"),
      newId: crypto.randomUUID(),
    };
    const [one, other] = [yield* rpcs["threads.start"](starting), yield* rpcs["threads.start"](starting)];
    expect([one.id, other.id]).toEqual([starting.newId, starting.newId]);
    const written = yield* machine.sql(
      (sql) => sql`SELECT 1 FROM thread_inbox WHERE thread_id = ${mine.id} AND message->>'text' = ${text}`,
    );
    expect(written).toHaveLength(1);
  }),
);

it.live("takes no more than a program has to say", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const send = (length: number) =>
      ask(bearer, "threads.send", { threadId: mine.id, message: message("x".repeat(length)) });
    expect(yield* send(100_001)).toContain("100000 characters at most");
    const body = { tag: "threads.send", payload: { threadId: mine.id, message: message("x".repeat(2_000_000)) } };
    const { status } = yield* server.request("POST /api/rpc", { headers: bearer, body });
    expect(status).not.toBe(200);
  }),
);
