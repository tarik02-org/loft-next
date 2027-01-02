// @module-tag database
import * as Domain from "@loft/domain/Auth";
import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { renderMention } from "@loft/domain/Mention";
import { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { ALL_ZONES } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { makeCollector } from "./support/fakes/otlpCollector.ts";
import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { call } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";

// A whole Loft, as what is looked at is all that it sends, stores, logs and traces.

const VALUES = { admin: "harbour-Admin/42+x", token: "harbour-Token/43+y", other: "harbour-Other/44+z" };
const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const machine = await forFile(makeMachine);
const collector = await forFile(makeCollector);
const server = await forFile(machine.start({ OTEL_EXPORTER_OTLP_ENDPOINT: `${collector.url}/` }));
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const signedIn = Effect.map(signIn(server), (answer) => ({ cookie: cookieOf(answer) }));

/** All that came over the WebSocket, as it came. */
const frames: Array<string> = [];
const app = Effect.fnUntraced(function* (headers: Record<string, string>) {
  const protocol = yield* RpcClient.makeProtocolSocket().pipe(
    Effect.provide(
      Layer.merge(
        Layer.provide(
          Socket.layerWebSocket(`ws://${server.host}/api/rpc`),
          Layer.succeed(Socket.WebSocketConstructor, (url) => {
            const socket = new WebSocket(url, { headers });
            socket.addEventListener("message", ({ data }) => {
              frames.push(typeof data === "string" ? data : Buffer.from(data).toString());
            });
            return socket;
          }),
        ),
        RpcSerialization.layerJson,
      ),
    ),
  );
  return yield* RpcClient.make(LoftRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));
});
type App = Effect.Success<ReturnType<typeof app>>;

const create = (loft: App, name: string, value: NewValue, login?: LoginSaid) =>
  loft["credentials.create"]({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: "",
    zones: ALL_ZONES,
    value,
    ...(login === undefined ? {} : { login }),
  });
const showing = (...refs: ReadonlyArray<CredentialRef>) =>
  call("show_credentials", { credentials: refs.map((name) => ({ name, note: "For the pier" })) });

/** Has the agent of a new thread do it, and answers with its items once it rests. */
const does = Effect.fnUntraced(function* (loft: App, text: string) {
  const { id } = yield* loft["threads.start"]({
    place: { parentId: null, environmentIds: [] },
    model: ModelId.make("demo/echo"),
    effort: null,
    message: { text, attachmentIds: [] },
  });
  return { id, items: yield* itemsOf(loft, id) };
});
const itemsOf = (loft: App, threadId: ThreadId) =>
  loft["threads.events"]({ threadId, after: null }).pipe(
    Stream.takeUntil((event) => event._tag === "State" && event.state !== "running"),
    Stream.runCollect,
    waitFor("the agent to rest"),
    Effect.map((events) =>
      events.flatMap((event) => (event._tag === "Turns" ? event.turns.flatMap(({ items }) => items) : [])),
    ),
  );
const cardIn = (items: Effect.Success<ReturnType<typeof itemsOf>>) =>
  Effect.fromNullishOr(
    items.flatMap(({ content }) => (content._tag === "ToolResult" ? (content.cards ?? []) : [])).at(-1),
  );

const Taken = Schema.fromJsonString(
  Schema.Struct({ value: Schema.String, pass: Schema.optionalKey(Schema.Struct({ pass: Schema.String })) }),
);
const decodeTaken = Schema.decodeUnknownSync(Taken);
const decodeToken = Schema.decodeEffect(Schema.fromJsonString(Domain.CreatedToken));
const byPassword: Domain.Proof = { _tag: "Password", password: PASSWORD };
const takeOut = Effect.fnUntraced(function* (headers: Record<string, string>, body: Record<string, unknown>) {
  const { status, text } = yield* server.request("POST /api/auth/credential-value", {
    headers,
    body: { what: "value", proof: byPassword, ...body },
  });
  return { status, ...(status === 200 ? decodeTaken(text) : {}) };
});

it.live("shows several on a card, whose values come by a request alone and are found nowhere else", () =>
  Effect.gen(function* () {
    const headers = yield* signedIn;
    const loft = yield* app(headers);
    const admin = yield* create(
      loft,
      "forge-admin",
      { _tag: "Login", username: "mira", password: VALUES.admin },
      { sites: [], code: SEED },
    );
    const token = yield* create(loft, "forge-token", { _tag: "Secret", value: VALUES.token });
    const key = yield* create(loft, "forge-key", { _tag: "NewSsh" });

    const { items } = yield* does(loft, showing(admin, token, key));
    const card = yield* cardIn(items);
    expect(card.credentials).toEqual([
      { ref: admin, kind: "login", note: "For the pier" },
      { ref: token, kind: "secret", note: "For the pier" },
      { ref: key, kind: "ssh", note: "For the pier" },
    ]);
    const now = yield* loft["secrets.card"]({ id: card.id });
    expect(now).toEqual([
      { ref: admin, state: "here", hasValue: true, hasCode: true, username: "mira" },
      { ref: token, state: "here", hasValue: true, hasCode: false },
      { ref: key, state: "here", hasValue: false, hasCode: false, publicKey: expect.stringMatching(/^ssh-ed25519 /) },
    ]);

    // One proof does for the others on the card.
    const first = yield* takeOut(headers, { ref: admin, card: card.id });
    const pass = { _tag: "Pass", pass: first.pass?.pass ?? "" };
    const second = yield* takeOut(headers, { ref: token, card: card.id, proof: pass });
    const code = yield* takeOut(headers, { ref: admin, card: card.id, what: "code", proof: pass });
    expect([first.value, second.value]).toEqual([VALUES.admin, VALUES.token]);
    expect([code.value?.length, second.pass, code.pass]).toEqual([6, undefined, undefined]);
    const { secrets } = yield* loft["secrets.list"]();
    expect(secrets.find(({ ref }) => ref === token)?.uses).toMatchObject([{ by: "copied", at: "card", count: 1 }]);
    yield* itemsOf(loft, (yield* does(loft, "Did they look?")).id);

    // Traces are sent a while after: all three times that a value was taken out have to be among them.
    yield* Effect.sync(() => collector.spans.filter(({ name }) => name === "takeOut").length).pipe(
      waitUntil("the traces of what was taken out", (count) => count >= 3),
    );
    const tables = yield* machine.sql((sql) =>
      Effect.provideService(Effect.forEach([VALUES.admin, VALUES.token, SEED], tablesWith), SqlClient.SqlClient, sql),
    );
    const told = [...frames, ...server.logged, collector.everything()].join("\n");
    // What is looked through has the names, so it would have the values too.
    expect(frames.join("\n")).toContain("forge-admin");
    expect(collector.everything()).toContain("show_credentials");
    expect(tables).toEqual([[], [], []]);
    expect([VALUES.admin, VALUES.token, SEED, PASSWORD, pass.pass].filter((one) => told.includes(one))).toEqual([]);
  }),
);

it.live("has a pass do for its card and its session alone, and for nothing that is not on the card", () =>
  Effect.gen(function* () {
    const [headers, elsewhere] = [yield* signedIn, yield* signedIn];
    const loft = yield* app(headers);
    const one = yield* create(loft, "one", { _tag: "Secret", value: VALUES.token });
    const other = yield* create(loft, "other", { _tag: "Secret", value: VALUES.other });
    const [card, another] = [
      yield* cardIn((yield* does(loft, showing(one))).items),
      yield* cardIn((yield* does(loft, showing(one))).items),
    ];
    const { pass } = yield* takeOut(headers, { ref: one, card: card.id });
    const proof = { _tag: "Pass", pass: pass?.pass };
    const statuses = [
      yield* takeOut(headers, { ref: one, card: card.id, proof }),
      yield* takeOut(headers, { ref: one, card: another.id, proof }),
      yield* takeOut(elsewhere, { ref: one, card: card.id, proof }),
      yield* takeOut(headers, { ref: one, proof }),
      yield* takeOut(headers, { ref: other, card: card.id, proof }),
      yield* takeOut(headers, { ref: other, card: card.id }),
      yield* takeOut(headers, { ref: one, card: crypto.randomUUID() }),
      yield* takeOut(headers, { ref: one, card: "none" }),
    ].map(({ status }) => status);
    expect(statuses).toEqual([200, 403, 403, 403, 404, 404, 404, 404]);
  }),
);

it.live("says of one that was changed or deleted since, and never gives another one of its name", () =>
  Effect.gen(function* () {
    const headers = yield* signedIn;
    const loft = yield* app(headers);
    const ref = yield* create(loft, "comes-and-goes", { _tag: "Secret", value: VALUES.token });
    const { id: threadId, items } = yield* does(loft, showing(ref));
    const { id } = yield* cardIn(items);
    const look = Effect.map(loft["secrets.card"]({ id }), ([now]) => now);
    const before = yield* look;
    yield* loft["credentials.update"]({ ref, description: "Other words", zones: ALL_ZONES });
    const described = yield* look;
    yield* loft["credentials.update"]({
      ref,
      description: "",
      zones: ALL_ZONES,
      value: { _tag: "Secret", value: VALUES.admin },
    });
    const changed = yield* look;
    expect([before?.changedAt, described?.changedAt]).toEqual([undefined, undefined]);
    expect(changed).toMatchObject({ state: "here", changedAt: expect.any(Number) });
    expect((yield* takeOut(headers, { ref, card: id })).value).toBe(VALUES.admin);

    yield* loft["credentials.remove"]({ ref });
    const gone = { ref, state: "gone", hasValue: false, hasCode: false };
    expect(yield* look).toEqual(gone);
    yield* create(loft, "comes-and-goes", { _tag: "Secret", value: VALUES.other });
    expect(yield* look).toEqual(gone);
    expect((yield* takeOut(headers, { ref, card: id })).status).toBe(404);

    // A message that hands on what the card came with has none.
    const at = items.find(({ content }) => content._tag === "ToolResult" && content.cards !== undefined)?.position ?? 0;
    const text = renderMention({ kind: "message", id: `${threadId}/${at}/text/0-4`, label: "See this", comment: "" });
    const other = yield* does(loft, "Another thread");
    yield* loft["threads.send"]({ threadId: other.id, message: { text, attachmentIds: [] } });
    const handedOn = (yield* itemsOf(loft, other.id)).map(({ content }) => content);
    expect(handedOn.some((content) => content._tag === "User" && content.citations?.length === 1)).toBe(true);
    expect(JSON.stringify(handedOn)).not.toContain(id);

    // A fork shows the same card.
    const fork = yield* loft["threads.fork"]({ threadId });
    expect((yield* cardIn(yield* itemsOf(loft, fork.id))).id).toBe(id);
  }),
);

it.live("tells a program with an API token neither how they are nor a value", () =>
  Effect.gen(function* () {
    const headers = yield* signedIn;
    const loft = yield* app(headers);
    const ref = yield* create(loft, "for-people", { _tag: "Login", username: "mira", password: VALUES.admin });
    const { id } = yield* cardIn((yield* does(loft, showing(ref))).items);
    const issued = yield* server.request("POST /api/auth/tokens", {
      headers,
      body: { name: "Program", limits: null, days: 1 },
    });
    const { secret } = yield* decodeToken(issued.text);
    const program = { authorization: `Bearer ${secret}` };
    const asked = yield* Effect.flip((yield* app(program))["secrets.card"]({ id }));
    expect(asked).toMatchObject({ _tag: "SessionNeeded" });
    expect((yield* takeOut(program, { ref, card: id })).status).toBe(403);
  }),
);
