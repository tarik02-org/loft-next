// @module-tag database
import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { EngineSessionId } from "@loft/domain/Engine";
import { SILENT_TURNS } from "@loft/domain/testing/silentTurns";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import type { EngineEvent } from "@loft/engine/Engine";
import * as Thread from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { migrate } from "../src/database/Database.ts";
import { History } from "../src/history/History.ts";
import { HistoryLive, makeHistory } from "../src/history/HistoryLive.ts";
import { ItemStore } from "../src/history/ItemStore.ts";
import { ItemStoreLive } from "../src/history/ItemStoreLive.ts";
import { storeItems } from "../src/history/store.ts";
import { SessionStoreLive } from "../src/history/SessionStoreLive.ts";
import { TellingStoreLive } from "../src/history/TellingStoreLive.ts";
import { ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { TurnCapture, TurnStore } from "../src/history/TurnStore.ts";
import { TurnStoreLive } from "../src/history/TurnStoreLive.ts";
import type { PageSize } from "../src/history/paging.ts";
import { BranchStoreLive } from "../src/history/BranchStoreLive.ts";
import { PluginRegistryLive } from "../src/registry/PluginRegistry.ts";
import { atOnce } from "./support/atOnce.ts";
import { forFile } from "./support/forFile.ts";
import { itemsOf } from "./support/threads.ts";

const runtime = await forFile(
  Layer.build(
    Layer.provideMerge(
      Layer.mergeAll(HistoryLive, ItemStoreLive, ThreadStoreLive).pipe(Layer.provide(PluginRegistryLive)),
      Layer.provideMerge(Layer.effectDiscard(migrate), DatabaseTest),
    ),
  ),
);

const run = <A, E>(effect: Effect.Effect<A, E, History | ItemStore | ThreadStore | SqlClient.SqlClient>) =>
  Effect.provideContext(effect, runtime);

const answer = (text: string, more: Partial<Thread.AssistantItem> = {}): Thread.AssistantItem => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
  ...more,
});
const item = (nativeId: string, content: Thread.AssistantItem | Thread.ToolResultItem): EngineEvent => ({
  _tag: "Item",
  nativeId,
  content,
  used: { models: { "demo/echo": { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.5 } }, context: 7 },
});
/** A session of an engine in a thread's current branch. */
const sessionOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const branch = yield* (yield* History).branch(id);
  const [found] = yield* sql<{ id: string }>`SELECT id::text FROM engine_sessions WHERE branch_id = ${branch}`;
  const [made] =
    found === undefined
      ? yield* sql<{ id: string }>`
          INSERT INTO engine_sessions (thread_id, branch_id, engine, seen, created_at) VALUES (${id}, ${branch}, 'test', 0, ${yield* now})
          RETURNING id::text
        `
      : [found];
  return EngineSessionId.make(made?.id ?? "");
});
const done: EngineEvent = { _tag: "Ended", state: "done" };

/** A new thread, with a way to say something in it as an engine tells of it. */
const begin = Effect.gen(function* () {
  const time = yield* now;
  const sql = yield* SqlClient.SqlClient;
  const history = yield* History;
  const [row] = yield* sql<{ id: string }>`
    WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
    INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 't', 'm', ${time}, ${time} FROM project RETURNING id::text
  `;
  const id = Thread.ThreadId.make(row?.id ?? "");
  yield* history.begin(id);
  return id;
});
const sent = Effect.fnUntraced(function* (id: Thread.ThreadId, message: Thread.MessageItem) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`
    INSERT INTO thread_inbox (thread_id, message, created_at) VALUES (${id}, ${JSON.stringify(message)}::text::jsonb, ${yield* now})
    RETURNING id::text
  `;
  return { _tag: "Taken", messageId: row?.id ?? "", nativeId: `m${row?.id}` } as const;
});
/** Asks and answers in the thread's session. */
const talk = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  const history = yield* History;
  const taken = yield* sent(id, { _tag: "User", text });
  yield* history.record(yield* sessionOf(id), [taken, item(`a ${text}`, answer(`re: ${text}`)), done]);
});
const said = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    const items = yield* itemsOf(id);
    return items.map(({ content }) => ("text" in content ? content.text : content._tag));
  });
const turnsOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const history = yield* History;
  return (yield* history.turns(yield* history.branch(id), { size: { turns: 9, items: 99 } })).turns;
});
const lastPosition = (id: Thread.ThreadId) =>
  Effect.gen(function* () {
    return (yield* itemsOf(id)).at(-1)?.position ?? 0;
  });

it.live("keeps each turn's patch with its history, without needing its environment", () =>
  run(
    Effect.gen(function* () {
      const id = yield* begin;
      const session = yield* sessionOf(id);
      const history = yield* History;
      const start = [{ folder: "checkout", tree: "before" }];
      const files = [{ path: "work.txt", added: 1, removed: 0, text: "+hello\n", isTooLong: false }];
      const taken = yield* sent(id, { _tag: "User", text: "edit" });
      yield* history.record(session, [taken]).pipe(Effect.provideService(TurnCapture, { start }));
      const steering = yield* sent(id, { _tag: "User", text: "and test" });
      yield* history
        .record(session, [steering])
        .pipe(Effect.provideService(TurnCapture, { start: [{ folder: "checkout", tree: "later" }] }));
      const current = yield* history.turnTrees(id);
      expect(current?.trees).toEqual(start);
      if (current === undefined) {
        return;
      }
      yield* history
        .record(session, [item("worked", answer("ok")), done])
        .pipe(Effect.provideService(TurnCapture, { end: { ...current, patch: { files, compared: [] } } }));
      yield* talk(id, "another");
      const [first, second] = yield* turnsOf(id);
      expect(first?.files).toEqual(files);
      expect(second?.files).toBeUndefined();

      const fork = yield* begin;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM branches WHERE thread_id = ${fork}`;
      yield* history.begin(fork, { branchId: yield* history.branch(id), at: 2 });
      expect((yield* turnsOf(fork))[0]?.files).toBeUndefined();
    }),
  ),
);

it.live("keeps long parts apart, gives them back whole, and equal ones are there once", () =>
  Effect.gen(function* () {
    // PostgreSQL's JSON takes neither of the two signs at its end.
    const long = `${"line of output\n".repeat(1000)}\0\uD800 end`;
    const call = {
      callId: CallId.make("c"),
      name: "write",
      arguments: { path: "/a~b/c", content: long, lines: Array(3000).fill(7) },
    };
    const result: Thread.ToolResultItem = {
      _tag: "ToolResult",
      callId: CallId.make("c"),
      name: "write",
      text: long,
      isError: false,
    };
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        yield* history.record(session, [
          yield* sent(id, { _tag: "User", text: "go" }),
          item("1", answer("", { toolCalls: [call] })),
          item("2", result),
          done,
        ]);
        const [turn] = yield* turnsOf(id);
        const [, asked] = turn?.items ?? [];
        const part = { position: asked?.position ?? 0, path: "/toolCalls/0/arguments/content" };
        const [stored] = yield* sql<{ count: number }>`
        SELECT count(DISTINCT p.hash)::int AS count FROM item_parts p JOIN branches b ON b.id = p.branch_id
        WHERE b.thread_id = ${id}
      `;
        return {
          items: yield* history.itemsAfter(id, 0),
          heads: turn?.items,
          one: (yield* history.content(id, part)).text,
          ofOther: yield* Effect.flip(history.content(yield* begin, part)),
          stored: stored?.count,
        };
      }),
    );
    // What is no character has no bytes in UTF-8 either.
    const whole = long.toWellFormed();
    expect(seen.items[1]?.content).toMatchObject({
      toolCalls: [{ arguments: { path: "/a~b/c", content: whole, lines: call.arguments.lines } }],
    });
    expect(seen.items[2]?.content).toMatchObject({ text: whole });
    expect(seen.one).toBe(whole);
    expect(seen.ofOther._tag).toBe("NotFound");
    // The output, and the list of numbers.
    expect(seen.stored).toBe(2);
    expect(seen.heads?.[1]?.parts.map(({ path }) => path)).toEqual([
      "/toolCalls/0/arguments/content",
      "/toolCalls/0/arguments/lines",
    ]);
    expect(JSON.stringify(seen.heads).length).toBeLessThan(10_000);
    expect(seen.heads?.[1]?.content).toMatchObject({ toolCalls: [{ name: "write", arguments: { path: "/a~b/c" } }] });
  }),
);

it.live("writes once what is told again, and counts what models used once", () =>
  Effect.gen(function* () {
    const { items, turns } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        const told = [
          yield* sent(id, { _tag: "User", text: "go" }),
          item("1", answer("one", { toolCalls: [{ callId: CallId.make("c"), name: "t", arguments: {} }] })),
        ];
        yield* history.record(session, told);
        yield* history.record(session, [...told, item("2", answer("two")), done]);
        yield* history.record(session, [item("2", answer("two")), done]);
        return { items: yield* said(id), turns: yield* turnsOf(id) };
      }),
    );
    expect(items).toEqual(["go", "one", "two"]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      state: "done",
      usage: { "demo/echo": { input: 2, output: 4, cost: 1 } },
      context: 7,
    });
  }),
);

it.live("steers the turn that goes on, and begins one with the next message", () =>
  Effect.gen(function* () {
    const turns = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        yield* history.note(id, { _tag: "Environment", name: "nimbus", attached: true });
        yield* history.record(session, [
          yield* sent(id, { _tag: "User", text: "one" }),
          item("1", answer("so far")),
          yield* sent(id, { _tag: "User", text: "steer" }),
          item("2", answer("done")),
          done,
        ]);
        yield* history.note(id, { _tag: "Environment", name: "nimbus", attached: false });
        const failed: EngineEvent = { _tag: "Ended", state: "failed", reason: "no such model" };
        yield* history.record(session, [yield* sent(id, { _tag: "User", text: "two" }), failed]);
        return yield* turnsOf(id);
      }),
    );
    expect(turns.map(({ state, items }) => `${state} ${items.map(({ content }) => content._tag).join(" ")}`)).toEqual([
      "done Environment",
      "done User Assistant User Assistant Environment",
      "failed User Failure",
    ]);
  }),
);

it.live("keeps until when a limit lasts, with an answer and with the reason why there is none", () =>
  Effect.gen(function* () {
    const limits = yield* run(
      Effect.gen(function* () {
        const id = yield* begin;
        const limit = { resetsAt: 1_800_000_000_000 };
        yield* (yield* History).record(yield* sessionOf(id), [
          yield* sent(id, { _tag: "User", text: "one" }),
          item("1", answer("", { error: "429", limit })),
          { _tag: "Ended", state: "failed", reason: "The limit is reached", limit },
        ]);
        const [turn] = yield* turnsOf(id);
        return turn?.items.map(({ content }) => ("limit" in content ? content.limit : undefined));
      }),
    );
    expect(limits).toEqual([undefined, { resetsAt: 1_800_000_000_000 }, { resetsAt: 1_800_000_000_000 }]);
  }),
);

it.live("goes on with a turn when a subagent answers what was asked for in it", () =>
  Effect.gen(function* () {
    const turns = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        yield* talk(id, "delegate it");
        const report = { _tag: "Report", threadId: id, title: "helper", state: "done", text: "found" } as const;
        const session = yield* sessionOf(id);
        yield* history.record(session, [yield* sent(id, report)]);
        const during = (yield* turnsOf(id)).map(({ state, endedAt }) => [state, endedAt]);
        yield* history.record(session, [item("r", answer("so it is")), done]);
        return { during, after: yield* turnsOf(id) };
      }),
    );
    expect(turns.during).toEqual([["running", null]]);
    expect(turns.after.map(({ state, items }) => [state, items.length])).toEqual([["done", 4]]);
  }),
);

it.live("begins a turn for a silence that wakes the agent, and has none go on in it", () =>
  Effect.gen(function* () {
    const { turns, first, heard } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        const ends: Array<number | null | undefined> = [];
        const heardAt: Array<ReadonlyArray<string>> = [];
        for (const [index, [message, ...rest]] of SILENT_TURNS.entries()) {
          const events = rest.map((content, nth) => item(`${index}-${nth}`, content));
          yield* history.record(session, [yield* sent(id, message), ...events, done]);
          ends.push((yield* turnsOf(id))[0]?.endedAt);
          const all = yield* history.heardInLastTurn(id);
          heardAt.push(all.flatMap(({ content }) => (content._tag === "User" ? [content.text] : [])));
        }
        return { turns: yield* turnsOf(id), first: ends, heard: heardAt };
      }),
    );
    expect(turns.map(({ items }) => items.map(({ content }) => content))).toMatchObject(SILENT_TURNS);
    expect(turns.map(({ items, first: position }) => items[0]?.position === position)).toEqual(
      SILENT_TURNS.map(() => true),
    );
    // What the person had it do took as long as it did.
    expect(new Set(first).size).toBe(1);
    // All that came of that is still for them.
    expect(heard).toEqual([["serve it"], ["serve it"], ["and now?"], ["and now?"], ["and now?"]]);
  }),
);

it.live("goes on with the turn that is over for what a call came to, as long as no silence came between", () =>
  Effect.gen(function* () {
    const turns = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        const ended = SILENT_TURNS.at(-1);
        const [message = { _tag: "User" as const, text: "" }, ...rest] = ended ?? [];
        yield* talk(id, "serve it");
        const events = rest.map((content, nth) => item(`end-${nth}`, content));
        yield* history.record(session, [yield* sent(id, message), ...events, done]);
        return yield* turnsOf(id);
      }),
    );
    expect(turns.map(({ items }) => items.map(({ content }) => content._tag))).toEqual([
      ["User", "Assistant", "Outcome", "Assistant"],
    ]);
  }),
);

/** All pages of a branch from the last on, each with its turns and how many items of them it has. */
const pagesOf = Effect.fnUntraced(function* (branchId: Thread.BranchId, size: PageSize) {
  const history = yield* History;
  const pages: Array<Thread.Page> = [];
  let before = Number.MAX_SAFE_INTEGER;
  while (before > 1) {
    const page = yield* history.turns(branchId, { before, size });
    pages.push(page);
    before = page.after + 1;
  }
  return pages;
});
const positionsOf = ({ turns }: Thread.Page) => turns.flatMap(({ items }) => items.map(({ position }) => position));
const sizes = (pages: ReadonlyArray<Thread.Page>) =>
  pages.map(({ turns }) => turns.map(({ ordinal, items }) => `${ordinal}: ${items.length}`).join(", "));

it.live("reads whole turns page by page, by how many turns and how many items they have", () =>
  Effect.gen(function* () {
    const { byTurns, byItems, all, back } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        for (const text of ["1", "2", "3", "4", "5"]) {
          yield* talk(id, text);
        }
        const branch = yield* history.branch(id);
        const third = (yield* turnsOf(id))[2]?.items[1]?.position ?? 0;
        return {
          byTurns: yield* pagesOf(branch, { turns: 2, items: 99 }),
          byItems: yield* pagesOf(branch, { turns: 99, items: 5 }),
          all: (yield* history.itemsAfter(id, 0)).map(({ position }) => position),
          back: yield* history.turns(branch, { from: third, size: { turns: 1, items: 99 } }),
        };
      }),
    );
    expect(sizes(byTurns)).toEqual(["4: 2, 5: 2", "2: 2, 3: 2", "1: 2"]);
    // The fifth item would be half of a turn.
    expect(sizes(byItems)).toEqual(["4: 2, 5: 2", "2: 2, 3: 2", "1: 2"]);
    expect(byTurns.toReversed().flatMap(positionsOf)).toEqual(all);
    expect(byTurns.at(-1)?.after).toBe(0);
    // Back to a place, with all of its turn.
    expect(positionsOf(back)).toEqual(expect.arrayContaining(all.slice(4)));
  }),
);

it.live("cuts a turn that is longer than a page, where something was said if that is near", () =>
  Effect.gen(function* () {
    const { pages, all } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        yield* talk(id, "before");
        const calls = Array.from({ length: 24 }, (_, index) =>
          item(`c${index}`, answer(index === 17 ? "Halfway." : "", { thinking: "Hm" })),
        );
        yield* history.record(session, [yield* sent(id, { _tag: "User", text: "work" }), ...calls, done]);
        return {
          pages: yield* pagesOf(yield* history.branch(id), { turns: 9, items: 10 }),
          all: (yield* history.itemsAfter(id, 0)).map(({ position }) => position),
        };
      }),
    );
    // The answer in the middle is the seventh from the end; above it nothing is said, so a page is just full.
    expect(sizes(pages)).toEqual(["2: 7", "2: 10", "1: 2, 2: 8"]);
    expect(pages.toReversed().flatMap(positionsOf)).toEqual(all);
    expect(new Set(pages.map(({ turns }) => turns.at(-1)?.first))).toEqual(new Set([all[2]]));
  }),
);

it.live("counts what is said and what was changed in files to how large a page is", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* begin;
        yield* talk(id, "one");
        yield* talk(id, "two");
        yield* talk(id, "three");
        const branch = yield* history.branch(id);
        const size = { turns: 9, items: 99, size: 5000 };
        const small = yield* history.isWithin(branch, 0, size);
        yield* sql`UPDATE turns SET files = ${JsonText.of([{ text: "x".repeat(6000) }])}::jsonb
          WHERE branch_id = ${branch}::uuid AND ordinal = 2`;
        const changed = yield* history.isWithin(branch, 0, size);
        yield* sql`UPDATE turns SET files = NULL WHERE branch_id = ${branch}::uuid`;
        yield* talk(id, "y".repeat(3900));
        const long = yield* history.isWithin(branch, 0, size);
        return { small, changed, long };
      }),
    );
    expect(seen).toEqual({ small: true, changed: false, long: false });
  }),
);

it.live("reads around a place and on from there to the end, each item once", () =>
  Effect.gen(function* () {
    const { windows, all, middle } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        for (let turn = 1; turn <= 40; turn += 1) {
          yield* talk(id, `${turn}`);
        }
        const branch = yield* history.branch(id);
        const positions = (yield* history.itemsAfter(id, 0)).map(({ position }) => position);
        const place = positions[40] ?? 0;
        const read = [yield* history.window(branch, { around: place })];
        for (let last = read.at(-1); last !== undefined && last.upTo !== null; last = read.at(-1)) {
          read.push(yield* history.window(branch, { after: last.upTo }));
        }
        return { windows: read, all: positions, middle: place };
      }),
    );
    const read = windows.flatMap(positionsOf);
    expect(read).toEqual(all.slice(all.indexOf(read[0] ?? 0)));
    expect(windows.length).toBeGreaterThan(1);
    const [first] = windows;
    expect(first?.after).toBeGreaterThan(0);
    expect(first === undefined ? [] : positionsOf(first)).toContain(middle);
    expect(windows.every((window) => window.turns.every(({ items }) => items.length === 2))).toBe(true);
  }),
);

it.live("tells with a window what its calls came to later, and nothing of other calls", () =>
  Effect.gen(function* () {
    const { near, end } = yield* run(
      Effect.gen(function* () {
        const time = yield* now;
        const history = yield* History;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        const calls = ["asks", "left"].map((callId) => ({
          callId: CallId.make(callId),
          name: "delegate",
          arguments: {},
        }));
        yield* history.record(session, [
          yield* sent(id, { _tag: "User", text: "begin" }),
          item("calls", answer("", { toolCalls: calls })),
          done,
        ]);
        const [child] = yield* sql<{ id: string }>`
          INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, created_at, updated_at)
          SELECT project_id, 'child', 'm', id, 'asks', ${time}, ${time} FROM threads WHERE id = ${id} RETURNING id::text
        `;
        for (let turn = 1; turn <= 20; turn += 1) {
          yield* talk(id, `${turn}`);
        }
        const report = { _tag: "Report", title: "child", state: "done" } as const;
        const outcome = { _tag: "Outcome", call: "1", name: "bash", state: "done", text: "it ended" } as const;
        yield* history.record(session, [
          yield* sent(id, { ...report, threadId: Thread.ThreadId.make(child?.id ?? ""), text: "it is done" }),
          yield* sent(id, { ...report, threadId: id, text: "of another" }),
          yield* sent(id, { ...outcome, callId: CallId.make("left") }),
          yield* sent(id, { ...outcome, callId: CallId.make("other"), text: "of another" }),
          done,
        ]);
        const branch = yield* history.branch(id);
        return {
          near: yield* history.window(branch, { around: 1 }),
          end: yield* history.window(branch, { around: 40 }),
        };
      }),
    );
    expect(near.later.map(({ content }) => ("text" in content ? content.text : ""))).toEqual([
      "it is done",
      "it ended",
    ]);
    expect(end.upTo).toBeNull();
    expect(end.later).toEqual([]);
  }),
);

it.live("tells what is where in a thread, with the last words before each next message, a page at a time", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        yield* history.record(session, [
          yield* sent(id, { _tag: "User", text: "one" }),
          item("1", answer("I look around.")),
          yield* sent(id, { _tag: "User", text: "and this", from: "agent" }),
          item("2", answer("Both are done.")),
          item("3", answer("", { toolCalls: [{ callId: CallId.make("c"), name: "ls", arguments: {} }] })),
          done,
        ]);
        yield* history.record(session, [
          yield* sent(id, { _tag: "User", text: "", from: "automation", note: "Told" }),
          done,
        ]);
        yield* history.record(session, [yield* sent(id, { _tag: "User", text: "x".repeat(2000) }), done]);
        const all = yield* history.outline(id, Number.MAX_SAFE_INTEGER, 9);
        const [last] = all;
        return { all, before: yield* history.outline(id, last?.position ?? 0, 2) };
      }),
    );
    expect(seen.all.map(({ text, ...message }) => ({ ...message, text: text.slice(0, 9) }))).toMatchObject([
      { who: {}, beginsTurn: true, text: "xxxxxxxxx", answer: "" },
      { who: { from: "automation", note: "Told" }, beginsTurn: true, text: "", answer: "" },
      { who: { from: "agent" }, beginsTurn: false, text: "and this", answer: "Both are done." },
      { who: {}, beginsTurn: true, text: "one", answer: "I look around." },
    ]);
    expect(seen.all[0]?.text.length).toBeLessThan(2000);
    // An answer is the same on whichever page its message is.
    expect(seen.before).toEqual(seen.all.slice(1, 3));
  }),
);

const file = (name: string) => ({ id: AttachmentId.make(name), name, mimeType: "image/png", size: 1 });
it.live("tells of the files that a thread shows, in their order, and of none that an edit has left behind", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const callId = CallId.make("shot");
        yield* history.record(yield* sessionOf(id), [
          yield* sent(id, { _tag: "User", text: "look", attachments: [file("one.png"), file("two.png")] }),
          item("1", answer("", { toolCalls: [{ callId, name: "script", arguments: { images: ["none"] } }] })),
          item("2", {
            _tag: "ToolResult",
            callId,
            name: "script",
            text: "",
            isError: false,
            attachments: [file("three.png")],
            calls: [
              {
                callId: CallId.make("shot/1"),
                name: "see",
                input: "",
                state: "done",
                error: null,
                images: [file("four.png")],
              },
            ],
            images: [file("five.png")],
          }),
          item("3", {
            _tag: "ToolResult",
            callId: CallId.make("end"),
            name: "status",
            text: "",
            isError: false,
            along: { attachments: [file("six.png")] },
          }),
          done,
        ]);
        const kept = yield* lastPosition(id);
        yield* history.record(yield* sessionOf(id), [
          yield* sent(id, { _tag: "User", text: "and this", attachments: [file("gone.png")] }),
          done,
        ]);
        yield* history.turnOff(id, kept);
        return yield* history.files(id);
      }),
    );
    expect(seen.map(({ callId, file: { name } }) => [name, callId])).toEqual([
      ["one.png", null],
      ["two.png", null],
      ["three.png", "shot"],
      ["four.png", "shot"],
      ["five.png", "shot"],
      ["six.png", "end"],
    ]);
  }),
);

it.live("reads pages over what a fork of a fork shows of its ancestors, and nothing else of them", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const sql = yield* SqlClient.SqlClient;
        const forkOf = Effect.fnUntraced(function* (from: Thread.ThreadId) {
          const at = yield* lastPosition(from);
          const fork = yield* begin;
          yield* sql`DELETE FROM branches WHERE thread_id = ${fork}`;
          yield* history.begin(fork, { branchId: yield* history.branch(from), at });
          return fork;
        });
        const id = yield* begin;
        yield* talk(id, "a1");
        yield* talk(id, "a2");
        const fork = yield* forkOf(id);
        yield* talk(id, "a3");
        yield* talk(fork, "b1");
        const last = yield* forkOf(fork);
        yield* talk(fork, "b2");
        yield* talk(last, "c1");
        const pages = yield* pagesOf(yield* history.branch(last), { turns: 3, items: 99 });
        return pages.map(({ turns }) =>
          turns.map(({ ordinal, items }) => {
            const [asked] = items;
            return `${ordinal}: ${asked?.content._tag === "User" ? asked.content.text : ""} ${items.length}`;
          }),
        );
      }),
    );
    expect(seen).toEqual([["2: a2 2", "3: b1 2", "4: c1 2"], ["1: a1 2"]]);
  }),
);

it.live("tells what is new after a position, and from where on another branch says something else", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        yield* talk(id, "one");
        const afterOne = yield* lastPosition(id);
        yield* history.record(session, [yield* sent(id, { _tag: "User", text: "two" }), item("w", answer("so far"))]);
        const old = yield* history.branch(id);
        const working = yield* lastPosition(id);
        yield* history.record(session, [done]);
        const ended = yield* history.turnsSince(old, working);
        yield* history.turnOff(id, afterOne);
        yield* history.turnOff(id, afterOne);
        yield* talk(id, "other two");
        const current = yield* history.branch(id);
        const parting = yield* history.parting(id, old, current);
        const since = yield* history.turnsSince(current, parting);
        const last = yield* history.turns(current, { size: { turns: 1, items: 99 } });
        return {
          // Not the position below its message, which another branch has.
          pageAfterOne: last.after === afterOne,
          ended: ended.turns.map(({ ordinal, state, items }) => [ordinal, state, items.length]),
          isAfterOne: parting === afterOne,
          same: (yield* history.parting(id, old, old)) >= working,
          since: since.turns.map(({ ordinal, items }) => [ordinal, items.length]),
        };
      }),
    );
    expect(seen).toEqual({
      // That it ended is news, though nothing more was said.
      ended: [[2, "done", 0]],
      pageAfterOne: true,
      isAfterOne: true,
      same: true,
      since: [
        [1, 0],
        [2, 2],
      ],
    });
  }),
);

it.live("gives the heads of some items, without those that the thread does not show", () =>
  Effect.gen(function* () {
    const { heads, page } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        yield* history.record(yield* sessionOf(id), [
          yield* sent(id, { _tag: "User", text: "go" }),
          item("1", answer("One.")),
          item("2", answer("Two.")),
          done,
        ]);
        const all = (yield* turnsOf(id)).flatMap(({ items }) => items);
        const wanted = [all[2]?.position ?? 0, all[0]?.position ?? 0, 9999];
        return { page: all, heads: yield* history.headsAt(yield* history.branch(id), wanted) };
      }),
    );
    expect(heads).toEqual([page[0], page[2]]);
  }),
);

it.live("says how many a long list has, of which the head has only the first", () =>
  Effect.gen(function* () {
    const calls = Array.from({ length: 80 }, (_, index) => ({
      callId: CallId.make(`s${index}`),
      name: "bash",
      // As JSON it is an escape, which PostgreSQL's `jsonb` would refuse.
      input: `{"command":"echo \0${"x".repeat(100)}"}`,
      state: "done" as const,
      error: null,
    }));
    const head = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        yield* history.record(yield* sessionOf(id), [
          yield* sent(id, { _tag: "User", text: "go" }),
          item("1", {
            _tag: "ToolResult",
            callId: CallId.make("c"),
            name: "codemode",
            text: "",
            isError: false,
            calls,
          }),
          done,
        ]);
        return (yield* turnsOf(id))[0]?.items[1];
      }),
    );
    expect(head?.parts).toMatchObject([{ path: "/calls", count: 80 }]);
    expect(head?.content._tag === "ToolResult" && (head.content.calls ?? []).length).toBeLessThan(80);
  }),
);

it.live("shows a branch with what it left up to there, and gives no position twice in a thread", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        yield* talk(id, "one");
        const afterOne = yield* lastPosition(id);
        yield* talk(id, "two");
        yield* talk(id, "three");
        const old = yield* history.itemsAfter(id, 0);
        yield* history.turnOff(id, afterOne);
        const empty = yield* said(id);
        yield* talk(id, "other two");
        const middle = yield* lastPosition(id);
        yield* talk(id, "other three");
        yield* history.turnOff(id, middle);
        yield* talk(id, "last");
        const items = yield* history.itemsAfter(id, 0);
        const known = new Set(old.map(({ position }) => position));
        return {
          empty,
          texts: yield* said(id),
          // Of the branch that is shown, only the first two were there before.
          again: items.filter(({ position }) => known.has(position)).length,
          turns: (yield* turnsOf(id)).map(({ ordinal, items: own }) => [ordinal, own.length]),
          around: (yield* history.itemsAround(id, middle, 1)).map(({ content }) =>
            "text" in content ? content.text : "",
          ),
        };
      }),
    );
    expect(seen).toEqual({
      empty: ["one", "re: one"],
      texts: ["one", "re: one", "other two", "re: other two", "last", "re: last"],
      again: 2,
      turns: [
        [1, 2],
        [2, 2],
        [3, 2],
      ],
      around: ["other two", "re: other two", "last"],
    });
  }),
);

it.live("keeps for a fork what it shows of a thread that was deleted, and nothing else of it", () =>
  Effect.gen(function* () {
    const long = "x".repeat(5000);
    const { before, after, left, end } = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const sql = yield* SqlClient.SqlClient;
        const [id, fork, unrelated] = [yield* begin, yield* begin, yield* begin];
        yield* talk(id, `shared ${long}`);
        const at = yield* lastPosition(id);
        yield* talk(id, `private ${long}`);
        yield* talk(unrelated, "unrelated");
        yield* sql`DELETE FROM branches WHERE thread_id = ${fork}`;
        yield* history.begin(fork, { branchId: yield* history.branch(id), at });
        yield* talk(fork, "own");
        const ofFork = Effect.map(said(fork), (all) => all.map((text) => text.replace(long, "…")));
        const shown = yield* ofFork;

        yield* sql`DELETE FROM threads WHERE id = ${id}`;
        yield* sql`UPDATE contents SET written_at = written_at - interval '2 hours'`;
        yield* history.collect;
        const counted = sql<{ items: number; turns: number; contents: number; branches: number }>`
        SELECT (SELECT count(*) FROM items)::int AS items, (SELECT count(*) FROM turns)::int AS turns,
          (SELECT count(*) FROM contents WHERE size BETWEEN 5000 AND 5100)::int AS contents,
          (SELECT count(*) FROM branches WHERE thread_id IS NULL)::int AS branches
      `;
        const [first] = yield* counted;
        const kept = yield* ofFork;
        yield* sql`DELETE FROM threads WHERE id = ${fork}`;
        yield* history.collect;
        const [last] = yield* counted;
        return {
          before: shown,
          after: kept,
          left: { contents: first?.contents, branches: first?.branches },
          end: {
            contents: last?.contents,
            branches: last?.branches,
            // The shared ones, and the fork's own.
            items: (first?.items ?? 0) - (last?.items ?? 0),
            turns: (first?.turns ?? 0) - (last?.turns ?? 0),
            unrelated: yield* said(unrelated),
          },
        };
      }),
    );
    expect(before).toEqual(["shared …", "re: shared …", "own", "re: own"]);
    expect(after).toEqual(before);
    // Of the two long messages, and of the answers to them, those of the shared turn.
    expect(left).toEqual({ contents: 2, branches: 1 });
    expect(end).toEqual({ contents: 0, branches: 0, items: 4, turns: 2, unrelated: ["unrelated", "re: unrelated"] });
  }),
);

it.live("keeps a content that is new, though nothing has it yet", () =>
  Effect.gen(function* () {
    const count = yield* run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO contents (hash, size, bytes, written_at) VALUES (sha256('just now'), 8, 'just now', ${yield* now})`;
        yield* (yield* History).collect;
        return (yield* sql`SELECT 1 FROM contents WHERE bytes = 'just now'`).length;
      }),
    );
    expect(count).toBe(1);
  }),
);

it.live("gives out the positions of a thread one after another, and none of a thread that is gone", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const { takePositions } = yield* ThreadStore;
        const history = yield* History;
        const id = yield* begin;
        const taken = [yield* takePositions(id, 0), yield* takePositions(id, 3), yield* takePositions(id, 0)];
        yield* history.note(id, { _tag: "Environment", name: "box", attached: true });
        const gone = yield* takePositions(Thread.ThreadId.make("00000000-0000-4000-8000-000000000000"), 1);
        return { taken, gone, noted: (yield* history.itemsAfter(id, 0)).map(({ position }) => position) };
      }),
    );
    expect(seen).toEqual({ taken: [1, 1, 4], gone: undefined, noted: [4] });
  }),
);

it.live("gives two things that are written at once a position each", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const note = (name: string) => history.note(id, { _tag: "Environment", name, attached: true });
        yield* atOnce(note("first"), note("second"));
        return (yield* history.itemsAfter(id, 0)).map(({ position, content }) => [
          position,
          content._tag === "Environment" ? content.name : content._tag,
        ]);
      }),
    );
    expect(seen).toEqual([
      [1, "first"],
      [2, "second"],
    ]);
  }),
);

it.live("reads every item that there is, with the branch it was written on", () =>
  Effect.gen(function* () {
    const long = "long ".repeat(2000);
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        yield* talk(id, long);
        const first = yield* history.branch(id);
        yield* history.turnOff(id, 0);
        yield* talk(id, "short");
        const second = yield* history.branch(id);
        const all = (yield* Stream.runCollect((yield* ItemStore).all)).flat();
        const on = (branchId: string) =>
          all.flatMap((one) => (one.branchId === branchId && "text" in one.content ? [one.content.text] : []));
        return { first: on(first), second: on(second) };
      }),
    );
    expect(seen).toEqual({ first: [long, `re: ${long}`], second: ["short", "re: short"] });
  }),
);

/** The history for who reads, where something is written right after the first of what a page is read from. */
const readsWhile = (meanwhile: Effect.Effect<void>) => {
  let left = meanwhile;
  const once = Effect.suspend(() => {
    const answered = left;
    left = Effect.void;
    return answered;
  });
  const items = Effect.map(ItemStore, (store) =>
    ItemStore.of({ ...store, heads: (...of) => Effect.tap(store.heads(...of), () => once) }),
  );
  const turns = Effect.map(TurnStore, (store) =>
    TurnStore.of({ ...store, shown: (...of) => Effect.tap(store.shown(...of), () => once) }),
  );
  return Layer.effect(History, makeHistory()).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.effect(ItemStore, items).pipe(Layer.provide(ItemStoreLive)),
        Layer.effect(TurnStore, turns).pipe(Layer.provide(TurnStoreLive)),
        ThreadStoreLive,
        ThreadInboxLive,
        BranchStoreLive,
        SessionStoreLive,
        TellingStoreLive,
        PluginRegistryLive,
      ),
    ),
  );
};

/** What is known of a turn: one that goes on may still have its answer to come. */
const isWhole = ({ state, items }: Thread.Turn): boolean => {
  const last = items.at(-1)?.content;
  return state === "running" || (last?._tag === "Assistant" && last.text === "the answer");
};

it.live("says of no turn that it is over without what was said last in it, also while that is written", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const history = yield* History;
        const id = yield* begin;
        const session = yield* sessionOf(id);
        const branch = yield* history.branch(id);
        /** Reads what is new of a turn that goes on, while it ends, and `more` after it. */
        const readAsItEnds = Effect.fnUntraced(function* (more: ReadonlyArray<EngineEvent>) {
          yield* history.record(session, [yield* sent(id, { _tag: "User", text: "go" })]);
          const working = yield* lastPosition(id);
          const ends = history.record(session, [item(`last ${working}`, answer("the answer")), done, ...more]);
          const { turns } = yield* Effect.flatMap(History, (reading) => reading.turnsSince(branch, working)).pipe(
            Effect.provide(readsWhile(ends)),
          );
          return turns.map((turn) => ({ ordinal: turn.ordinal, isWhole: isWhole(turn) }));
        });
        const alone = yield* readAsItEnds([]);
        const next = [yield* sent(id, { _tag: "User", text: "and then" }), item("next", answer("the answer")), done];
        const withNext = yield* readAsItEnds(next);
        return { alone, withNext, after: (yield* turnsOf(id)).map(({ state }) => state) };
      }),
    );
    expect(seen.alone).toEqual([{ ordinal: 1, isWhole: true }]);
    // Whoever does not know of the next one yet hears of it later.
    expect(seen.withNext[0]).toEqual({ ordinal: 2, isWhole: true });
    expect(seen.withNext.every((turn) => turn.isWhole)).toBe(true);
    expect(seen.after).toEqual(["done", "done", "done"]);
  }),
);

it.effect("finds what was said between two places or since a time, and apart from that what agents wrote", () =>
  run(
    Effect.gen(function* () {
      const history = yield* History;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* begin;
      const by = yield* sessionOf(id);
      const teller = { threadId: id, title: "t", isAwaited: false };
      yield* talk(id, "one");
      yield* TestClock.adjust("1 minute");
      yield* history.record(by, [
        yield* sent(id, { _tag: "User", text: "do it", from: "agent", by: teller }),
        item("told", answer("Done.")),
        done,
      ]);
      yield* TestClock.adjust("1 minute");
      yield* talk(id, "two");
      yield* talk(id, "three");
      const all = yield* history.exchanges(id, { most: 9 });
      const second = all[1];
      // Somebody outside has a hand in the turn that the last word follows.
      yield* sql`
        UPDATE turns SET ceiling = ${JSON.stringify([{ id: "a-token", name: "Watchtower" }])}::text::jsonb
        WHERE ordinal = 3 AND branch_id = ${yield* history.branch(id)}
      `;
      const textsOf = (wanted: Partial<Parameters<typeof history.exchanges>[1]>) =>
        Effect.map(history.exchanges(id, { most: 9, ...wanted }), (found) =>
          found.map(({ said: { content } }) => (content._tag === "User" ? content.text : content._tag)),
        );
      const at = second?.said.position;
      const seen = {
        ofAgents: yield* textsOf({ isOfAgents: true }),
        before: yield* textsOf({ before: at }),
        after: yield* textsOf({ after: at }),
        since: yield* textsOf({ since: second?.sentAt }),
        afterOthers: (yield* history.exchanges(id, { most: 9 })).map(({ isAfterOthers }) => isAfterOthers),
      };
      expect(seen).toEqual({
        ofAgents: ["do it"],
        before: ["one"],
        after: ["three"],
        since: ["two", "three"],
        afterOthers: [false, false, true],
      });
    }),
  ),
);

it.effect("has beside what the person sent what they had read of the agent by then", () =>
  run(
    Effect.gen(function* () {
      const history = yield* History;
      const id = yield* begin;
      const by = yield* sessionOf(id);
      yield* talk(id, "one");
      // The agent goes on while this waits for it.
      const waiting = yield* sent(id, { _tag: "User", text: "yes" });
      yield* history.record(by, [item("later", answer("Shall I sink the boat?"))]);
      yield* TestClock.adjust("1 second");
      yield* history.record(by, [waiting, done]);
      yield* history.record(by, [
        yield* sent(id, { _tag: "User", text: "of an agent", from: "agent" }),
        item("calls", answer("", { toolCalls: [{ callId: CallId.make("c1"), name: "ask_person", arguments: {} }] })),
        item("result", {
          _tag: "ToolResult",
          callId: CallId.make("c1"),
          name: "ask_person",
          text: "The person answered.",
          isError: false,
          byPerson: [],
        }),
        done,
      ]);
      yield* talk(id, "two");
      const told = (yield* history.exchanges(id, { most: 9 })).map(({ said: { content }, after }) => [
        "text" in content ? content.text : content._tag,
        after.map((one) => ("text" in one.content ? one.content.text : "")),
      ]);
      expect(told).toEqual([
        ["one", []],
        ["yes", ["re: one"]],
        ["The person answered.", []],
        ["two", ["Shall I sink the boat?"]],
      ]);
      // It counts from when it was sent, and not from when its agent had it.
      const [, waited] = yield* history.exchanges(id, { most: 9 });
      expect(waited?.sentAt).toBeLessThan(waited?.said.createdAt ?? 0);
      expect(yield* history.exchanges(id, { most: 1 })).toHaveLength(1);
      // In a service it may be one of several, as not all goes there.
      yield* history.record(by, [yield* sent(id, { _tag: "User", text: "three", via: { name: "Quay" } }), done]);
      expect((yield* history.exchanges(id, { most: 1 }))[0]?.after).toHaveLength(3);
    }),
  ),
);

it.live("batches item and part inserts without re-sending payloads per row", () =>
  run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const history = yield* History;
      const items = yield* ItemStore;
      const id = yield* begin;
      const branchId = yield* history.branch(id);
      const longA = "a".repeat(4500);
      const longB = "b".repeat(4500);
      const batch = [
        { branchId, position: 1, content: { _tag: "User" as const, text: longA }, at: "2026-01-01T00:00:00Z" },
        { branchId, position: 2, content: answer(longB, { thinking: longA }) },
        { branchId, position: 3, content: { _tag: "User" as const, text: longB } },
        { branchId, position: 4, content: answer(`${longA}1`, { thinking: `${longB}2` }) },
        { branchId, position: 5, content: { _tag: "User" as const, text: "short" } },
      ];
      const emptyStatements: Array<string> = [];
      yield* storeItems([]).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.sync(() => {
            emptyStatements.push(statement.compile()[0]);
            return statement;
          }),
        ),
      );
      expect(emptyStatements).toEqual([]);

      const compiled: Array<readonly [string, ReadonlyArray<unknown>]> = [];
      yield* storeItems(batch).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.sync(() => {
            compiled.push(statement.compile());
            return statement;
          }),
        ),
      );
      // 1 contents upsert + 1 items bulk insert + 1 item_parts bulk insert (instead of 1 + 5 + 6 = 12).
      expect(compiled).toHaveLength(3);
      const [partsSql = "", partsParams = []] = compiled[2] ?? [];
      expect(partsSql).toContain("INSERT INTO item_parts");
      expect(partsSql).not.toContain("sha256(");
      const partByteParams = partsParams.filter((param): param is Uint8Array => param instanceof Uint8Array);
      expect(partByteParams).toHaveLength(6);
      expect(partByteParams.every((bytes) => bytes.byteLength === 32)).toBe(true);

      const stored = yield* items.read({ writtenOn: branchId }, {});
      expect(stored.map(({ position, content }) => ({ position, content }))).toEqual(
        batch.map(({ position, content }) => ({ position, content })),
      );
      expect(stored[0]?.createdAt).toBe(Date.parse("2026-01-01T00:00:00Z"));
      const mismatched = yield* sql`SELECT 1 FROM contents WHERE hash <> sha256(bytes)`;
      expect(mismatched).toEqual([]);
    }),
  ),
);

it.live("has an agent go on once after its server ended in an answer, and again once it has got further", () =>
  run(
    Effect.gen(function* () {
      const id = yield* begin;
      const history = yield* History;
      const session = yield* sessionOf(id);
      const restart = { _tag: "Restart", calls: [], said: [] } as const;
      let names = 0;
      const cutOff = Effect.suspend(() => {
        names += 1;
        return history.record(session, [
          item(`half ${names}`, answer("half an", { stopped: true })),
          { _tag: "Ended", state: "failed", reason: "It stopped", isCutOff: true },
        ]);
      });
      const shown = Effect.map(itemsOf(id), (all) =>
        all.map(({ content }) => (content._tag === "Failure" ? (content.goesOn ?? "waits") : content._tag)),
      );

      yield* history.record(session, [yield* sent(id, { _tag: "User", text: "tea" })]);
      yield* cutOff;
      // What the model does not know is not kept: it writes all of it anew.
      expect(yield* shown).toEqual(["User", true]);
      yield* history.record(session, [yield* sent(id, restart)]);
      yield* cutOff;
      expect((yield* shown).slice(2)).toEqual(["Restart", "Assistant", "waits"]);
      yield* history.record(session, [
        yield* sent(id, { ...restart, after: "failed" }),
        item("call", answer("", { toolCalls: [{ callId: CallId.make("c"), name: "boil", arguments: {} }] })),
        item("result", { _tag: "ToolResult", callId: CallId.make("c"), name: "boil", text: "hot", isError: false }),
      ]);
      yield* cutOff;
      expect((yield* shown).slice(5)).toEqual(["Restart", "Assistant", "ToolResult", true]);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO thread_orders (thread_id, what, created_at) VALUES (${id}, '{"_tag":"Stopped"}', ${yield* now})`;
      yield* history.record(session, [yield* sent(id, { _tag: "User", text: "more" })]);
      yield* cutOff;
      expect((yield* shown).slice(9)).toEqual(["User", "Assistant", "waits"]);
    }),
  ),
);
