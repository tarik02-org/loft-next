import { DATABASE_AWAY } from "@loft/domain/databaseAway";
import { SENT_AGAIN } from "@loft/domain/sentAgain";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import type { Protocol } from "effect/rpc/RpcClient";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded, RequestEncoded } from "effect/rpc/RpcMessage";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { sendingAgain } from "#/connection/sendingAgain.ts";

const LOST = new RpcClientError({ reason: new RpcClientDefect({ message: "lost", cause: undefined }) });
const CLIENT = 1;

/** The app on one side, and on the other a connection that a test takes away and gives back. */
const setting = Effect.gen(function* () {
  const there = yield* Latch.make(true);
  let isThere = true;
  /** What came over each connection. */
  const connections: Array<Array<RequestEncoded>> = [[]];
  const heard: Array<FromServerEncoded> = [];
  let listener: ((message: FromServerEncoded) => Effect.Effect<void>) | undefined;
  const tell = (message: FromServerEncoded) => Effect.suspend(() => listener?.(message) ?? Effect.void);
  const socket: Protocol["Service"] = {
    run: (_client, take) => {
      listener = take;
      return Effect.never;
    },
    send: (_client, message) =>
      Effect.suspend(() => {
        if (!isThere) {
          return Effect.fail(LOST);
        }
        if (message._tag === "Request") {
          connections.at(-1)?.push(message);
        }
        return Effect.void;
      }),
    supportsAck: true,
    supportsTransferables: false,
    codecFor: (schema) => schema,
  };
  const protocol = yield* sendingAgain(socket, there.await, SENT_AGAIN);
  yield* Effect.forkScoped(
    protocol.run(CLIENT, (message) => Effect.sync(() => void heard.push(message))),
    { startImmediately: true },
  );
  // Whatever follows from a step is done after it.
  const settle = Effect.repeat(Effect.yieldNow, { times: 20 });
  let ids = 0;
  return {
    connections,
    heard,
    ask: Effect.fnUntraced(function* (tag: string, payload: unknown = {}) {
      ids += 1;
      const id = String(ids);
      yield* Effect.ignore(protocol.send(CLIENT, { _tag: "Request", id, tag, payload, headers: [] }, undefined));
      yield* settle;
      return id;
    }),
    answer: (requestId: string, exit: Extract<FromServerEncoded, { readonly _tag: "Exit" }>["exit"]) =>
      Effect.suspend(() => tell({ _tag: "Exit", requestId, exit })),
    lose: Effect.gen(function* () {
      isThere = false;
      yield* there.close;
      yield* tell({ _tag: "ClientProtocolError", error: LOST });
      yield* settle;
    }),
    /** The connection stays, and these are lost, as when a plugin stops. */
    loseOnly: (requestIds: ReadonlyArray<string>) =>
      Effect.andThen(tell({ _tag: "ClientProtocolError", error: LOST, requestIds }), settle),
    comeBack: Effect.gen(function* () {
      isThere = true;
      connections.push([]);
      yield* there.open;
      yield* settle;
    }),
    settle,
  };
});
type Setting = Effect.Success<typeof setting>;

const DONE = { _tag: "Success", value: null } as const;
const failedWith = (tag: string) =>
  ({ _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: tag, entity: "Thing", id: "1" } }] }) as const;
const tagsIn = (requests: ReadonlyArray<RequestEncoded> | undefined) => requests?.map(({ tag }) => tag);

it.effect("sends what was not answered over the next connection, in its order and with what was asked meanwhile", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    const answered = yield* at.ask("threads.list");
    yield* at.answer(answered, DONE);
    const first = yield* at.ask("threads.send", { threadId: "t", message: { text: "one", attachmentIds: [] } });
    yield* at.ask("threads.update", { threadId: "t", title: "New" });
    yield* at.lose;
    yield* at.ask("threads.stop", { threadId: "t" });
    yield* at.comeBack;
    yield* at.answer(first, DONE);
    expect(connections.map(tagsIn)).toEqual([
      ["threads.list", "threads.send", "threads.update"],
      ["threads.send", "threads.update", "threads.stop"],
    ]);
    expect(heard.filter(({ _tag }) => _tag === "Exit")).toMatchObject([
      { exit: DONE },
      { requestId: first, exit: DONE },
    ]);
    // Nobody hears that it was lost.
    expect(heard.filter(({ _tag }) => _tag === "ClientProtocolError")).toMatchObject([{ requestIds: [] }]);
  }),
);

it.effect("gives what is made an identity, which stays the same", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections } = at;
    yield* at.ask("projects.create", { name: "Boats" });
    yield* at.ask("projects.create", { name: "Boats" });
    yield* at.ask("projects.pin", { projectIds: [] });
    yield* at.lose;
    yield* at.comeBack;
    const [before = [], after = []] = connections;
    expect(tagsIn(before)).toEqual(["projects.create", "projects.create", "projects.pin"]);
    expect(after).toEqual(before);
    const names = before.map(({ payload }) => (Object(payload) as { readonly newId?: string }).newId);
    const isId = expect.stringMatching(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
    expect(names).toEqual([isId, isId, undefined]);
    // Two presses are two projects.
    expect(names[1]).not.toBe(names[0]);
  }),
);

it.effect("takes it for done that something is not there any more, if that was asked before, and only then", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { heard } = at;
    yield* at.answer(yield* at.ask("mcp.remove", { name: "never-there" }), failedWith("NotFound"));
    const removed = yield* at.ask("mcp.remove", { name: "tracker" });
    const refused = yield* at.ask("zones.remove", { zoneId: "z" });
    const renamed = yield* at.ask("mcp.save", { name: "gone" });
    yield* at.lose;
    yield* at.comeBack;
    yield* at.answer(removed, failedWith("NotFound"));
    yield* at.answer(refused, failedWith("Rejected"));
    yield* at.answer(renamed, failedWith("NotFound"));
    const exits = heard.flatMap((message) => (message._tag === "Exit" ? [message.exit._tag] : []));
    expect(exits).toEqual(["Failure", "Success", "Failure", "Failure"]);
  }),
);

it.effect("tells who follows a stream at once, as they ask anew, and what it does not know of a plugin", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    yield* at.ask("threads.events", { threadId: "t", after: null });
    yield* at.ask("garden.plant", {});
    yield* at.ask("threads.list");
    yield* at.lose;
    yield* at.comeBack;
    expect(heard).toMatchObject([{ _tag: "ClientProtocolError", requestIds: ["1", "2"] }]);
    expect(tagsIn(connections[1])).toEqual(["threads.list"]);
  }),
);

it.effect("says after a while that something was not sent, and sends it no more", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    yield* at.ask("threads.goOn", { threadId: "t" });
    yield* at.lose;
    yield* TestClock.adjust("29 seconds");
    yield* at.settle;
    const early = heardOf(at).length;
    yield* TestClock.adjust("2 seconds");
    yield* at.settle;
    yield* at.comeBack;
    yield* at.ask("threads.list");
    expect(early).toBe(1);
    expect(heardOf({ heard })).toMatchObject([{ requestIds: [] }, { requestIds: ["1"] }]);
    expect(tagsIn(connections[1])).toEqual(["threads.list"]);
  }),
);
function heardOf({ heard }: Pick<Setting, "heard">) {
  return heard.filter(({ _tag }) => _tag === "ClientProtocolError");
}

it.effect("goes on over a third connection if the second one is lost as well", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections } = at;
    yield* at.ask("threads.start", {});
    yield* at.lose;
    yield* at.comeBack;
    yield* at.lose;
    yield* at.comeBack;
    expect(connections.map(tagsIn)).toEqual([["threads.start"], ["threads.start"], ["threads.start"]]);
  }),
);

it.effect("sends again only what was lost, where the connection stays", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    const lost = yield* at.ask("threads.stop", { threadId: "t" });
    const kept = yield* at.ask("threads.list");
    const [followed, other] = [yield* at.ask("changes.watch"), yield* at.ask("plugins.watch")];
    yield* at.loseOnly([lost, followed]);
    expect(connections.map(tagsIn)).toEqual([
      ["threads.stop", "threads.list", "changes.watch", "plugins.watch", "threads.stop"],
    ]);
    // Whoever follows a stream asks for it anew.
    expect(heard).toMatchObject([{ _tag: "ClientProtocolError", requestIds: [followed] }]);
    yield* Effect.forEach([lost, kept, other], (id) => at.answer(id, DONE));
    expect(heard.filter(({ _tag }) => _tag === "Exit")).toMatchObject(
      [lost, kept, other].map((requestId) => ({ requestId })),
    );
  }),
);

const AWAY = { _tag: "Failure", cause: [{ _tag: "Die", defect: DATABASE_AWAY }] } as const;
const message = (text: string) => ({ threadId: "t", message: { text, attachmentIds: [] } });
const exitsIn = (heard: ReadonlyArray<FromServerEncoded>) =>
  heard.flatMap((one) => (one._tag === "Exit" ? [{ id: one.requestId, tag: one.exit._tag }] : []));

it.effect(
  "sends a message again in a moment where the server did not reach its database, and only then what came behind it",
  () =>
    Effect.gen(function* () {
      const at = yield* setting;
      const { connections, heard } = at;
      const first = yield* at.ask("threads.send", message("one"));
      yield* at.answer(first, AWAY);
      yield* at.ask("threads.send", message("two"));
      // What only reads is not held up.
      yield* at.ask("threads.list");
      expect(tagsIn(connections[0])).toEqual(["threads.send", "threads.list"]);
      yield* TestClock.adjust("1 second");
      yield* at.settle;
      // Else the later one could be done as the database is back, and then undone by the one before it.
      yield* at.answer(first, AWAY);
      yield* at.ask("threads.send", message("three"));
      yield* TestClock.adjust("1 second");
      yield* at.settle;
      const [asked, , ...again] = connections[0] ?? [];
      expect(again).toEqual([asked, asked]);
      yield* at.answer(first, DONE);
      yield* at.settle;
      expect(connections[0]).toHaveLength(5);
      expect(connections[0]?.at(-1)?.payload).toMatchObject(message("two"));
      yield* at.answer(String(connections[0]?.at(-1)?.id), DONE);
      yield* at.settle;
      expect(connections[0]?.at(-1)?.payload).toMatchObject(message("three"));
      expect(exitsIn(heard)).toHaveLength(2);
      heard.splice(1);
      expect(exitsIn(heard)).toEqual([{ id: first, tag: "Success" }]);
    }),
);

it.effect("sends it over the next connection if that comes first", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections } = at;
    yield* at.answer(yield* at.ask("threads.send", message("one")), AWAY);
    yield* at.lose;
    yield* at.comeBack;
    yield* TestClock.adjust("5 seconds");
    yield* at.settle;
    expect(connections.map((all) => all.length)).toEqual([1, 1]);
  }),
);

it.effect("keeps to one after the other over the next connection too, and gives up on all of them", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    const first = yield* at.ask("threads.send", message("one"));
    yield* at.answer(first, AWAY);
    yield* at.ask("threads.send", message("two"));
    yield* at.lose;
    yield* at.ask("threads.send", message("three"));
    yield* at.comeBack;
    yield* TestClock.adjust("5 seconds");
    yield* at.settle;
    expect(connections[1]?.map(({ id }) => id)).toEqual([first]);
    yield* at.answer(first, DONE);
    yield* at.settle;
    expect(connections[1]?.at(-1)?.payload).toMatchObject(message("two"));

    yield* at.answer(String(connections[1]?.at(-1)?.id), AWAY);
    yield* at.lose;
    yield* TestClock.adjust("31 seconds");
    yield* at.settle;
    expect(heard.at(-1)).toMatchObject({
      _tag: "ClientProtocolError",
      requestIds: [expect.anything(), expect.anything()],
    });
  }),
);

it.effect("sends it again also where the connection stays, and something else was lost meanwhile", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections } = at;
    const first = yield* at.ask("threads.send", message("one"));
    const followed = yield* at.ask("changes.watch");
    yield* at.answer(first, AWAY);
    yield* at.loseOnly([followed]);
    yield* TestClock.adjust("1 second");
    yield* at.settle;
    expect(tagsIn(connections[0])).toEqual(["threads.send", "changes.watch", "threads.send"]);
  }),
);

it.effect("says so after half a minute, and at once of what only reads or broke in another way", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    const { connections, heard } = at;
    const read = yield* at.ask("threads.list");
    yield* at.answer(read, AWAY);
    const broken = yield* at.ask("threads.send", message("broken"));
    yield* at.answer(broken, { _tag: "Failure", cause: [{ _tag: "Die", defect: { name: "Error", message: "No" } }] });
    expect(exitsIn(heard)).toEqual([
      { id: read, tag: "Failure" },
      { id: broken, tag: "Failure" },
    ]);
    const sent = yield* at.ask("threads.send", message("one"));
    for (let second = 0; second < 30; second += 1) {
      yield* at.answer(sent, AWAY);
      yield* TestClock.adjust("1 second");
      yield* at.settle;
    }
    expect(exitsIn(heard)).toHaveLength(2);
    expect(connections[0]).toHaveLength(33);
    yield* at.answer(sent, AWAY);
    expect(heard.at(-1)).toMatchObject({ requestId: sent, exit: AWAY });
  }),
);
