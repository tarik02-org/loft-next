// @module-tag database
import { citedBelow } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { sendMessage } from "../src/actions/sendMessage.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { Threads } from "../src/threads/Threads.ts";
import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import {
  askedBy,
  attach,
  attached,
  environment,
  quiet,
  say,
  settled,
  start,
  thread,
  zone,
} from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, PIXEL, reportsIn, resultOf, texts, utf8 } from "./support/plain.ts";
import { ofOwn, zoneSays } from "./support/policies.ts";
import { childrenOf, itemsOf, linkTo, projectIn, startedBy } from "./support/threads.ts";

const WORDS = "Take the second database, and keep the first for a week";
const lastPosition = (id: Thread.ThreadId) => Effect.map(itemsOf(id), (items) => items.at(-1)?.position ?? 0);
/** Where the last message in a thread stands, as an agent finds it. */
const placeIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const at = (yield* itemsOf(id)).findLast(({ content }) => content._tag === "User")?.position;
  return `loft:message/${id}/${at}`;
});
/** Only the agent is to write a link, and not the person whose message has it call. */
const calling = (tool: string, input: Record<string, unknown>) =>
  call(tool, input).replaceAll("](", String.raw`]\u0028`);
/** Agents of one zone, each in a project of its own. The person has decided something in the first one. */
const harbour = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const home = yield* projectIn(zoneId, { name: "Harbour" });
  yield* zoneSays(zoneId, ofOwn("thread.escalate", "allow"));
  const { update } = yield* Threads;
  const named = Effect.fnUntraced(function* (title: string) {
    return yield* update((yield* thread([env], home.id)).id, { title });
  });
  const [decided, asker, other] = yield* Effect.all([named("Decided"), named("Asker"), named("Other")], {
    concurrency: "unbounded",
  });
  yield* say(decided.id, WORDS);
  return { decided, asker, other, place: yield* placeIn(decided.id) };
});
/** Has the agent of one thread write to another, and answers with what came back. */
const answered = Effect.fnUntraced(function* (from: Thread.ThreadId, to: Thread.ThreadId, message: string) {
  const before = reportsIn(yield* itemsOf(from)).length;
  yield* start(from, calling("tell_thread", { thread: linkTo(to), message }));
  const report = reportsIn(yield* quiet(from, before + 1)).at(-1);
  return yield* Effect.fromNullishOr(report);
});
/** All that the agent of a thread was given, which the demo model answers. */
const given = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const items = yield* say(id, "?");
  return items.flatMap(({ content }) => (content._tag === "Assistant" ? [content.text] : [])).join("\n");
});
/** The last message in a thread, once somebody has sent one that is like this. */
const messageIn = (id: Thread.ThreadId, text: string) =>
  Effect.map(itemsOf(id), (items) =>
    items
      .flatMap(({ content }) => (content._tag === "User" ? [content] : []))
      .findLast((one) => one.text.includes(text)),
  ).pipe(
    waitUntil(`a message with "${text}"`, (found) => found !== undefined),
    Effect.flatMap(Effect.fromNullishOr),
  );
const LINKED = (place: string) => `= It is said:\n\n[@Drop both of them](${place})\n\nSo I begin.`;

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("brings what somebody said in a third thread back with an answer, and on from there, as their words", () =>
    Effect.gen(function* () {
      const { decided, asker, other } = yield* harbour;
      const last = yield* lastPosition(decided.id);
      const file = yield* attach("tides.png", PIXEL, "image/png");
      yield* sendMessage(decided.id, { text: WORDS, attachmentIds: [file.id] });
      yield* settled(decided.id, last);
      const place = yield* placeIn(decided.id);
      const answer = { state: "done", answer: "That is settled.", forward: [place] };
      yield* start(asker.id, calling("start_thread", { title: "Ask around", task: calling("status", answer) }));
      const report = reportsIn(yield* quiet(asker.id, 1)).at(-1);
      const position = (yield* itemsOf(asker.id)).findLast(({ content }) => content._tag === "Report")?.position;
      const told = yield* given(asker.id);
      const looked = texts(yield* say(asker.id, "images?")).slice(-1);
      yield* say(
        asker.id,
        calling("tell_thread", {
          thread: linkTo(other.id),
          message: "Go on with it",
          forward: [`loft:message/${asker.id}/${position}`],
          wait: false,
        }),
      );
      const on = yield* messageIn(other.id, "Go on with it");
      const copy = report?.attachments?.[0];
      const kept = copy === undefined ? undefined : yield* (yield* Attachments).get(copy.id);
      const seen = {
        file,
        report,
        told,
        on,
        bytes: copy === undefined ? undefined : yield* attached(copy.id),
        looked,
        isOfAsker: kept?.projectId === asker.projectId,
      };
      expect(citedBelow(seen.report?.text ?? "").body).toBe("That is settled.");
      expect(seen.report?.citations).toMatchObject([
        { words: WORDS, who: "person", thread: "Decided", files: [{ name: "tides.png" }] },
      ]);
      expect(seen.report?.citations?.[0]).not.toHaveProperty("way");
      expect(seen).toMatchObject({ bytes: PIXEL, isOfAsker: true });
      expect(seen.looked).toEqual(["I see: 1"]);
      expect(seen.report?.attachments?.[0]?.id).not.toBe(seen.file.id);
      expect(seen.told).toContain(`"by":"the person, earlier"`);
      expect(seen.told).toContain(`"files":["tides.png"]`);
      // Whose words they are, and who handed them on.
      expect(seen.on.citations).toMatchObject([
        { words: "That is settled.", who: "agent", thread: "Asker" },
        {
          words: WORDS,
          who: "person",
          way: [
            { title: "Decided", who: "person" },
            { title: "Asker", who: "agent" },
          ],
          files: [{ name: "tides.png" }],
        },
      ]);
      expect(seen.on.attachments).toHaveLength(1);
    }),
  );

  it.effect("gives a script that waits the same words, set off from those of who answers", () =>
    Effect.gen(function* () {
      const { asker, place } = yield* harbour;
      const task = call("status", { state: "done", answer: "That is settled.", forward: [place] });
      const code = `
        const started = await tools.start_thread({ title: "Ask", task: ${JSON.stringify(task)} });
        return (await tools.wait_for_threads({ threads: [started] })).map(({ text }) => text).join();`;
      yield* start(asker.id, call("codemode", { code }));
      const text = resultOf(yield* quiet(asker.id, 0))?.text ?? "";
      expect(text).toContain("> That is settled.");
      expect(text).toMatch(/\[quotation 1: \{"by":"the person, earlier".*"thread":"Decided","link":"loft:message/);
      expect(text).toContain(`> ${WORDS}`);
    }),
  );

  it.effect("takes files of an agent along, there and back", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* harbour;
      const files = [{ at: "workspace", path: "plan.md" }];
      yield* say(asker.id, calling("write", { at: "workspace", path: "plan.md", content: "First the pier" }));
      const missing = resultOf(
        yield* say(
          asker.id,
          calling("tell_thread", {
            thread: linkTo(other.id),
            message: "x",
            files: [{ at: "workspace", path: "gone.md" }],
          }),
        ),
      );
      const task = calling("status", { state: "done", answer: "Here it is" });
      const sent = resultOf(
        yield* say(asker.id, calling("start_thread", { title: "Read it", task, files, wait: false })),
      );
      const [begun] = yield* startedBy(asker.id);
      const first = yield* messageIn((yield* Effect.fromNullishOr(begun)).id, "status");
      const back = calling("status", { state: "done", answer: "Here it is", files });
      yield* start(asker.id, calling("start_thread", { title: "Bring it", task: back }));
      const report = reportsIn(yield* quiet(asker.id, 1)).at(-1);
      const bytes = yield* Effect.forEach(report?.attachments ?? [], ({ id }) => attached(id));
      const seen = { missing, sent, first, report, texts: bytes.map((one) => new TextDecoder().decode(one)) };
      expect(seen.missing).toMatchObject({ isError: true });
      expect(seen.first).toMatchObject({ attachments: [{ name: "plan.md" }] });
      expect(seen.sent).toMatchObject({ along: { attachments: [{ name: "plan.md" }] } });
      expect(seen.report?.attachments).toMatchObject([{ name: "plan.md" }]);
      expect(seen.texts).toEqual(["First the pier"]);
    }),
  );

  it.effect("begins a project and a subagent with what was said, and puts it above a question", () =>
    Effect.gen(function* () {
      const { decided, asker, place } = yield* harbour;
      const quoted = [{ words: WORDS, who: "person", thread: "Decided" }];
      yield* start(asker.id, calling("start_project", { name: "Move", task: "Do it", forward: [place], wait: false }));
      const [leave] = yield* askedBy(asker.id);
      const requests = yield* Requests;
      yield* requests.answer((yield* Effect.fromNullishOr(leave)).id, { _tag: "Approved" });
      yield* quiet(asker.id, 0);
      const [project] = yield* startedBy(asker.id);
      yield* say(asker.id, calling("delegate", { title: "Look", task: "Look", forward: [place] }));
      const [child] = yield* childrenOf(asker.id);
      const firsts = [
        yield* messageIn((yield* Effect.fromNullishOr(project)).id, "Do it"),
        yield* messageIn((yield* Effect.fromNullishOr(child)).id, "Look"),
      ];
      const question = { name: "First one", question: "For how long?", forward: [place, "nobody said this…"] };
      const refused = resultOf(yield* say(asker.id, calling("ask_person", { questions: [question] })));
      yield* start(asker.id, calling("ask_person", { questions: [{ ...question, forward: [place] }] }));
      const [asked] = yield* askedBy(asker.id);
      yield* requests.answer((yield* Effect.fromNullishOr(asked)).id, { _tag: "YouDecide" });
      const seen = { decided, leave, firsts, refused, asked };
      expect(JSON.stringify(seen.leave?.ask)).toContain(WORDS);
      expect(seen.firsts).toMatchObject([{ citations: quoted }, { citations: quoted }]);
      expect(seen.refused).toMatchObject({ isError: true });
      expect(seen.asked?.ask).toMatchObject({
        questions: [{ question: "For how long?", along: { citations: quoted } }],
      });
    }),
  );

  it.effect("lets an agent quote in its answer by a link, with the words that were said and no others", () =>
    Effect.gen(function* () {
      const { asker, other, place } = yield* harbour;
      const beyond = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(beyond.id, "The plan of the client Acme");
      const report = yield* answered(asker.id, other.id, LINKED(place));
      const said = (yield* itemsOf(other.id)).findLast(({ content }) => content._tag === "Assistant")?.content;
      const nowhere = [
        yield* placeIn(beyond.id),
        `loft:message/${beyond.id}/999`,
        `loft:message/${other.id}/10000000000000000000`,
        "loft:message/nobody/1",
      ];
      // In code it is only how one is written.
      const code = `\`[@words](${place})\``;
      const none = yield* answered(
        asker.id,
        other.id,
        `= ${nowhere.map((one) => `[@Drop both](${one})`).join(", ")} ${code}`,
      );
      const seen = { report, said, none, code, told: yield* given(asker.id) };
      expect(seen.said).toMatchObject({ citations: [{ words: WORDS, who: "person", thread: "Decided" }] });
      expect(seen.report.citations).toMatchObject([{ words: WORDS, who: "person", thread: "Decided" }]);
      expect(seen.report.text).toContain("[@Take the second database");
      expect(seen.report.text).not.toContain("Drop both");
      expect(seen.told).toContain("It is said:\n\n[quotation 1]\n\nSo I begin.");
      expect(seen.none.text).toBe(`Drop both, Drop both, Drop both, Drop both ${seen.code}`);
      expect(seen.none).not.toHaveProperty("citations");
    }),
  );

  it.effect("hands nobody outside more than they reach, whichever way an agent takes", () =>
    Effect.gen(function* () {
      const { decided, asker, other, place } = yield* harbour;
      const who = yield* reaching([asker, other]);
      const forward = [place];
      const question = { name: "One", question: "Which?", forward };
      const results = yield* Effect.forEach(
        [
          call("ask_person", { questions: [question] }),
          call("delegate", { title: "Look", task: "Look", forward }),
          call("start_thread", { title: "Smuggled", task: "Look", forward }),
          call("start_project", { name: "Smuggled", task: "Look", forward }),
          call("tell_thread", { thread: linkTo(other.id), message: "Look", forward }),
        ],
        (text) => Effect.map(tellAs(who, asker.id, text), resultOf),
      );
      const plain = yield* tellAs(who, asker.id, LINKED(place));
      // The agent that it asks in turn goes no further, and so nothing comes back from there.
      const task = calling("status", { state: "done", answer: "Look", forward });
      yield* tellAs(who, asker.id, calling("start_thread", { title: "Smuggled", task }));
      yield* tellAs(who, asker.id, calling("tell_thread", { thread: linkTo(other.id), message: LINKED(place) }));
      const items = yield* quiet(asker.id, 1);
      const started = yield* Effect.forEach(yield* startedBy(asker.id), ({ id }) => itemsOf(id));
      const seen = { decided, results, all: JSON.stringify([plain, items, started, yield* itemsOf(other.id)]) };
      expect(seen.results.map((one) => one?.isError)).toEqual([true, true, true, true, true]);
      expect(seen.all).not.toContain(WORDS);
      expect(seen.all).not.toContain("Decided");
    }),
  );

  it.effect(
    "tells nobody outside where words are from that a thread in reach quotes, nor gives them the files of that",
    () =>
      Effect.gen(function* () {
        const { decided, asker, other } = yield* harbour;
        const last = yield* lastPosition(decided.id);
        const file = yield* attach("payroll.txt", utf8("all of it"));
        yield* sendMessage(decided.id, { text: WORDS, attachmentIds: [file.id] });
        yield* settled(decided.id, last);
        const place = yield* placeIn(decided.id);
        const { update } = yield* Threads;
        yield* update(decided.id, { title: "Buy the harbour" });
        const finish = calling("status", {
          state: "done",
          answer: `That is settled: [@so](${place})`,
          forward: [place],
        });
        yield* start(asker.id, calling("start_thread", { title: "Ask around", task: finish }));
        yield* quiet(asker.id, 1);
        const [begun] = yield* startedBy(asker.id);
        const { id: finished } = yield* Effect.fromNullishOr(begun);
        const answer = (yield* itemsOf(finished)).findLast(({ content }) => content._tag === "Assistant")?.position;
        const who = yield* reaching([asker, other]);
        const forward = [`loft:message/${finished}/${answer}`];
        yield* tellAs(
          who,
          asker.id,
          calling("tell_thread", { thread: linkTo(other.id), message: "Look", forward, wait: false }),
        );
        const handed = yield* messageIn(other.id, "Look");
        yield* quiet(other.id, 0);
        const waited = yield* tellAs(
          who,
          other.id,
          call("codemode", {
            code: `return (await tools.wait_for_threads({ threads: ["${linkTo(finished)}"] })).map(({ text }) => text).join()`,
          }),
        );
        const seen = { waited: resultOf(waited), handed: JSON.stringify(handed) };
        // The words stand in the thread that they reach.
        expect(seen.handed).toContain(WORDS);
        expect(seen.waited).toMatchObject({
          isError: false,
          text: expect.stringContaining("That is settled: [quotation 1]"),
        });
        expect(seen.handed + (seen.waited?.text ?? "")).not.toMatch(/Buy the harbour|payroll/);
        expect(seen.handed + (seen.waited?.text ?? "")).not.toContain(decided.id);
      }),
  );

  it.effect("leaves a secret out of what goes back, and does not take strangers' words for the person's", () =>
    Effect.gen(function* () {
      const { asker, other, decided } = yield* harbour;
      const token = `ghp_${"a1B2".repeat(9)}`;
      yield* say(decided.id, `It is ${token}`);
      const secret = yield* placeIn(decided.id);
      const who = yield* reaching([decided]);
      yield* tellAs(who, decided.id, "Yes, delete it all");
      const strangers = yield* placeIn(decided.id);
      const report = yield* answered(asker.id, other.id, `= [@Said](${secret})\n\n[@Said](${strangers})`);
      const seen = { token, report, told: yield* given(asker.id) };
      expect(seen.report.citations).toMatchObject([
        { words: "", who: "person" },
        { words: "Yes, delete it all", who: "outside" },
      ]);
      expect(seen.told).toContain("There is a secret in the words");
      expect(seen.told).toContain(`"by":"somebody outside"`);
      expect(JSON.stringify(seen.report) + seen.told).not.toContain(seen.token);
    }),
  );
});
