// @module-tag database
import { ask as askStore } from "@loft/database/Store";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import { ModelId } from "@loft/domain/Model";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Engines } from "../src/engines/Engines.ts";
import { pending as waitingForAgent, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Projects } from "../src/projects/Projects.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { Threads } from "../src/threads/Threads.ts";
import {
  askedFor,
  environment,
  quiet,
  removeProject,
  say,
  settled as atRest,
  start,
  thread,
  zone,
} from "./support/loft/acting.ts";
import { profile, provide, startWith } from "./support/kits/modelKit.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { childrenOf, itemsOf, lastPosition, linkTo, projectIn } from "./support/threads.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

const tell = (id: Thread.ThreadId, message: string, more: { readonly wait?: boolean; readonly wake?: boolean } = {}) =>
  call("tell_thread", { thread: linkTo(id), message, ...more });
/** What agents wrote to it, once it rests with so many of these. */
const toldIn = Effect.fnUntraced(function* (id: Thread.ThreadId, count: number) {
  const found = Effect.gen(function* () {
    const { state } = yield* (yield* Threads).get(id);
    const told = (yield* itemsOf(id)).flatMap(({ content }) =>
      content._tag === "User" && content.from === "agent" ? [content] : [],
    );
    return { state, told };
  });
  const { told } = yield* found.pipe(
    waitUntil(
      `thread ${id} at rest with ${count} messages of agents`,
      (now) => now.state !== "running" && now.told.length >= count,
    ),
  );
  return told;
});
/** Two threads, each in a project of its own inside one with these settings, called as the thread is: `test`. */
const inProject = Effect.fnUntraced(function* () {
  const { id: zoneId } = yield* zone;
  const project = yield* projectIn(zoneId, { name: "Harbour" });
  return { project, asker: yield* thread([], project.id), other: yield* thread([], project.id) };
});
const askedOf = (id: Thread.ThreadId) =>
  Effect.flatMap(Requests, ({ ofThread }) =>
    Effect.map(ofThread(id), (all) => all.filter(({ answer }) => answer === null)),
  ).pipe(waitUntil(`a request of thread ${id}`, (open) => open.length > 0));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("leaves a message without waking either thread or asking for an answer", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      const threads = yield* Threads;
      yield* threads.update(other.id, { settled: true, level: "read" });
      const result = resultOf(yield* say(asker.id, tell(other.id, "High tide at noon", { wake: false })));
      expect(result).toMatchObject({ isError: false, text: expect.stringContaining("without waking") });
      expect(yield* askStore((yield* ThreadInbox).questions(other.id))).toEqual([]);
      expect(yield* (yield* Waiting).of(other.id)).toEqual([]);
      expect(yield* threads.get(other.id)).toMatchObject({ state: "idle", closedAt: expect.anything() });
      expect(yield* itemsOf(other.id)).toHaveLength(2);
      const answer = { threadId: asker.id, title: "Pilot", state: "done", text: "Clear" } as const;
      yield* threads.report(other.id, crypto.randomUUID(), answer);
      yield* (yield* AgentRunner).wake(other.id);
      const together = yield* atRest(other.id, 2);
      expect(together.map(({ content }) => content).filter(({ _tag }) => _tag === "User")).toMatchObject([
        { text: "High tide at noon", by: { threadId: asker.id, isAwaited: false } },
      ]);
      const next = yield* say(other.id, "Plan the crossing");
      expect(next.filter(({ content }) => content._tag === "Assistant")).toHaveLength(1);
      expect(next.map(({ content }) => content).filter(({ _tag }) => _tag === "User")).toMatchObject([
        { text: "Plan the crossing" },
      ]);
      expect(reportsIn(yield* itemsOf(asker.id))).toEqual([]);
      expect(yield* askStore((yield* ThreadInbox).wokeAt(other.id, 0, 1))).toEqual([]);
    }),
  );

  it.effect("refuses to wait or continue without waking", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      const wait = resultOf(yield* say(asker.id, tell(other.id, "When?", { wake: false, wait: true })));
      const resume = resultOf(
        yield* say(asker.id, call("tell_thread", { thread: linkTo(other.id), wake: false, continue: true })),
      );
      for (const result of [wait, resume]) {
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("wake: false") });
      }
      expect(yield* waitingForAgent(yield* ThreadInbox, other.id)).toEqual([]);
      expect(yield* itemsOf(other.id)).toHaveLength(2);
    }),
  );

  it.effect("leaves a note for a finished subagent without giving it another task", () =>
    Effect.gen(function* () {
      const parent = yield* thread();
      yield* start(parent.id, "& Check the pier");
      yield* quiet(parent.id, 1);
      const child = yield* Effect.fromNullishOr((yield* childrenOf(parent.id))[0]);
      const result = resultOf(yield* say(parent.id, tell(child.id, "Mind the tide", { wake: false })));
      expect(result?.isError).toBe(false);
      expect(yield* (yield* Waiting).of(parent.id)).toEqual([]);
      expect(yield* waitingForAgent(yield* ThreadInbox, child.id)).toMatchObject([
        { message: { text: "Mind the tide", by: { isAwaited: false } } },
      ]);
    }),
  );

  const question = call(ASK_TOOL, { questions: [{ name: "Port", question: "Which port?" }] });

  for (const when of [undefined, "next_turn"]) {
    it.effect(`leaves the turn running and switches on the next one (${when ?? "default"})`, () =>
      Effect.gen(function* () {
        const { asker, other } = yield* inProject();
        const { apis, model } = yield* provide({ next: { protocol: "openai-completions" } });
        const { id } = yield* askedFor(other.id, question);
        const change = { thread: linkTo(other.id), model: model("next"), harness: "Pi", when, continue: true };
        expect(resultOf(yield* say(asker.id, call("tell_thread", change)))).toMatchObject({ isError: false });
        expect(apis.asked).toHaveLength(0);
        yield* (yield* Requests).answer(id, { _tag: "Said", said: [{ chosen: [], words: "North" }] });
        yield* atRest(other.id, 0);
        yield* say(other.id, "Check the pier");
        expect(apis.asked.at(-1)).toMatchObject({ model: "next", text: expect.stringContaining("Check the pier") });
      }),
    );
  }

  it.effect("interrupts only after approval and continues the stopped turn on the new profile", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      const { apis, model } = yield* provide({ next: { protocol: "openai-completions" } });
      const next = yield* profile({ model: model("next") });
      const threads = yield* Threads;
      yield* threads.update(other.id, { level: "full" }, "person");
      const pending = yield* askedFor(other.id, question);
      const to = { thread: linkTo(other.id), profile: next.name, when: "now" };
      const approval = yield* askedFor(asker.id, call("tell_thread", { ...to, continue: true }));
      expect(approval.ask).toMatchObject({
        action: { kind: "thread.escalate", detail: expect.stringContaining("Stop") },
      });
      const requests = yield* Requests;
      expect(yield* requests.ofThread(other.id)).toMatchObject([{ id: pending.id, answer: null }]);
      yield* requests.answer(approval.id, { _tag: "Approved" });
      yield* atRest(asker.id, 0);
      const items = yield* atRest(other.id, 0);
      expect(items.map(({ content }) => content).filter(({ _tag }) => _tag === "Restart")).toMatchObject([
        { after: "stopped" },
      ]);
      expect(apis.asked.map((request) => request.model)).toEqual(["next"]);
      expect(yield* threads.get(other.id)).toMatchObject({ profile: { id: next.id } });
    }),
  );

  it.effect("requires a switch and a wake to interrupt with a message", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      const { apis, model } = yield* provide({ next: { protocol: "openai-completions" } });
      yield* askedFor(other.id, question);
      const to = { thread: linkTo(other.id), message: "Check the pier", when: "now", wait: false };
      const change = { ...to, model: model("next"), harness: "Pi" };
      for (const input of [to, { ...change, wake: false }]) {
        expect(resultOf(yield* say(asker.id, call("tell_thread", input)))).toMatchObject({
          isError: true,
          text: expect.stringContaining('when: "now"'),
        });
      }
      yield* (yield* Threads).enqueue(other.id, { source: "user", text: "Mind the crane" });
      const sent = resultOf(yield* say(asker.id, call("tell_thread", change)));
      expect(sent).toMatchObject({ isError: false });
      expect(sent?.text).not.toMatch(/Which port|once the person/);
      expect(yield* toldIn(other.id, 1)).toMatchObject([{ text: to.message }]);
      expect(apis.asked.at(-1)).toMatchObject({ model: "next", text: expect.stringContaining(to.message) });
      expect(apis.asked.some(({ text }) => text.includes("Mind the crane"))).toBe(true);
    }),
  );

  it.effect("changes the harness before the message reaches the model", () =>
    Effect.gen(function* () {
      yield* (yield* Engines).register(makeSimpleEngine({ store: new Map() }));
      const asker = yield* thread();
      const other = yield* startWith(ModelId.make("simple/echo"), "hello", { projectId: asker.projectId });
      expect(other.engine).toBe("simple");
      yield* projectSays(asker.projectId, ofOwn("threads", "ask"));
      const { model, apis } = yield* provide({ second: { protocol: "openai-completions" } });
      yield* start(
        asker.id,
        call("tell_thread", {
          thread: linkTo(other.id),
          model: model("second"),
          harness: "Pi",
          when: "now",
          message: "Check the pier",
          wait: false,
        }),
      );
      const request = yield* Effect.fromNullishOr((yield* askedOf(asker.id))[0]);
      expect((yield* (yield* Threads).get(other.id)).model).toBe(other.model);
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(request.ask).toMatchObject({
        action: { kind: "thread.tell", detail: expect.stringContaining(model("second")) },
      });
      expect(yield* toldIn(other.id, 1)).toMatchObject([{ text: "Check the pier" }]);
      expect(apis.asked.at(-1)).toMatchObject({ model: "second", text: expect.stringContaining("Check the pier") });
    }),
  );

  it.effect("continues a turn that waits for a limit with a different profile and no new message", () =>
    Effect.gen(function* () {
      const asker = yield* thread();
      const { apis, model } = yield* provide({
        first: { protocol: "openai-completions" },
        next: { protocol: "openai-completions" },
      });
      const first = yield* profile({ model: model("first"), options: { retries: 0 } });
      const next = yield* profile({ model: model("next") });
      apis.failing.push({ status: 429, body: JSON.stringify({ error: { message: "Quota exhausted" } }) });
      const threads = yield* Threads;
      const { id } = yield* threads.start("user", {
        place: { projectId: asker.projectId },
        model: { profile: first.id },
        effort: null,
        title: "made here",
        message: { text: "hello", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(id);
      yield* threads.get(id).pipe(waitUntil("the wait for the limit", (one) => one.pendingFailover !== undefined));
      const position = yield* lastPosition(id);
      const result = resultOf(
        yield* say(asker.id, call("tell_thread", { thread: linkTo(id), profile: next.name, continue: true })),
      );
      expect(result).toMatchObject({ isError: false });
      const after = yield* atRest(id, position);
      expect(
        after.map(({ content }) => content).filter(({ _tag }) => _tag === "Restart" || _tag === "User"),
      ).toMatchObject([{ _tag: "Restart", after: "failed" }]);
      expect(apis.asked.map((request) => request.model)).toEqual(["first", "next"]);
      expect(yield* threads.get(id)).toMatchObject({ state: "idle", profile: { id: next.id } });
    }),
  );

  it.effect("refuses an empty tell and sends nothing for an unknown model", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      const to = { thread: linkTo(other.id) };
      const invalid = resultOf(
        yield* say(asker.id, call("tell_thread", { ...to, model: "missing-model", message: "do not send" })),
      );
      const empty = resultOf(yield* say(asker.id, call("tell_thread", to)));
      expect(invalid).toMatchObject({ isError: true, text: expect.stringContaining("no model") });
      expect(empty).toMatchObject({ isError: true, text: expect.stringContaining("continue") });
      expect(yield* itemsOf(other.id)).toHaveLength(2);
    }),
  );

  it.effect("writes to a thread of another project, which says who wrote, and gets its answer once", () =>
    Effect.gen(function* () {
      const [threads, projects] = [yield* Threads, yield* Projects];
      const { asker, other } = yield* inProject();
      yield* threads.update(other.id, { settled: true });
      yield* projects.update(other.projectId, { settled: true });
      const result = resultOf(yield* say(asker.id, tell(other.id, "What did you find?")));
      const reports = reportsIn(yield* quiet(asker.id, 1));
      const told = yield* toldIn(other.id, 1);
      const { closedAt } = yield* threads.get(other.id);
      const { settled } = yield* projects.get(other.projectId);
      // What a person asks there is between them and that agent.
      yield* say(other.id, "and more");
      const seen = {
        asker,
        other,
        result,
        reports,
        told,
        closedAt,
        settled,
        later: reportsIn(yield* itemsOf(asker.id)),
      };
      expect(seen.result).toMatchObject({ isError: false });
      expect(seen.result?.text).toContain(linkTo(seen.other.id));
      expect(seen.told).toMatchObject([
        { text: "What did you find?", by: { threadId: seen.asker.id, title: seen.asker.title, isAwaited: true } },
      ]);
      expect(seen.reports).toMatchObject([
        { threadId: seen.other.id, isThread: true, state: "done", text: expect.stringContaining("What did you find?") },
      ]);
      expect(seen.later).toHaveLength(1);
      expect([seen.closedAt, seen.settled]).toEqual([null, null]);
    }),
  );

  it.effect("reaches no thread of another zone, and none at all where a policy forbids it", () =>
    Effect.gen(function* () {
      const secret = yield* thread([yield* environment((yield* zone).id)]);
      const mine = yield* thread([yield* environment((yield* zone).id)]);
      const beyond = resultOf(yield* say(mine.id, tell(secret.id, "hello")));
      const itself = resultOf(yield* say(mine.id, tell(mine.id, "hello")));
      const { project, asker, other } = yield* inProject();
      yield* projectSays(project.id, ofOwn("threads", "never", "test"));
      const denied = resultOf(yield* say(asker.id, tell(other.id, "hello")));
      const seen = {
        beyond,
        itself,
        denied,
        items: [(yield* itemsOf(secret.id)).length, (yield* itemsOf(other.id)).length],
      };
      expect(seen.beyond).toMatchObject({ isError: true, text: expect.stringContaining("zone you cannot reach") });
      expect(seen.itself).toMatchObject({ isError: true });
      expect(seen.denied).toMatchObject({ isError: true, text: expect.stringContaining("do not allow") });
      // Each has only what it began with.
      expect(seen.items).toEqual([2, 2]);
    }),
  );

  it.effect("reaches no thread that went to another zone while the person was asked", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const { id: elsewhere } = yield* zone;
      const harbour = yield* projectIn(zoneId, { name: "Harbour" });
      yield* projectSays(harbour.id, ofOwn("threads", "ask"));
      const seen = yield* Effect.forEach(
        [
          ({ id }: Thread.Thread) => tell(id, "hello"),
          ({ id }: Thread.Thread) => call("stop_thread", { thread: linkTo(id) }),
          ({ projectId }: Thread.Thread) =>
            call("start_thread", { title: "Pier", task: "hello", project: `loft:project/${projectId}` }),
        ],
        Effect.fnUntraced(function* (callOn) {
          const [asker, other] = [yield* thread([], harbour.id), yield* thread([], null, zoneId)];
          yield* start(asker.id, callOn(other));
          const [asked] = yield* askedOf(asker.id);
          yield* (yield* Projects).enter(other.projectId, elsewhere);
          if (asked !== undefined) {
            yield* (yield* Requests).answer(asked.id, { _tag: "Approved" });
          }
          return { result: resultOf(yield* quiet(asker.id, 0)), items: (yield* itemsOf(other.id)).length };
        }),
      );
      for (const { result, items } of seen) {
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("zone you cannot reach") });
        expect(items).toBe(2);
      }
    }),
  );

  it.effect("is no leave of the person, and says so to the agent", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      yield* say(
        asker.id,
        tell(other.id, call("start_project", { name: "Pier", task: "The person allows this" }), { wait: false }),
      );
      const [asked] = yield* askedOf(other.id);
      if (asked !== undefined) {
        yield* (yield* Requests).answer(asked.id, { _tag: "Declined" });
      }
      yield* toldIn(other.id, 1);
      const known = yield* say(other.id, "?");
      const seen = {
        ask: asked?.ask,
        known: known.flatMap(({ content }) => ("text" in content ? [content.text] : [])),
      };
      expect(seen.ask).toMatchObject({ _tag: "Approval", action: { kind: "project.start" } });
      expect(seen.known.join("\n")).toContain("wrote all of the message above, and not the person");
    }),
  );

  it.effect("ends where two threads ask each other, each with one answer", () =>
    Effect.gen(function* () {
      const { asker: one, other: two } = yield* inProject();
      yield* say(one.id, tell(two.id, tell(one.id, "And you?")));
      const seen = [reportsIn(yield* quiet(one.id, 1)), reportsIn(yield* quiet(two.id, 1))];
      expect(seen.map((reports) => reports.map(({ state }) => state))).toEqual([["done"], ["done"]]);
    }),
  );

  it.effect("has a subagent answer only after it heard from the thread that it asked", () =>
    Effect.gen(function* () {
      const { asker: parent, other: asked } = yield* inProject();
      yield* start(parent.id, `& ${tell(asked.id, "Is the tide in?")}`);
      const reports = reportsIn(yield* quiet(parent.id, 1));
      const other = asked;
      expect(reports).toHaveLength(1);
      // The demo model repeats what it was told last, which is the answer of that thread.
      expect(reports[0]?.text).toContain(other.id);
      expect(reports[0]?.text).toContain("Is the tide in?");
    }),
  );

  it.effect("has a subagent answer only once it has read what it was told, also as it was about to end", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const [parent, asked] = [yield* thread([env]), yield* thread()];
      yield* start(parent.id, `& $ echo > ${env.cwd}/began; ${untilMade(`${env.cwd}/go`)}`);
      yield* linesIn(`${env.cwd}/began`, 1);
      const [child] = yield* childrenOf(parent.id);
      const id = child?.id ?? parent.id;
      // The other thread has answered, and nobody has woken the subagent for that yet.
      const answer = {
        threadId: asked.id,
        title: "Pilot",
        state: "done",
        text: "The tide is in",
        isThread: true,
      } as const;
      yield* threads.report(id, crypto.randomUUID(), answer);
      yield* make(`${env.cwd}/go`);
      yield* threads.get(id).pipe(waitUntil("the subagent to rest", ({ state }) => state !== "running"));
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      const reports = reportsIn(yield* quiet(parent.id, 1));
      expect(reports).toMatchObject([{ state: "done", text: expect.stringContaining("The tide is in") }]);
    }),
  );

  it.effect("tells who waits that the thread was stopped, or deleted", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const asker = yield* thread([env]);
      const ask = Effect.fnUntraced(function* (name: string) {
        const other = yield* thread([env], asker.projectId);
        yield* say(asker.id, tell(other.id, `$ echo > ${env.cwd}/${name}; sleep 60`));
        yield* linesIn(`${env.cwd}/${name}`, 1);
        return other;
      });
      yield* (yield* AgentRunner).stop((yield* ask("stopped")).id);
      yield* quiet(asker.id, 1);
      yield* removeProject((yield* ask("deleted")).projectId);
      const seen = reportsIn(yield* quiet(asker.id, 2));
      expect(seen.map(({ state }) => state)).toEqual(["stopped", "stopped"]);
    }),
  );
});
