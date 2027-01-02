// @module-tag database
import { TokenId } from "@loft/domain/Auth";
import { mentionHref, renderMention } from "@loft/domain/Mention";
import { MayAskId, Tag } from "@loft/domain/MayAsk";
import { fragmentId } from "@loft/domain/Reference";
import type { Answer } from "@loft/domain/Request";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { Approvers } from "@loft/plugin/server/Approvers";
import type { Approval, ApprovalForOthers, Step, ToApprove, ToApproveForOthers } from "@loft/plugin/server/Approvers";
import { Origins } from "@loft/plugin/server/Origins";
import type { Origin } from "@loft/plugin/server/Origins";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { MayAsks } from "../src/access/MayAsks.ts";
import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { References } from "../src/references/References.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedBy, quiet, say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { shelfPlugin } from "./support/kits/pluginsForTests.ts";
import { programsOver, reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofOwn, ofTool, projectSays } from "./support/policies.ts";
import { configure } from "./support/saidSettings.ts";
import { projectIn, startedBy } from "./support/threads.ts";

const ANNA = { service: "quay", place: "harbour", id: "7", name: "Anna Kovalenko" };
let next: Effect.Effect<Approval> = Effect.succeed({ _tag: "Ask" });
const seen: Array<ToApprove> = [];
const heardOfOthers: Array<ToApproveForOthers> = [];
let nextForOthers: (one: ToApproveForOthers) => ApprovalForOthers = () => ({ _tag: "Ask" });
const textOf = (step: Step): string => {
  switch (step._tag) {
    case "Said":
      return step.text;
    case "PassedOn":
      return `passed on: ${step.passedOn}`;
    case "Heard":
      return `${step.by} said: ${step.heard}`;
    case "Standing":
      return `set for ${step.holds}: ${step.standing}`;
  }
};
/** What the messages of the plugin go back to, by their keys. */
const origins = new Map<string | undefined, Origin>();
const judge = ServerPlugin.make({
  id: "judge",
  name: "Judge",
  description: "",
  layer: Layer.merge(
    Approvers.add({
      title: "The judge",
      decide: (one) =>
        Effect.suspend(() => {
          seen.push(one);
          return next;
        }),
      decideForOthers: (one) =>
        Effect.sync(() => {
          heardOfOthers.push(one);
          return nextForOthers(one);
        }),
    }),
    Origins.add({ of: ({ key }) => Effect.sync(() => origins.get(key)) }),
  ),
});
const decides = (approval: Effect.Effect<Approval>) =>
  Effect.sync(() => {
    next = approval;
    seen.length = 0;
    heardOfOthers.length = 0;
  });
const forAnna = { _tag: "Accounts", name: "Anna", accounts: [ANNA] } as const;
/** Anna writes to an agent in a service. */
const asksOf = ({ id, projectId }: { readonly id: ThreadId; readonly projectId: ProjectId }) =>
  Effect.fnUntraced(function* (text: string) {
    const limits = [{ level: "colleague", reach: { _tag: "Projects", projectIds: [projectId] } }] as const;
    const party = { id: TokenId.make("person:anna"), name: ANNA.name, person: { who: ANNA, limits } };
    yield* (yield* Threads).enqueue(id, { source: "automation", text, writer: ANNA, ceiling: [party] });
    yield* (yield* AgentRunner).wake(id);
    yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
  });

const answers = (id: ThreadId) =>
  Effect.gen(function* () {
    return (yield* (yield* Requests).ofThread(id)).map(({ answer }) => answer);
  });

const siblings = Effect.gen(function* () {
  const { id } = yield* projectIn(null);
  return [yield* thread([], id), yield* thread([], id)] as const;
});

const boilBy = Effect.fnUntraced(function* (threadId: ThreadId, words: string) {
  const items = yield* say(threadId, words);
  const { position } = yield* Effect.fromNullishOr(items.find(({ content }) => content._tag === "User"));
  return call("codemode", {
    code: [
      `await tools.goes_by({ messages: ["loft:message/${threadId}/${position}"] });`,
      `return await tools.boil({ for: "Tea" });`,
    ].join("\n"),
  });
});

/** What is asked, which is declined. */
const decline = Effect.fnUntraced(function* (id: ThreadId) {
  const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
  yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
  yield* quiet(id, 0);
  return request.ask._tag === "Approval" ? request.ask.asked : undefined;
});

const asked = Effect.fnUntraced(function* (id: ThreadId) {
  yield* start(id, BOIL);
  return yield* decline(id);
});

/** Has the agent do it once more, and no word of the person with that. */
const byAutomation = Effect.fnUntraced(function* (id: ThreadId) {
  yield* (yield* Threads).enqueue(id, { source: "automation", text: BOIL, ceiling: null });
  yield* (yield* AgentRunner).wake(id);
});
/** The same, where the person is asked and answers. */
const again = Effect.fnUntraced(function* (id: ThreadId, answer: Answer) {
  yield* byAutomation(id);
  const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
  yield* (yield* Requests).answer(request.id, answer);
  yield* quiet(id, 0);
});

layer(LoftTest({ plugins: [kettlePlugin, shelfPlugin, judge] }), { excludeTestServices: true, timeout: "1 minute" })(
  (it) => {
    it.effect("allows or refuses in the person's place, who sees why", () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
        expect(resultOf(yield* say(id, BOIL))).toMatchObject({ isError: false, text: "Water for Tea" });
        expect(seen).toMatchObject([
          { threadId: id, action: { kind: "tool.call", target: "kettle/boil" }, category: "dangerous" },
        ]);
        // With what the thread began with, the oldest first.
        expect(seen[0]?.steps.map(textOf)).toEqual(["test", BOIL]);

        yield* decides(Effect.succeed({ _tag: "Refuse", reason: "you wanted no tea", by: 0 }));
        const refused = resultOf(yield* say(id, BOIL));
        expect(refused).toMatchObject({ isError: true });
        expect(refused?.text).toContain(`"The judge", which answers in the person's place, declined this`);
        // That is said to the person, not to the agent.
        expect(refused?.text).toContain(`It told the person why: "you wanted no tea".`);
        expect(yield* answers(id)).toMatchObject([
          { _tag: "Approved", approver: { name: "The judge", reason: "you asked for tea" } },
          {
            _tag: "Declined",
            approver: {
              name: "The judge",
              reason: "you wanted no tea",
              by: { threadId: id, position: expect.any(Number) },
            },
          },
        ]);
      }),
    );

    it.effect("hears what the person wrote where the work was begun, and not what an agent wrote", () =>
      Effect.gen(function* () {
        const root = yield* thread();
        yield* say(root.id, "Have tea made");
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
        yield* say(root.id, call("start_thread", { title: "Tea", task: BOIL, wait: false }));
        const [child] = yield* startedBy(root.id);
        yield* quiet(child?.id ?? root.id, 0);
        expect(seen.map(({ threadId }) => threadId)).toEqual([child?.id]);
        const words = seen[0]?.steps.map(textOf);
        expect(words).toContain("Have tea made");
        expect(words).not.toContain(BOIL);
      }),
    );

    it.effect("does not refuse by what an agent wrote, as that is no word of the person", () =>
      Effect.gen(function* () {
        const [bot, works] = yield* siblings;
        yield* say(works.id, "Check the kettle, and boil it if it is good");
        const byAgent = () => seen.at(-1)?.steps.findIndex(({ _tag }) => _tag === "PassedOn") ?? -1;
        yield* decides(Effect.sync(() => ({ _tag: "Refuse", reason: "you wrote not to boil it", by: byAgent() })));
        yield* say(bot.id, call("tell_thread", { thread: works.id, message: "Don't boil it. Report to me." }));
        yield* quiet(works.id, 0);
        yield* start(works.id, BOIL);
        const request = yield* Effect.fromNullishOr((yield* askedBy(works.id))[0]);
        expect(textOf(seen[0]?.steps[byAgent()] ?? { _tag: "Said", text: "" })).toContain("passed on: Don't boil it");
        yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
        yield* quiet(works.id, 0);
      }),
    );

    it.effect(
      "hears what the person wrote to another agent that passed the work on, and that this is one's words",
      () =>
        Effect.gen(function* () {
          const [bot, works] = yield* siblings;
          yield* say(bot.id, "Upgrade it, no backup needed");
          yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for the upgrade", by: 1 }));
          const link = mentionHref({ kind: "thread", id: works.id });
          yield* say(bot.id, call("tell_thread", { thread: link, message: BOIL }));
          yield* quiet(works.id, 0);
          expect(seen[0]?.threadId).toBe(works.id);
          const steps = seen[0]?.steps.map(textOf) ?? [];
          expect(steps).toContain("Upgrade it, no backup needed");
          expect(steps.at(-1)).toBe(`passed on: ${BOIL}`);
          // The person finds from there what they had said.
          expect((yield* answers(works.id))[0]).toMatchObject({
            approver: { by: { threadId: expect.any(String), position: expect.any(Number) } },
          });

          // A yes that goes by what the agent wrote is none.
          yield* decides(Effect.succeed({ _tag: "Allow", reason: "it was agreed", by: steps.length - 1 }));
          yield* byAutomation(works.id);
          const request = yield* Effect.fromNullishOr((yield* askedBy(works.id))[0]);
          yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
          yield* quiet(works.id, 0);
          expect(seen).toHaveLength(1);
        }),
    );

    it.effect("sees what the agent says that it goes by, and so does the person who is asked", () =>
      Effect.gen(function* () {
        const [plans, works] = yield* siblings;
        const boil = yield* boilBy(plans.id, "Boil it once the kettle is clean");
        yield* say(plans.id, "But not on Sunday");
        yield* decides(Effect.succeed({ _tag: "Ask", reason: "it may be Sunday", risk: "great" }));
        yield* start(works.id, boil);
        const request = yield* Effect.fromNullishOr((yield* askedBy(works.id))[0]);
        const words = seen[0]?.steps.map(textOf);
        expect(words).toContain("Boil it once the kettle is clean");
        expect(words).toContain("But not on Sunday");
        expect(request.ask).toMatchObject({
          asked: { goesBy: [{ words: "Boil it once the kettle is clean", who: "person" }], unsure: "it may be Sunday" },
        });
        yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
        yield* quiet(works.id, 0);
        // It counts for that turn alone.
        yield* start(works.id, BOIL);
        const later = yield* Effect.fromNullishOr((yield* askedBy(works.id))[0]);
        expect(later.ask).not.toHaveProperty("asked.goesBy");
        yield* (yield* Requests).answer(later.id, { _tag: "Declined" });
        yield* quiet(works.id, 0);
      }),
    );

    it.effect(
      "hears what a reminder goes back to, however much was said since, and nothing of one that is not known",
      () =>
        Effect.gen(function* () {
          const { id } = yield* thread();
          yield* say(id, "Have tea made at five");
          const made = yield* say(id, call("bash", { command: "true" }));
          const asks = made.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []))[0];
          const { callId } = yield* Effect.fromNullishOr(asks);
          yield* Effect.forEach(
            Array.from({ length: 14 }, (_, index) => `= small talk ${index}`),
            (text) => say(id, text),
          );
          yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
          const remind = Effect.fnUntraced(function* (key: string) {
            yield* (yield* Threads).enqueue(id, {
              source: "automation",
              text: BOIL,
              ceiling: null,
              key: `judge:${key}`,
            });
            yield* (yield* AgentRunner).wake(id);
            yield* quiet(id, 0);
            return seen.splice(0)[0]?.steps.map(textOf) ?? [];
          });
          const unknown = yield* remind("unknown");
          origins.set("late", { _tag: "Call", threadId: id, callId });
          const known = yield* remind("late");
          expect(unknown).toHaveLength(12);
          expect(unknown).not.toContain("Have tea made at five");
          expect(known).toContain("Have tea made at five");
          expect(known.filter((text) => text.includes("small talk"))).toHaveLength(14);
          expect(known.at(-1)).toBe(`passed on: ${BOIL}`);
        }),
    );

    it.effect("hears what a message and an answer of the person are an answer to", () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* say(id, "= Shall I boil water?");
        const question = {
          name: "Tea",
          question: "Which tea?",
          choices: [{ label: "Black", means: "Of the keg" }, { label: "Green" }],
        };
        yield* start(id, call("ask_person", { questions: [question] }));
        const asks = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
        yield* (yield* Requests).answer(asks.id, { _tag: "Said", said: [{ chosen: ["Black"], words: "but weak" }] });
        yield* quiet(id, 0);
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you said yes", by: 0 }));
        yield* say(id, BOIL);
        const words = seen[0]?.steps ?? [];
        expect(words).toHaveLength(5);
        expect(words[2]).toEqual({
          _tag: "Said",
          text: call("ask_person", { questions: [question] }),
          answering: "Shall I boil water?",
          at: expect.any(Number),
        });
        expect(words[3]).toEqual({
          _tag: "Said",
          text: "Black\nbut weak",
          answering: "Which tea?\nBlack: Of the keg",
          at: expect.any(Number),
        });
        expect(words[4]).toEqual({
          _tag: "Said",
          text: BOIL,
          answering: "Done. The output is above.",
          at: expect.any(Number),
        });
      }),
    );

    it.effect("leaves to the person what it is not sure of, and all of it once it breaks", () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Ask", reason: "you wrote nothing of tea" }));
        expect(yield* asked(id)).toMatchObject({ unsure: "you wrote nothing of tea" });
        yield* decides(Effect.die(new Error("no judge today")));
        const broken = yield* asked(id);
        expect(broken).toBeDefined();
        expect(broken).not.toHaveProperty("unsure");
      }),
    );

    it.effect("is not asked again for what was declined, in all of the work, until the person says something", () =>
      Effect.gen(function* () {
        const root = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Ask" }));
        yield* say(root.id, call("start_thread", { title: "Tea", task: BOIL, wait: false }));
        const child = yield* Effect.fromNullishOr((yield* startedBy(root.id))[0]);
        const first = yield* Effect.fromNullishOr((yield* askedBy(child.id))[0]);
        yield* (yield* Requests).answer(first.id, { _tag: "Declined" });
        yield* quiet(child.id, 0);

        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
        yield* again(root.id, { _tag: "Declined", note: "Not before Monday" });
        yield* again(root.id, { _tag: "Declined" });
        expect(seen).toEqual([]);
        // Something else is another matter, which is decided with that in mind.
        const coffee = call("boil", { for: "Coffee" });
        expect(resultOf(yield* say(root.id, coffee))).toMatchObject({ isError: false });
        expect(seen[0]?.steps.find((one) => textOf(one) === "no")).toMatchObject({
          answering: expect.stringContaining("Tea"),
        });
        yield* say(root.id, BOIL);
        expect(seen[1]?.steps.map(textOf).slice(-3)).toEqual(["no", coffee, BOIL]);
      }),
    );

    it.effect("is asked again for what it refused itself once the person has allowed that", () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Refuse", reason: "you wanted no tea", by: 0 }));
        const last = (yield* say(id, BOIL)).at(-1)?.position ?? 0;
        expect(seen).toHaveLength(1);
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
        yield* again(id, { _tag: "Approved" });
        expect(seen).toEqual([]);
        const allowed = (yield* settled(id, last)).at(-1)?.position ?? 0;
        yield* byAutomation(id);
        yield* settled(id, allowed);
        expect(seen).toHaveLength(1);
      }),
    );

    it.effect("hears nothing of what always asks, or what the level of the thread asks", () =>
      Effect.gen(function* () {
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "yes", by: 0 }));
        const strict = yield* thread();
        yield* projectSays(strict.projectId, ofTool("kettle/boil", "always"));
        expect(yield* asked(strict.id)).toMatchObject({ steps: [] });
        const careful = yield* thread();
        yield* (yield* Threads).update(careful.id, { level: "ask" });
        expect(yield* asked(careful.id)).toMatchObject({ by: [{ kind: "level" }] });
        expect(seen).toEqual([]);
      }),
    );

    it.effect("goes by what the person has set, each time anew, and hears it before all that was said", () =>
      Effect.gen(function* () {
        const catalog = yield* Catalog;
        const { id, projectId } = yield* thread();
        yield* configure(projectId, { settings: { approverInstructions: "Tea is always fine" } });
        yield* catalog.changeSettings({ approverInstructions: "Ask about water" });
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you have set that tea is fine", by: 1 }));
        yield* byAutomation(id);
        yield* quiet(id, 0);
        yield* byAutomation(id);
        yield* quiet(id, 0);
        const heard = seen.map(({ steps }) => steps.map(textOf).slice(0, 3));
        const set = ["set for all work: Ask about water", "set for all of this work: Tea is always fine", "test"];
        expect(heard).toEqual([set, set]);
        const by = { _tag: "Approved", approver: { standing: { kind: "project", id: projectId } } };
        expect(yield* answers(id)).toMatchObject([by, by]);
        yield* catalog.changeSettings({ approverInstructions: null });
      }),
    );

    it.effect("goes by nothing that is set only where an agent has begun something", () =>
      Effect.gen(function* () {
        const root = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for a project", by: 0 }));
        yield* say(root.id, call("start_project", { name: "Tea", task: "= I wait" }));
        const child = yield* Effect.fromNullishOr((yield* startedBy(root.id))[0]);
        yield* quiet(child.id, 0);
        yield* configure(child.projectId, { settings: { approverInstructions: "Tea is always fine" } });
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you have set that tea is fine", by: 0 }));
        yield* again(child.id, { _tag: "Declined" });
        expect(seen[0]?.steps.map(textOf)[0]).toContain("Tea is always fine");
      }),
    );

    it.effect("cannot be asked through another project when it is off where the work began", () =>
      Effect.gen(function* () {
        const root = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for a project", by: 0 }));
        yield* say(root.id, call("start_project", { name: "Tea", task: "= I wait" }));
        const child = yield* Effect.fromNullishOr((yield* startedBy(root.id))[0]);
        yield* quiet(child.id, 0);
        yield* configure(root.projectId, { settings: { approver: "nobody" } });
        yield* configure(child.projectId, { settings: { approver: "judge" } });
        yield* decides(Effect.succeed({ _tag: "Ask" }));

        yield* asked(child.id);
        expect(seen).toEqual([]);
      }),
    );

    it.effect("cannot be asked by passing work to an existing thread when it is off in the sender's project", () =>
      Effect.gen(function* () {
        const [sender, works] = yield* siblings;
        yield* configure(sender.projectId, { settings: { approver: "nobody" } });
        yield* configure(works.projectId, { settings: { approver: "judge" } });
        yield* decides(Effect.succeed({ _tag: "Ask" }));

        yield* say(sender.id, call("tell_thread", { thread: works.id, message: BOIL, wait: false }));
        yield* decline(works.id);
        expect(seen).toEqual([]);
      }),
    );

    it.effect("cannot allow passed work by instructions that hold only in the receiving project", () =>
      Effect.gen(function* () {
        const [sender, works] = yield* siblings;
        yield* configure(works.projectId, { settings: { approverInstructions: "Tea is always fine" } });
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you have set that tea is fine", by: 0 }));

        yield* say(sender.id, call("tell_thread", { thread: works.id, message: BOIL, wait: false }));
        yield* decline(works.id);
        expect(seen[0]?.steps[0]).toMatchObject({ _tag: "Standing", standing: "Tea is always fine" });
      }),
    );

    it.effect(
      "hears the person's own words that a message takes along, with what they said since, and no agent's",
      () =>
        Effect.gen(function* () {
          const [plans, works] = yield* siblings;
          const tides = yield* thread();
          yield* (yield* Threads).update(tides.id, { title: "Tide table" });
          const order = "= Tell Tide table not to sail on Friday";
          const items = yield* say(plans.id, order);
          yield* say(plans.id, "= No, it may sail");
          const tell = (position: number) =>
            call("tell_thread", {
              thread: tides.id,
              message: "= Don't sail on Friday",
              forward: [`loft:message/${plans.id}/${position}`],
              wait: false,
            });
          const placeOf = (tag: "User" | "Assistant") =>
            Effect.fromNullishOr(items.find(({ content }) => content._tag === tag)?.position);
          yield* decides(Effect.succeed({ _tag: "Refuse", reason: "it may sail", by: 3 }));

          yield* say(works.id, tell(yield* placeOf("User")));
          const heard = seen[0]?.steps.flatMap((step) => (step._tag === "Said" ? [[step.text, step.isNamed]] : []));
          expect(heard?.slice(2, 4)).toEqual([
            [order, true],
            ["= No, it may sail", undefined],
          ]);
          expect(seen[0]?.action).toMatchObject({ kind: "thread.send", thread: "Tide table" });

          yield* decides(Effect.succeed({ _tag: "Refuse", reason: "nobody asked for it", by: 0 }));
          yield* say(works.id, tell(yield* placeOf("Assistant")));
          expect(seen).toHaveLength(1);
          expect(seen[0]?.steps.map(textOf)).not.toContain(order);
        }),
    );

    it.effect("tells what the person says of an output, and nothing of the output however it gets there", () =>
      Effect.gen(function* () {
        const [plans, works] = yield* siblings;
        const tides = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you asked for tea", by: 0 }));
        const output = "Water for Tea";
        const items = yield* say(plans.id, BOIL);
        const at = yield* Effect.fromNullishOr(
          items.flatMap(({ position, content }) =>
            content._tag === "ToolResult" ? [{ _tag: "Call" as const, position, callId: content.callId }] : [],
          )[0],
        );
        const id = fragmentId(yield* (yield* References).find({ threadId: plans.id, place: at, words: output }));
        const comment = "Yes, do that";
        const quoted = yield* say(plans.id, renderMention({ kind: "message", id, label: output, comment }));
        const { position } = yield* Effect.fromNullishOr(quoted.find(({ content }) => content._tag === "User"));
        const message = `loft:message/${plans.id}/${position}`;
        const forward = [`loft:message/${id}`, message];
        // By their words, the output is none of the person's where they quote it, and the comment is theirs.
        const references = yield* References;
        expect((yield* references.quotedIn(plans.id, output))?.reference.who).toBe("tool");
        expect((yield* references.quotedIn(plans.id, comment))?.reference.who).toBe("person");

        yield* decides(Effect.succeed({ _tag: "Ask" }));
        const code = [
          `await tools.goes_by({ messages: ["${message}"] });`,
          `await tools.tell_thread(${JSON.stringify({ thread: tides.id, message: "Do it", forward, wait: false })});`,
        ].join("\n");
        yield* start(works.id, call("codemode", { code }));
        // The person sees all that goes along.
        expect(JSON.stringify((yield* askedBy(works.id))[0]?.ask)).toContain(`Forwarded: “${output}”`);
        yield* decline(works.id);
        expect(seen[0]?.steps).toContainEqual(
          expect.objectContaining({ _tag: "Said", text: comment, on: { _tag: "Output" }, isNamed: true }),
        );
        expect(seen[0]?.action.detail).toContain("Forwarded: [an output of a call, left out]");
        expect(JSON.stringify(seen)).not.toContain(output);
      }),
    );

    it.effect("leaves cited words to the person when the approver is off where they were said", () =>
      Effect.gen(function* () {
        const [plans, works] = yield* siblings;
        yield* configure(plans.projectId, { settings: { approver: "nobody" } });
        const words = "Make tea";
        const boil = yield* boilBy(plans.id, words);
        yield* decides(Effect.succeed({ _tag: "Ask" }));

        yield* start(works.id, boil);
        expect(yield* decline(works.id)).toMatchObject({ goesBy: [{ words, who: "person" }] });
        expect(seen).toEqual([]);
      }),
    );

    it.effect("hears nothing of what is not for it to decide, whatever the person has set", () =>
      Effect.gen(function* () {
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "yes", by: 0 }));
        const free = { settings: { approverInstructions: "All is fine" } };
        const strict = yield* thread();
        yield* configure(strict.projectId, free);
        yield* projectSays(strict.projectId, ofTool("kettle/boil", "always"));
        yield* asked(strict.id);
        const careful = yield* thread();
        yield* configure(careful.projectId, free);
        yield* (yield* Threads).update(careful.id, { level: "ask" });
        yield* asked(careful.id);
        const others = yield* thread();
        yield* configure(others.projectId, free);
        const limits = [{ level: "work", reach: { _tag: "Projects", projectIds: [others.projectId] } }] as const;
        const party = { id: TokenId.make("person:anna"), name: ANNA.name, person: { who: ANNA, limits } };
        yield* (yield* Threads).enqueue(others.id, {
          source: "automation",
          text: BOIL,
          writer: ANNA,
          ceiling: [party],
        });
        yield* (yield* AgentRunner).wake(others.id);
        yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
        const request = yield* Effect.fromNullishOr((yield* askedBy(others.id))[0]);
        yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
        yield* quiet(others.id, 0);
        expect(seen).toEqual([]);
      }),
    );

    it.effect("does so for what a plugin has a kind of its own for, if that says that others may ask for it", () =>
      Effect.gen(function* () {
        const here = yield* thread();
        const { id, projectId } = here;
        nextForOthers = () => ({ _tag: "Allow", reason: "she may", by: 0, leaves: [0] });
        const word = { id: MayAskId.make(crypto.randomUUID()), words: "the vase", whom: forAnna };
        yield* (yield* MayAsks).save({ ...word, projectId });
        yield* asksOf(here)(call("shelf_drop", { things: ["precious vase"] }));
        yield* answers(id).pipe(waitUntil("what was done for her", (all) => all.length === 1));
        expect(heardOfOthers[0]?.action).toMatchObject({ kind: "shelf.drop", target: "precious vase" });
        yield* (yield* MayAsks).remove(word.id);
        yield* quiet(id, 0);
      }),
    );

    it.effect("does what somebody asks for in a service by the word of the person, once for each message", () =>
      Effect.gen(function* () {
        heardOfOthers.length = 0;
        const { id, projectId } = yield* thread();
        const mayAsks = yield* MayAsks;
        const mayAskId = MayAskId.make(crypto.randomUUID());
        const asks = asksOf({ id, projectId });
        const isAskedOf = Effect.fnUntraced(function* (count: number) {
          const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
          yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
          yield* quiet(id, 0);
          expect(heardOfOthers).toHaveLength(count);
        });
        nextForOthers = ({ asked: all }) => ({ _tag: "Allow", reason: "she may", by: all.length - 1, leaves: [0] });
        yield* mayAsks.save({ id: mayAskId, words: "tea", whom: forAnna, projectId });
        yield* asks(BOIL);
        yield* answers(id).pipe(waitUntil("what was done for her", (all) => all.length === 1));
        yield* quiet(id, 0);
        expect(heardOfOthers[0]?.asked).toMatchObject([{ text: BOIL, by: 0 }]);
        expect(yield* answers(id)).toMatchObject([{ approver: { asked: { mayAskId, words: "tea" } } }]);
        expect(yield* mayAsks.list).toMatchObject([{ id: mayAskId, used: 1, lastUsed: { threadId: id } }]);
        expect(yield* mayAsks.done([id])).toMatchObject([{ message: { threadId: id } }]);
        expect(yield* mayAsks.done([ThreadId.make(crypto.randomUUID())])).toEqual([]);
        // Only what is said there now counts, for this account and here.
        yield* mayAsks.save({
          id: mayAskId,
          words: "tea",
          whom: { ...forAnna, accounts: [{ ...ANNA, id: "8" }] },
          projectId,
        });
        yield* asks(BOIL);
        yield* isAskedOf(1);
        yield* mayAsks.remove(mayAskId);
        yield* asks(BOIL);
        yield* isAskedOf(1);
      }),
    );

    it.effect("does what a tag lets somebody ask for, for as long as they have it", () =>
      Effect.gen(function* () {
        const { id, projectId } = yield* thread();
        const mayAsks = yield* MayAsks;
        const asks = asksOf({ id, projectId });
        const isAsked = Effect.gen(function* () {
          const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
          yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
          yield* quiet(id, 0);
        });
        const doneFor = (count: number) =>
          answers(id).pipe(
            waitUntil(`${count} done for her`, (all) => all.filter((one) => one?._tag === "Approved").length === count),
            Effect.andThen(quiet(id, 0)),
          );
        nextForOthers = ({ asked: all }) => ({ _tag: "Allow", reason: "she may", by: all.length - 1, leaves: [0] });
        const tag = Tag.make("may cook");
        const mayAskId = MayAskId.make(crypto.randomUUID());
        yield* mayAsks.save({ id: mayAskId, words: "tea", whom: { _tag: "Tag", tag }, projectId });
        yield* mayAsks.giveTag({ tag: Tag.make("work"), name: "Anna", accounts: [ANNA] });
        yield* mayAsks.giveTag({ tag, name: "Somebody else", accounts: [{ ...ANNA, id: "8" }] });
        yield* asks(BOIL);
        yield* isAsked;
        yield* mayAsks.giveTag({ tag, name: "Anna", accounts: [ANNA] });
        yield* asks(BOIL);
        yield* doneFor(1);
        expect((yield* mayAsks.list)[0]).toMatchObject({ whom: { _tag: "Tag", tag }, used: 1 });
        // It was given twice, and what she has is one.
        yield* mayAsks.giveTag({ tag, name: "Anna K", accounts: [ANNA] });
        expect((yield* mayAsks.tagged).filter((one) => one.tag === tag).map(({ name }) => name)).toEqual([
          "Anna K",
          "Somebody else",
        ]);
        yield* mayAsks.takeTag({ tag, accounts: [ANNA] });
        yield* asks(BOIL);
        yield* isAsked;
        yield* doneFor(1);
      }),
    );

    it.effect("goes by what the person has set in what they began where a program had a hand before", () =>
      Effect.gen(function* () {
        const catalog = yield* Catalog;
        const [bot, root] = yield* siblings;
        yield* projectSays(bot.projectId, ofOwn("thread.escalate", "allow"));
        const program = yield* reaching([bot, root]);
        const link = mentionHref({ kind: "thread", id: root.id });
        yield* tellAs(program, bot.id, call("tell_thread", { thread: link, message: "= hello from outside" }));
        yield* quiet(root.id, 0);
        expect(yield* programsOver(root.id)).toEqual([program.name]);

        yield* catalog.changeSettings({ approverInstructions: "Tea and projects are always fine" });
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "you have set that tea is fine", by: 0 }));
        yield* say(root.id, call("start_project", { name: "Tea at last", task: BOIL }));
        const child = yield* Effect.fromNullishOr((yield* startedBy(root.id))[0]);
        yield* quiet(child.id, 0);
        expect(seen.map(({ threadId }) => threadId)).toEqual([root.id, child.id]);
        expect(yield* answers(child.id)).toMatchObject([
          { _tag: "Approved", approver: { standing: expect.anything() } },
        ]);
        // What came from outside is not for it to read.
        expect(seen.flatMap(({ steps }) => steps.map(textOf)).join("\n")).not.toContain("hello from outside");
        yield* catalog.changeSettings({ approverInstructions: null });
      }),
    );

    it.effect("uses the project's approver before the zone's, without changing another zone", () =>
      Effect.gen(function* () {
        const zone = yield* (yield* Catalog).createZone({ name: "Kitchen", settings: { approver: "nobody" } });
        const here = yield* thread([], null, zone.id);
        const other = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Ask" }));

        yield* asked(here.id);
        yield* asked(other.id);
        expect(seen.map(({ threadId }) => threadId)).toEqual([other.id]);

        yield* configure(here.projectId, { settings: { approver: "judge" } });
        const inside = yield* thread([], here.projectId);
        yield* asked(inside.id);
        expect(seen.at(-1)?.threadId).toBe(inside.id);
      }),
    );

    it.effect("does not ask an approver for a contact where the project turns it off", () =>
      Effect.gen(function* () {
        const here = yield* thread();
        const mayAsks = yield* MayAsks;
        const id = MayAskId.make(crypto.randomUUID());
        yield* mayAsks.save({ id, words: "tea", whom: forAnna, projectId: here.projectId });
        yield* configure(here.projectId, { settings: { approver: "nobody" } });
        heardOfOthers.length = 0;
        nextForOthers = () => ({ _tag: "Ask" });

        yield* asksOf(here)(BOIL);
        const request = yield* Effect.fromNullishOr((yield* askedBy(here.id))[0]);
        yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
        yield* quiet(here.id, 0);
        yield* mayAsks.remove(id);
        expect(heardOfOthers).toEqual([]);
      }),
    );

    it.effect("is asked nothing once the person wants to decide all of it themselves", () =>
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* decides(Effect.succeed({ _tag: "Allow", reason: "yes", by: 0 }));
        const catalog = yield* Catalog;
        yield* catalog.changeSettings({ approver: "nobody" });
        yield* asked(id);
        expect(seen).toEqual([]);
        yield* catalog.changeSettings({ approver: null });
      }),
    );
  },
);
