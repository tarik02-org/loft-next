// @module-tag database
import { fromPieces, inPieces } from "@loft/domain/LivePiece";
import type { ThreadNews } from "@loft/domain/LivePiece";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { chooseVersion } from "../src/actions/turning.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { withoutStatus } from "./support/threads.ts";

type Turns = Extract<Thread.ThreadEvent, { readonly _tag: "Turns" }>;

/** What somebody hears who has the thread open, or opens it, until something is so. */
const heard = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  known: Thread.Cursor | null,
  until: (turns: ReadonlyArray<Turns>) => boolean,
  isListening?: Latch.Latch,
) {
  const seen: Array<Turns> = [];
  yield* (yield* ThreadEvents).after(id, known).pipe(
    Stream.tap(() => isListening?.open ?? Effect.void),
    Stream.takeUntil((event) => {
      if (event._tag === "Turns") {
        seen.push(event);
      }
      return until(seen);
    }),
    Stream.runDrain,
    waitFor(`what is to be heard of thread ${id}`),
  );
  return seen;
});
const itemsIn = (events: ReadonlyArray<Turns>) => events.flatMap(({ turns }) => turns.flatMap(({ items }) => items));
const textsIn = (events: ReadonlyArray<Turns>) =>
  withoutStatus(itemsIn(events)).map(({ content }) => ("text" in content ? content.text : content._tag));
const cursorOf = (events: ReadonlyArray<Turns>): Thread.Cursor => ({
  branchId: events.at(-1)?.branchId ?? Thread.BranchId.make(""),
  position: itemsIn(events).at(-1)?.position ?? 0,
});
const hasEnded = (events: ReadonlyArray<Turns>) => {
  const state = events.at(-1)?.turns.at(-1)?.state;
  return state !== undefined && state !== "running";
};
const edit = Effect.fnUntraced(function* (id: Thread.ThreadId, position: number, text: string) {
  yield* (yield* Threads).edit(id, { position, message: { text, attachmentIds: [] } });
});

const saying = (text: string): Thread.Live => ({
  partial: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null },
  tools: [],
});
const textsOf = (events: ReadonlyArray<Thread.ThreadEvent | ThreadNews>) =>
  events.flatMap((event) => (event._tag === "Live" && event.live.partial !== null ? [event.live.partial.text] : []));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells who follows a thread each item once, and that a turn ended", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const opened = yield* heard(id, null, hasEnded);
      const following = yield* Effect.forkChild(
        heard(id, cursorOf(opened), (events) => textsIn(events).length >= 2 && hasEnded(events)),
      );
      yield* say(id, "more");
      const news = yield* Fiber.join(following);
      expect(opened[0]?.after).toBe(0);
      expect(textsIn(news)[0]).toBe("more");
      const positions = itemsIn([...opened, ...news]).map(({ position }) => position);
      expect(positions).toEqual([...new Set(positions)].toSorted((one, other) => one - other));
      expect(news.every(({ branchId }) => branchId === opened[0]?.branchId)).toBe(true);
    }),
  );

  it.effect("tells of a message before its agent has it, and never of none in between, also who comes anew", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const threads = yield* Threads;
      const events = yield* ThreadEvents;
      const sentAs = "sent:waits";
      yield* threads.enqueue(id, { source: "user", text: "wait for me", key: sentAs });
      const isIt = ({ content }: { readonly content: Thread.ItemContent }) =>
        content._tag === "User" && content.sentAs === sentAs;
      const [opened] = yield* events.after(id, null).pipe(
        Stream.filter(({ _tag }) => _tag === "State"),
        Stream.take(1),
        Stream.runCollect,
      );
      expect(opened).toMatchObject({ state: "running", waiting: [{ content: { text: "wait for me", sentAs } }] });
      let [isWaiting, isItem] = [false, false];
      const seen: Array<string> = [];
      const isOpen = yield* Latch.make();
      const following = yield* events.after(id, null).pipe(
        Stream.takeUntil((event) => {
          if (event._tag === "Turns") {
            isItem ||= event.turns.some(({ items }) => items.some(isIt));
          } else if (event._tag === "State") {
            isWaiting = event.waiting?.some(isIt) === true;
            seen.push(isItem ? "item" : isWaiting ? "waits" : "nothing");
          }
          return isItem && !isWaiting && event._tag === "State";
        }),
        Stream.tap(() => isOpen.open),
        Stream.runDrain,
        waitFor("the message to be taken"),
        Effect.forkChild,
      );
      yield* isOpen.await;
      yield* (yield* AgentRunner).wake(id);
      yield* Fiber.join(following);
      expect([...new Set(seen)]).toEqual(["waits", "item"]);
    }),
  );

  it.effect("says from where on a thread is another one after an edit, to who follows and to who was away", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const start = cursorOf(yield* heard(id, null, hasEnded));
      const said = yield* say(id, "to be edited");
      const known = cursorOf(yield* heard(id, null, hasEnded));
      const isListening = yield* Latch.make();
      const following = yield* Effect.forkChild(heard(id, known, (events) => events.length >= 2, isListening));
      yield* isListening.await;
      yield* edit(id, said[0]?.position ?? 0, "edited");
      const now = yield* Fiber.join(following);
      yield* (yield* AgentRunner).wake(id);
      const later = yield* heard(id, known, (events) => hasEnded(events) && textsIn(events).length >= 2);
      const shared = start.position;
      const live = now[1];
      const away = later;
      const isOther = later[0]?.branchId !== known.branchId;
      expect(live).toMatchObject({ after: shared });
      expect(itemsIn(live === undefined ? [] : [live])).toEqual([]);
      expect(isOther).toBe(true);
      expect(away[0]?.after).toBe(shared);
      expect(textsIn(away)).toEqual(["edited", expect.stringContaining("edited")]);
    }),
  );

  it.effect("goes back to a version that ends further up, and tells all of it that the other does not show", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { id } = yield* thread();
      const shared = cursorOf(yield* heard(id, null, hasEnded));
      const said = yield* say(id, "first version");
      const before = yield* heard(id, null, hasEnded);
      yield* edit(id, said[0]?.position ?? 0, "second version");
      yield* say(id, "and more");
      const known = cursorOf(yield* heard(id, null, hasEnded));
      const isListening = yield* Latch.make();
      const following = yield* Effect.forkChild(heard(id, known, (events) => events.length >= 2, isListening));
      yield* isListening.await;
      const [place] = (yield* threads.versions(id)).places;
      yield* chooseVersion(id, place?.branchIds[0] ?? Thread.BranchId.make(""));
      const first = (yield* Fiber.join(following))[1];
      expect(first).toMatchObject({ after: shared.position, branchId: before[0]?.branchId });
      expect(textsIn(first === undefined ? [] : [first])).toEqual([
        "first version",
        expect.stringContaining("first version"),
      ]);
    }),
  );

  it.effect("begins anew for who may have that and has missed more than a page, and tells all others everything", () =>
    Effect.gen(function* () {
      const events = yield* ThreadEvents;
      const { id } = yield* thread();
      const early = cursorOf(yield* heard(id, null, hasEnded));
      const edited = (yield* say(id, "to be edited"))[0]?.position ?? 0;
      const old = cursorOf(yield* heard(id, null, hasEnded));
      yield* edit(id, edited, "edited");
      yield* (yield* AgentRunner).wake(id);
      for (let count = 1; count <= 10; count += 1) {
        yield* say(id, `more ${count}`);
      }
      const firstOf = (known: Thread.Cursor, mayBeginAnew?: boolean) =>
        events.after(id, known, undefined, mayBeginAnew).pipe(
          Stream.filter((event) => event._tag === "Turns"),
          Stream.take(1),
          Stream.runCollect,
          waitFor("the first page"),
          Effect.map(([event]) => event),
        );
      const anew = yield* firstOf(early, true);
      const ofOther = yield* firstOf(old, true);
      const whole = yield* firstOf(early);
      const late =
        anew === undefined ? early : { branchId: anew.branchId, position: itemsIn([anew])[1]?.position ?? 0 };
      const few = yield* firstOf(late, true);

      expect(anew).toMatchObject({ isAnew: true });
      expect(anew?.turns).toHaveLength(10);
      expect(textsIn(anew === undefined ? [] : [anew])[0]).toBe("more 1");
      // Also who had a version that the thread does not show any more.
      expect(ofOther).toEqual(anew);
      expect(whole).toMatchObject({ after: early.position });
      expect(whole?.isAnew).toBeUndefined();
      expect(textsIn(whole === undefined ? [] : [whole])[0]).toBe("edited");
      expect(few).toMatchObject({ after: late.position });
      expect(few?.isAnew).toBeUndefined();
    }),
  );

  it.effect(
    "begins with all that is live for who comes in the middle of an answer, and tells the others only what is new",
    () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        const events = yield* ThreadEvents;
        const follow = Effect.gen(function* () {
          const news: Array<ThreadNews> = [];
          yield* inPieces(events.after(id, null)).pipe(
            Stream.runForEach((event) => Effect.sync(() => news.push(event))),
            Effect.forkChild,
          );
          yield* Effect.sync(() => news.some(({ _tag }) => _tag === "Live")).pipe(
            waitUntil("the follower to have the beginning", (hasIt) => hasIt),
          );
          return news;
        });
        const tell = Effect.fnUntraced(function* (
          text: string,
          ...followers: ReadonlyArray<ReadonlyArray<ThreadNews>>
        ) {
          const counts = followers.map((news) => textsOf(news).length);
          yield* events.publish({ _tag: "Live", threadId: id, live: saying(text) });
          yield* Effect.sync(() => followers.every((news, index) => textsOf(news).length > (counts[index] ?? 0))).pipe(
            waitUntil(`"${text}" to be told`, (isTold) => isTold),
          );
        });
        const first = yield* follow;
        yield* tell("One", first);
        yield* tell("One two", first);
        const second = yield* follow;
        yield* tell("One two three", first, second);
        const read = yield* Effect.forEach([first, second], (news) =>
          Effect.map(Stream.runCollect(fromPieces(Stream.fromIterable(news))), textsOf),
        );
        const early = textsOf(first);
        const late = textsOf(second);
        expect(early).toEqual(["One", { had: 3, keep: 3, more: " two" }, { had: 7, keep: 7, more: " three" }]);
        expect(late).toEqual(["One two", { had: 7, keep: 7, more: " three" }]);
        expect(read).toEqual([
          ["One", "One two", "One two three"],
          ["One two", "One two three"],
        ]);
      }),
  );
});
