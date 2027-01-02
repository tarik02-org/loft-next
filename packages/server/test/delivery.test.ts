// @module-tag database
import { ask } from "@loft/database/Store";
import { databaseNow } from "@loft/database/time";
import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentSessions } from "../src/agent/AgentSessions.ts";
import { makeDelivery } from "../src/agent/delivery.ts";
import type { Delivery } from "../src/agent/delivery.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { History } from "../src/history/History.ts";
import { UNDECODABLE_IMAGE_NOTE } from "../src/history/render/attachments.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { NOTHING_TOLD } from "./support/nothingTold.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import type { NewMessage } from "../src/threads/Threads.ts";
import { attach, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { makePng } from "./support/kits/png.ts";
import { send, sessionOf } from "./support/kits/writtenThreads.ts";
import { PIXEL } from "./support/plain.ts";

type Session = Parameters<Delivery["deliver"]>[1];

const user = (text: string): NewMessage => ({ source: "user", text, attachmentIds: [] });

/** Nobody stops the agent. */
const goesOn = () => false;

/** A session that does nothing but note what is done with it, and what it is told beside its messages. */
const played = (options: {
  readonly steer?: boolean;
  readonly configured?: "now" | "later";
  readonly beside?: {
    readonly missed?: string;
    readonly equipment?: string;
    readonly before?: string;
    readonly context?: string;
  };
  readonly untold?: string;
}) => {
  const { steer = true, configured = "now", beside = {}, untold } = options;
  const done: Array<string> = [];
  const texts: Array<string> = [];
  const submitted: Array<Parameters<Session["submit"]>[0]> = [];
  const note = (what: string) =>
    Effect.sync(() => {
      done.push(what);
    });
  const said = (text: string | undefined) => (text === undefined ? undefined : { text, told: note(`told ${text}`) });
  const session: Session = {
    lease: { check: Effect.undefined, gone: Deferred.makeUnsafe(), guarded: ask },
    engine: { can: { steer } },
    calls: { heard: () => note("heard") },
    configure: () => Effect.succeed(configured),
    setHasEnvironments: () => undefined,
    choose: () => Effect.void,
    equip: Effect.succeed({
      equipment: NOTHING_TOLD,
      unlisted: "",
      memory: "",
      contributed: [],
      news: Effect.succeed(beside.equipment),
    }),
    recovery: Effect.void,
    called: () => Effect.undefined,
    missed: Effect.succeed(said(beside.missed)),
    untold: Effect.succeed(said(untold)),
    settled: note("settled"),
    sumUpFirst: note("summed up"),
    givenBack: new Set(),
    submit: (message) =>
      Effect.sync(() => {
        done.push("submitted");
        texts.push(message.text);
        submitted.push(message);
      }),
    context: {
      instructed: () => Effect.void,
      news: () =>
        Effect.succeed({
          before: beside.before,
          text: beside.context,
          instructions: undefined,
          told: note(`told ${beside.context ?? "nothing"}`),
        }),
    },
  };
  return { session, done, texts, submitted };
};

/** Hands messages over to a session, and answers with how many still wait. Nobody else runs the thread meanwhile. */
const handOver = Effect.fnUntraced(function* (session: Session, ...messages: ReadonlyArray<NewMessage>) {
  const threads = yield* Threads;
  const { id }: Pick<Thread.Thread, "id"> = yield* thread();
  for (const message of messages) {
    yield* threads.enqueue(id, message);
    yield* ask((yield* ThreadInbox).hold(id));
    yield* threads.setState(id, "idle");
  }
  const { deliver } = yield* makeDelivery();
  const isStale = yield* deliver(id, session, goesOn);
  return { isStale, waiting: (yield* pending(yield* ThreadInbox, id)).length };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks an agent once to go on after its server ended, also if that server ends before it is heard", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const [threads, inbox, history] = [yield* Threads, yield* ThreadInbox, yield* History];
      const { session, submitted } = played({});
      yield* threads.enqueue(id, { source: "restart", restart: { calls: [], said: [] } });
      yield* ask(inbox.hold(id));
      const [waiting] = yield* pending(inbox, id);
      const lost = { ...session, lease: { ...session.lease, guarded: ask } };
      const first = yield* makeDelivery();
      // The engine has it, and the server is gone before anybody writes that down.
      const gone = {
        ...lost,
        submit: (message: Parameters<Session["submit"]>[0]) =>
          Effect.andThen(session.submit(message), Effect.die("gone")),
      };
      yield* Effect.exit(first.deliver(id, gone, goesOn));
      // It may try again itself, as with a session that was lost.
      yield* Effect.exit(first.deliver(id, gone, goesOn));
      expect(submitted.map((message) => message.id)).toEqual([waiting?.id, waiting?.id]);

      const next = yield* makeDelivery();
      yield* next.deliver(id, lost, goesOn);
      expect(submitted).toHaveLength(2);
      // Nor later, as with the next message of a person.
      expect(yield* ask(inbox.retry(id))).toEqual([]);
      expect(yield* pending(inbox, id)).toEqual([]);
      const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: ["Failure"], most: 1 });
      expect(last?.content).toMatchObject({ text: expect.stringContaining("stopped again") });
    }),
  );

  it.effect(
    "tells what came before a message ahead of it, and all else behind it, and notes it as told only then",
    () =>
      Effect.gen(function* () {
        const { session, done, texts } = played({
          beside: { missed: "MISSED", equipment: "EQUIPMENT", before: "INSTRUCTIONS", context: "CONTEXT" },
          untold: "NEWS",
        });
        expect(yield* handOver(session, user("the message itself"))).toEqual({ isStale: false, waiting: 0 });
        const [text = ""] = texts;
        const places = ["MISSED", "INSTRUCTIONS", "the message itself", "EQUIPMENT", "CONTEXT", "NEWS"].map((part) =>
          text.indexOf(part),
        );
        expect(places).not.toContain(-1);
        expect(places).toEqual(places.toSorted((one, other) => one - other));
        // A person's message is heard by the calls that go on once the engine has it, and no sooner.
        expect(done.slice(0, 2)).toEqual(["submitted", "heard"]);
        expect(done.slice(2).toSorted()).toEqual(["told CONTEXT", "told MISSED", "told NEWS"]);
      }),
  );

  it.effect("has an agent at work answer the person who writes to it at once, and nobody else", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { deliver } = yield* makeDelivery();
      const isAskedToSay = Effect.fnUntraced(function* (
        message: NewMessage,
        { isAtWork = true, steer = true }: { readonly isAtWork?: boolean; readonly steer?: boolean } = {},
      ) {
        const { id } = yield* thread();
        const { session, texts } = played({ steer });
        if (isAtWork) {
          const taken = { _tag: "Taken", messageId: yield* send(id, "go"), nativeId: "m1" } as const;
          yield* (yield* History).record(yield* sessionOf(id), [taken]);
        }
        yield* threads.enqueue(id, message);
        yield* deliver(id, session, goesOn);
        expect(texts).toHaveLength(1);
        return texts[0]?.includes("`say`") === true;
      });
      const byPerson = user("which database?");
      expect(yield* isAskedToSay(byPerson)).toBe(true);
      expect(yield* isAskedToSay(byPerson, { isAtWork: false })).toBe(false);
      expect(yield* isAskedToSay(byPerson, { steer: false })).toBe(false);
      // There they hear only its replies.
      expect(yield* isAskedToSay({ source: "user", text: "which database?", via: { name: "Slack" } })).toBe(false);
      expect(yield* isAskedToSay({ source: "automation", text: "It is due", attachmentIds: [], ceiling: null })).toBe(
        false,
      );
    }),
  );

  it.effect("waits for the end of a turn before each message, with an engine that takes none meanwhile", () =>
    Effect.gen(function* () {
      const { session, done } = played({ steer: false });
      yield* handOver(session, user("one"), user("two"));
      expect(done.filter((what) => !what.startsWith("told"))).toEqual(["settled", "submitted", "settled", "submitted"]);
    }),
  );

  it.effect("does not ask an agent for what it has been told already, and forgets that it was to be woken for it", () =>
    Effect.gen(function* () {
      const [nothing, something] = [played({}), played({ untold: "NEWS" })];
      const wake: NewMessage = { source: "event", happenings: [], ceiling: null, begins: true };
      expect(yield* handOver(nothing.session, wake)).toEqual({ isStale: false, waiting: 0 });
      expect(nothing.texts).toEqual([]);
      yield* handOver(something.session, wake);
      expect(something.texts).toEqual(["NEWS"]);
    }),
  );

  it.effect.each([
    ["a message", {}, "submitted"],
    ["a message to be summed up before", { sumUpFirst: true }, "summed up"],
  ] as const)("does nothing more with %s that it read before a person stopped the agent", ([_name, more, what]) =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { deliver } = yield* makeDelivery();
      const { id } = yield* thread();
      yield* threads.enqueue(id, { ...user("one"), ...more });
      yield* ask((yield* ThreadInbox).hold(id));
      yield* threads.setState(id, "idle");
      const [first, second] = [played({}), played({})];
      let looks = 0;
      // As late as it can be: the last look comes right before it is done.
      yield* deliver(id, first.session, () => {
        looks += 1;
        return first.done.length === 0 && looks > 1;
      });
      const waiting = (yield* pending(yield* ThreadInbox, id)).length;
      yield* deliver(id, second.session, goesOn);
      expect(first.done).toEqual([]);
      expect(waiting).toBe(1);
      expect(second.done).toContain(what);
    }),
  );

  it.effect("leaves a message for the new owner if the lease changes during submit", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const inbox = yield* ThreadInbox;
      const threads = yield* Threads;
      yield* threads.enqueue(id, user("one"));
      yield* ask(inbox.hold(id));
      yield* threads.setState(id, "idle");
      const sql = yield* SqlClient.SqlClient;
      const mine = yield* (yield* AgentSessions).get(id);
      const { session } = played({});
      const { deliver } = yield* makeDelivery();
      const stale = {
        ...session,
        lease: mine.lease,
        submit: () =>
          ask(
            Effect.asVoid(
              sql`UPDATE thread_leases SET epoch = epoch + 1, expires_at = ${databaseNow} WHERE thread_id = ${id}`,
            ),
          ),
      };
      expect(yield* Effect.flip(deliver(id, stale, goesOn))).toMatchObject({ _tag: "LeaseLost" });
      expect(yield* pending(inbox, id)).toHaveLength(1);
    }),
  );

  it.effect("hands nothing over to a session that has to be opened again first", () =>
    Effect.gen(function* () {
      const { session, done } = played({ configured: "later" });
      expect(yield* handOver(session, user("one"), user("two"))).toEqual({ isStale: true, waiting: 2 });
      expect(done).toEqual([]);
    }),
  );

  it.effect("has an agent work by what was set while calls of an earlier process still went on", () =>
    Effect.gen(function* () {
      const { session } = played({});
      const told: Array<string> = [];
      const { id, projectId } = yield* thread();
      const settled = (yield* Projects).configure(projectId, { instructions: "Answer in rhymes." });
      const { prepare } = yield* makeDelivery();
      yield* prepare(id, {
        ...session,
        recovery: Effect.asVoid(Effect.orDie(settled)),
        configure: ({ instructions }) =>
          Effect.sync(() => {
            told.push(instructions);
            return "now" as const;
          }),
      });
      expect(told).toEqual([expect.stringContaining("Answer in rhymes.")]);
    }),
  );

  it.effect("does not hand over a message by what was set before it, however close it comes behind another one", () =>
    Effect.gen(function* () {
      const seen: Array<readonly [string, boolean]> = [];
      const { id, projectId } = yield* thread();
      const [threads, projects] = [yield* Threads, yield* Projects];
      const inbox = yield* ThreadInbox;
      const { deliver } = yield* makeDelivery();
      const { session } = played({});
      /** Nobody else runs the thread meanwhile. */
      const write = Effect.fnUntraced(function* (text: string) {
        yield* threads.enqueue(id, user(text));
        yield* ask(inbox.hold(id));
        yield* threads.setState(id, "idle");
      });
      const changed = Effect.gen(function* () {
        yield* projects.configure(projectId, { instructions: "Answer in rhymes." });
        yield* write("after the change");
      });
      let isChanged = false;
      let instructions = "";
      const watched: Session = {
        ...session,
        // It is known by now what is set, and not yet asked which messages wait.
        configure: (settings) =>
          Effect.gen(function* () {
            instructions = settings.instructions;
            if (!isChanged) {
              isChanged = true;
              yield* Effect.orDie(changed);
            }
            return "now" as const;
          }),
        submit: ({ text }) =>
          Effect.sync(() => {
            seen.push([text, instructions.includes("Answer in rhymes.")]);
          }),
      };
      yield* write("before the change");
      const waiting: Array<number> = [];
      // As the run of each does.
      while (waiting.length < 2) {
        yield* deliver(id, watched, goesOn);
        waiting.push((yield* pending(yield* ThreadInbox, id)).length);
      }
      expect(seen).toEqual([
        [expect.stringContaining("before the change"), false],
        [expect.stringContaining("after the change"), true],
      ]);
      expect(waiting).toEqual([1, 0]);
    }),
  );

  it.effect("omits corrupt image attachments from prompt images and keeps them as plain files with a note", () =>
    Effect.gen(function* () {
      const { session, submitted } = played({});
      const corrupt8x8 = yield* makePng({ varied: true, sliceIdat: 6 });
      const corrupt = yield* attach("corrupt.png", corrupt8x8, "image/png");
      const valid = yield* attach("pixel.png", PIXEL, "image/png");
      yield* handOver(session, { source: "user", text: "check these", attachmentIds: [corrupt.id, valid.id] });
      expect(submitted).toHaveLength(1);
      expect(submitted[0]?.images).toEqual([{ mimeType: "image/png", bytes: PIXEL }]);
      expect(submitted[0]?.text).toContain("/attachments/corrupt.png");
      expect(submitted[0]?.text).toContain(UNDECODABLE_IMAGE_NOTE);
      expect(submitted[0]?.text).toContain("/attachments/pixel.png");
    }),
  );

  it.effect("resolves the saved path when an image-only outcome carries a corrupt image", () =>
    Effect.gen(function* () {
      const { session, submitted } = played({});
      const { id, projectId } = yield* thread();
      const [attachments, threads] = [yield* Attachments, yield* Threads];
      const callId = CallId.make("c1");
      const bytes = yield* makePng({ varied: true, sliceIdat: 6 });
      yield* attachments.see([{ name: "corrupt-outcome.png", mimeType: "image/png", bytes }], projectId, {
        threadId: id,
        callId,
      });
      const seen = (yield* attachments.seenBy(id, callId)).get(callId) ?? [];
      yield* threads.enqueue(id, {
        source: "call",
        outcome: {
          callId,
          call: "call-1",
          name: "read",
          state: "done",
          text: "[Image]",
          images: seen,
        },
      });
      yield* ask((yield* ThreadInbox).hold(id));
      yield* threads.setState(id, "idle");
      const { deliver } = yield* makeDelivery();
      yield* deliver(id, session, goesOn);
      expect(submitted).toHaveLength(1);
      expect(submitted[0]?.images).toEqual([]);
      expect(submitted[0]?.text).toMatch(/\/attachments\/seen\/\d{4}-\d\d-\d\d\/corrupt-outcome\.png/);
      expect(submitted[0]?.text).toContain("couldn't be decoded");
    }),
  );
});
