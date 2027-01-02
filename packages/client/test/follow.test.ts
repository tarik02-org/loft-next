import { runIn } from "#/connection/place.ts";
import { placeOf } from "#/testing/place.ts";
import { PluginTopic } from "@loft/domain/Change";
import type { Topic } from "@loft/domain/Change";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import { afterAll, beforeAll, expect, it, vi } from "@effect/vitest";
import { QueryObserver } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Stream from "effect/Stream";

// How the page follows the server over connections that come and go. The app starts its own fibers, which `TestClock` does
// not reach, so its timers are run here: a second of the page takes none.

/** Lets so many milliseconds of the page go by. */
const passes = (milliseconds: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(milliseconds));
const LOOKS = 500;
/** Lets the time of the page go by until there is something. */
const comes = Effect.fnUntraced(function* <A>(what: string, look: () => A | undefined) {
  for (let count = 0; count < LOOKS; count += 1) {
    const found = look();
    if (found !== undefined) {
      return found;
    }
    yield* passes(10);
  }
  return yield* Effect.die(new Error(`Never came: ${what}`));
});
const becomes = <A>(what: string, look: () => A, wanted: A) =>
  Effect.ignore(comes(what, () => (JSON.stringify(look()) === JSON.stringify(wanted) ? true : undefined))).pipe(
    Effect.andThen(Effect.sync(() => expect(look()).toEqual(wanted))),
  );

interface Asked {
  readonly id: number;
  readonly tag: string;
  readonly payload: unknown;
}
/** The server's end of a WebSocket: what the page sent, and a way to say something. */
class Connection extends EventTarget {
  static readonly all: Array<Connection> = [];
  readonly asked: Array<Asked> = [];
  readyState = 0;
  constructor() {
    super();
    Connection.all.push(this);
    Effect.runFork(
      Effect.sync(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
      }).pipe(Effect.delay("1 millis")),
    );
  }
  send(text: string) {
    this.asked.push(JSON.parse(text));
  }
  say(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  /** Of a stream, which goes on. */
  tell({ id }: Asked, values: ReadonlyArray<unknown>) {
    this.say({ _tag: "Chunk", requestId: id, values });
  }
  answer({ id }: Asked, value: unknown) {
    this.say({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } });
  }
  fail({ id }: Asked, cause: object) {
    this.say({ _tag: "Exit", requestId: id, exit: { _tag: "Failure", cause: [cause] } });
  }
  close(code = 1000) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason: "" }));
  }
  /** The last request of a kind, once there are so many. */
  request(tag: string, count = 1) {
    return comes(`request ${count} for ${tag}`, () => {
      const found = this.asked.filter((message) => message.tag === tag);
      return found.length < count ? undefined : found.at(-1);
    });
  }
}
const connection = (index: number) => comes(`connection ${index}`, () => Connection.all[index]);
/** The one there is, or the first. */
const connected = comes("a connection", () => Connection.all.at(-1));

let session = "signedIn";
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  runIn(placeOf());
  vi.stubGlobal("WebSocket", Connection);
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ state: session, passkeys: false })));
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const turnsWith = (...positions: ReadonlyArray<number>) => ({
  _tag: "Turns",
  branchId: BranchId.make("b"),
  after: 0,
  turns: [
    {
      ordinal: 1,
      first: 1,
      state: "done",
      startedAt: 0,
      endedAt: 0,
      usage: {},
      isShared: false,
      context: null,
      items: positions.map((position) => ({
        position,
        createdAt: 0,
        content: { _tag: "User", text: `${position}` },
        parts: [],
      })),
    },
  ],
});

it.live("goes on where a stream was when the connection comes back, until the server refuses it", () =>
  Effect.gen(function* () {
    const { following, loft } = yield* Effect.promise(() => import("#/connection/rpc.ts"));
    const seen: Array<number> = [];
    const threadId = ThreadId.make("t");
    const branchId = BranchId.make("b");
    yield* Effect.forkScoped(
      following(
        () =>
          loft["threads.events"]({
            threadId,
            after: seen.length === 0 ? null : { branchId, position: seen.at(-1) ?? 0 },
          }),
        (event) =>
          Effect.sync(() => {
            const turns = event._tag === "Turns" ? event.turns : [];
            seen.push(...turns.flatMap(({ items }) => items.map(({ position }) => position)));
          }),
      ),
    );
    const first = yield* connection(0);
    const asked = yield* first.request("threads.events");
    expect(asked.payload).toEqual({ threadId, after: null });
    first.tell(asked, [turnsWith(1, 2)]);
    yield* becomes("both items", () => seen, [1, 2]);

    // As a server says that stops: what ran is interrupted, then the connection ends.
    first.fail(asked, { _tag: "Interrupt" });
    first.close(1006);
    // What is asked meanwhile waits for the next connection.
    const answered: Array<unknown> = [];
    yield* Effect.forkScoped(Effect.map(loft["threads.list"](), (list) => answered.push(list)));

    const second = yield* connection(1);
    second.answer(yield* second.request("threads.list"), []);
    yield* becomes("the answer", () => answered, [[]]);
    const again = yield* second.request("threads.events");
    expect(again.payload).toEqual({ threadId, after: { branchId, position: 2 } });
    second.tell(again, [turnsWith(3)]);
    yield* becomes("the item after them", () => seen, [1, 2, 3]);

    second.fail(again, { _tag: "Fail", error: { _tag: "NotFound", entity: "Thread", id: "t" } });
    yield* passes(60_000);
    expect(second.asked.filter(({ tag }) => tag === "threads.events")).toHaveLength(1);
  }),
);

const live = (text: unknown) => ({
  _tag: "Live",
  live: { partial: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null }, tools: [] },
});

it.live("asks for a thread anew when a piece of an answer did not come, and never shows a text with a hole", () =>
  Effect.gen(function* () {
    const { OpenThreads } = yield* Effect.promise(() => import("#/thread/OpenThreads.ts"));
    const threads = yield* Layer.build(OpenThreads.layer);
    const threadId = ThreadId.make("hole");
    const open = Context.get(threads, OpenThreads).open(threadId, undefined);
    const texts: Array<string> = [];
    open.view.subscribe(() => {
      texts.push(open.view.getState().live.partial?.text ?? "");
    });
    yield* open.follow;

    const current = yield* connected;
    const request = (count: number) =>
      comes(`request ${count} for the thread`, () => {
        const all = current.asked.filter(
          ({ tag, payload }) => tag === "threads.events" && JSON.stringify(payload).includes(threadId),
        );
        return all[count - 1];
      });
    const first = yield* request(1);
    // It is shown together with what was asked in it.
    current.answer(yield* current.request("requests.ofThread"), []);
    yield* passes(0);
    current.tell(first, [turnsWith(1), live("One"), live({ had: 3, keep: 3, more: " two" })]);
    yield* becomes("the second word", () => texts.at(-1), "One two");
    // " three" was lost on the way.
    current.tell(first, [live({ had: 13, keep: 13, more: " four" })]);

    const again = yield* request(2);
    expect(again.payload).toMatchObject({ threadId, after: { branchId: BranchId.make("b"), position: 1 } });
    current.tell(again, [live("One two three four")]);
    yield* becomes("all of it", () => texts.at(-1), "One two three four");
    expect(new Set(texts)).toEqual(new Set(["One", "One two", "One two three four"]));
  }),
);

it.live("reads again what the server says has changed, and nothing else", () =>
  Effect.gen(function* () {
    const { followChanges } = yield* Effect.promise(() => import("#/queries/followChanges.ts"));
    const { queryClient } = yield* Effect.promise(() => import("#/connection/client.ts"));
    const keys = [["threads"], ["requests"], ["requests", "t"], ["byHand"], ["zones"], ["layout", "w"]];
    for (const queryKey of keys) {
      queryClient.setQueryData(queryKey, []);
    }
    yield* Effect.forkScoped(followChanges());
    const current = yield* connected;
    const topics: ReadonlyArray<Topic> = ["requests"];
    current.tell(yield* current.request("changes.watch"), [topics]);
    const old = () => keys.filter((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated);
    yield* becomes("what is to be read again", old, [["requests"], ["requests", "t"], ["byHand"]]);
  }),
);

it.live("reads lists of Loft again for what a plugin has, and not for when its connections answered last", () =>
  Effect.gen(function* () {
    const { followChanges } = yield* Effect.promise(() => import("#/queries/followChanges.ts"));
    const { queryClient } = yield* Effect.promise(() => import("#/connection/client.ts"));
    const lists = [["equipment"], ["waits"], ["outcomes"], ["secrets"], ["projects", "kept", "along"]];
    const keys = [["coding", "statuses"], ["coding", "links"], ...lists];
    for (const queryKey of keys) {
      queryClient.setQueryData(queryKey, []);
    }
    const current = yield* connected;
    const watched = current.asked.filter(({ tag }) => tag === "changes.watch").length;
    yield* Effect.forkScoped(followChanges());
    const watching = yield* current.request("changes.watch", watched + 1);
    const old = () => keys.filter((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated);
    current.tell(watching, [[PluginTopic.make("coding/statuses")]]);
    yield* becomes("the statuses alone", old, [["coding", "statuses"]]);
    const readAgain = vi.spyOn(queryClient, "invalidateQueries");
    yield* Effect.addFinalizer(() => Effect.sync(() => readAgain.mockRestore()));
    const withAll: ReadonlyArray<Topic> = ["projects", "folders", "waits", "turnedOff"];
    current.tell(watching, [[...withAll, PluginTopic.make("coding/links")]]);
    yield* becomes("all that links may be in", old, keys);
    yield* passes(50);
    expect(readAgain.mock.calls.filter(([of]) => of?.queryKey?.[0] === "outcomes")).toHaveLength(1);
    for (const queryKey of keys) {
      queryClient.setQueryData(queryKey, []);
    }
    current.tell(watching, [[PluginTopic.make("coding/statuses"), PluginTopic.make("coding/links")]]);
    yield* becomes("all of the plugin and the lists", old, keys);

    for (const queryKey of keys) {
      queryClient.setQueryData(queryKey, []);
    }
    current.tell(watching, [[PluginTopic.make("coding/links")]]);
    yield* becomes("the links at once", old, [["coding", "links"]]);
  }),
);

const threadOf = (id: string, title: string) => ({
  id,
  projectId: "p",
  title,
  model: "demo/echo",
  engine: null,
  effort: null,
  state: "idle",
  unread: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

it.live("reads the rows that the server names, and the whole list again after a lost connection", () =>
  Effect.gen(function* () {
    const { followChanges } = yield* Effect.promise(() => import("#/queries/followChanges.ts"));
    const { queryClient } = yield* Effect.promise(() => import("#/connection/client.ts"));
    const { queries } = yield* Effect.promise(() => import("#/queries/lists.ts"));
    const { bringThreads } = yield* Effect.promise(() => import("#/queries/broughtThreads.ts"));
    const first = yield* connected;
    const watched = first.asked.filter(({ tag }) => tag === "changes.watch").length;
    yield* Effect.forkScoped(followChanges());
    const titles = () => queryClient.getQueryData(queries.threads.queryKey)?.map(({ title }) => title);

    const watching = yield* first.request("changes.watch", watched + 1);
    const lists = first.asked.filter(({ tag }) => tag === "threads.list").length;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        new QueryObserver(queryClient, { ...queries.threads, retry: false }).subscribe(() => undefined),
      ),
      (leave) => Effect.sync(leave),
    );
    void queryClient.invalidateQueries({ queryKey: queries.threads.queryKey });
    first.answer(yield* first.request("threads.list", lists + 1), [threadOf("a", "one"), threadOf("b", "two")]);
    yield* becomes("the whole list", titles, ["one", "two"]);

    queryClient.setQueryData(["waits"], []);
    first.tell(watching, [[{ topic: "threads", ids: ["b"], onlyUnread: true }]]);
    const read = yield* first.request("threads.some");
    expect(queryClient.getQueryState(["waits"])?.isInvalidated).toBe(false);
    first.answer(read, [{ ...threadOf("b", "two"), unread: true }]);
    yield* becomes(
      "the unread mark",
      () => queryClient.getQueryData(queries.threads.queryKey)?.find(({ id }) => id === "b")?.unread,
      true,
    );

    first.tell(watching, [[{ topic: "threads", ids: ["b"] }]]);
    const some = yield* first.request("threads.some", 2);
    expect(queryClient.getQueryState(["waits"])?.isInvalidated).toBe(true);
    expect(some.payload).toEqual({ threadIds: ["b"] });
    first.answer(some, [threadOf("b", "changed")]);
    yield* becomes("the row that changed", titles, ["one", "changed"]);
    yield* Effect.promise(() => bringThreads([ThreadId.make("b")]));

    // What happens while it is away is told by nobody. Who comes back hears of all topics first.
    const before = Connection.all.length;
    first.close(1006);
    const second = yield* connection(before);
    second.tell(yield* second.request("changes.watch"), [["threads"]]);
    second.answer(yield* second.request("threads.list"), [threadOf("a", "one"), threadOf("c", "new")]);
    // That one is not listed does not say that it is gone.
    const unsure = yield* second.request("threads.some");
    expect(unsure.payload).toEqual({ threadIds: ["b"] });
    second.answer(unsure, []);
    yield* becomes("the list anew", titles, ["one", "new"]);
  }),
);

it.live("logs what the page could not take, and goes on following", () =>
  Effect.gen(function* () {
    const { following } = yield* Effect.promise(() => import("#/connection/rpc.ts"));
    const errors: Array<string> = [];
    const logger = Logger.make<unknown, void>(({ message }) => {
      errors.push(JSON.stringify(message, (_, value) => (value instanceof Error ? value.message : value)));
    });
    const taken: Array<string> = [];
    yield* following(
      () => Stream.make("ebb", "flood"),
      (tide) =>
        Effect.sync(() => {
          taken.push(tide);
          if (taken.length === 1) {
            throw new Error("No room for the ebb");
          }
        }),
    ).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])), Effect.forkScoped);
    yield* becomes("what was taken", () => taken.slice(0, 3), ["ebb", "ebb", "flood"]);
    expect(errors).toEqual([expect.stringContaining("No room for the ebb")]);
  }),
);

it.live("does not connect while nobody is signed in", () =>
  Effect.gen(function* () {
    const { checkSession, queryClient, authQuery } = yield* Effect.promise(() => import("#/connection/client.ts"));
    const count = Connection.all.length;
    session = "signedOut";
    (yield* connected).close(1006);
    yield* passes(60_000);
    expect(queryClient.getQueryData(authQuery.queryKey)?.state).toBe("signedOut");
    expect(Connection.all).toHaveLength(count);
    session = "signedIn";
    yield* Effect.forkScoped(Effect.promise(checkSession));
    yield* connection(count);
  }),
);
