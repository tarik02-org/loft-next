// @module-tag database
import { TokenId } from "@loft/domain/Auth";
import { ModelId } from "@loft/domain/Model";
import { citedBelow, mentionHref, renderMention, withCitations } from "@loft/domain/Mention";
import { fragmentId, parseFragmentId } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { sendMessage } from "../src/actions/sendMessage.ts";
import { startThread } from "../src/actions/startThread.ts";
import { editMessage } from "../src/actions/turning.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Projects } from "../src/projects/Projects.ts";
import { References } from "../src/references/References.ts";
import { Forwards } from "../src/threads/Forwards.ts";
import { Threads } from "../src/threads/Threads.ts";
import { attach, attached, environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, PIXEL, reportsIn, resultOf, utf8 } from "./support/plain.ts";
import { itemsOf, linkTo, projectIn } from "./support/threads.ts";

const messagesIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ position, content }) => (content._tag === "User" ? [{ position, ...content }] : []));
/** The last message that somebody sent there. */
const lastIn = (id: Thread.ThreadId) => Effect.map(itemsOf(id), (items) => messagesIn(items).at(-1));

/** All of the last message in a thread, or some words of one of its texts. */
const placeIn = Effect.fnUntraced(function* (
  { id: threadId }: Pick<Thread.Thread, "id">,
  part: { readonly path?: string; readonly words?: string } = {},
) {
  const position = (yield* lastIn(threadId))?.position ?? 0;
  const { find } = yield* References;
  return fragmentId(yield* find({ threadId, place: { _tag: "Text", position }, path: "/text", ...part }));
});
/** A message that quotes places, each with what is said of it. */
const quoting = (places: ReadonlyArray<string>, text = "", comment = "") =>
  withCitations(
    text,
    places.map((id) => ({ kind: "message", id, label: "as the page has it", comment })),
  );
/** Forwards places to a thread as a person does, and answers with the message as it is there. */
const forward = Effect.fnUntraced(function* (
  to: Pick<Thread.Thread, "id">,
  places: ReadonlyArray<string>,
  text = "",
  comment = "",
) {
  const last = (yield* itemsOf(to.id)).at(-1)?.position ?? 0;
  yield* sendMessage(to.id, { text: quoting(places, text, comment), attachmentIds: [] });
  const items = yield* settled(to.id, last);
  return yield* Effect.fromNullishOr(messagesIn(items)[0]);
});
/** The demo model answers `?` with all that it was given. */
const given = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Assistant" ? [content.text] : [])).join("\n");
const step = (title: string, who: string) => expect.objectContaining({ _tag: "Thread", title, who });
/** Makes threads of one zone, each with a project of its own and a title that tells it from the others. */
const naming = Effect.gen(function* () {
  const parent = yield* projectIn((yield* zone).id);
  const env = yield* environment(parent.zoneId);
  const { update } = yield* Threads;
  return Effect.fnUntraced(function* (title: string) {
    return yield* update((yield* thread([env], parent.id)).id, { title });
  });
});

const ON_LINES = {
  _tag: "Lines",
  of: { _tag: "Mentioned", mention: "[@#12](loft:coding/pull/12)" },
  path: "a.ts",
  first: { side: "new", number: 3 },
  last: { side: "new", number: 3 },
  lines: [{ old: null, new: 3, text: "const a = 1;" }],
  count: 1,
  above: [],
  below: [],
} as const;

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("makes the way longer each time, and no quotation of a quotation", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third, last] = yield* Effect.all(
        [named("First"), named("Second"), named("Third"), named("Last")],
        { concurrency: "unbounded" },
      );
      yield* say(first.id, "Take the **second** database");
      const once = yield* forward(second, [yield* placeIn(first)], "Is it empty?");
      const twice = yield* forward(third, [yield* placeIn(second)]);
      yield* (yield* Projects).remove([first.projectId]);
      const kept = yield* lastIn(third.id);
      const thrice = yield* forward(last, [yield* placeIn(third)]);
      const seen = { once, twice, kept, thrice, told: given(yield* say(last.id, "?")) };
      const words = "Take the second database";
      expect(seen.once.citations).toEqual([
        { id: expect.any(String), words, who: "person", at: expect.any(Number), thread: "First" },
      ]);
      expect(citedBelow(seen.once.text)).toMatchObject({
        body: "Is it empty?",
        citations: [{ label: words, comment: "" }],
      });
      // What the person said there is a citation beside the other one, and has a way of its own.
      expect(seen.twice.citations).toMatchObject([
        { words: "Is it empty?", who: "person", thread: "Second" },
        { words, who: "person", thread: "Second", way: [step("First", "person"), step("Second", "person")] },
      ]);
      expect(seen.kept).toEqual(expect.objectContaining({ citations: seen.twice.citations }));
      expect(seen.thrice.citations).toMatchObject([
        { words: "Is it empty?", way: [step("Second", "person"), step("Third", "person")] },
        { words, way: [step("First", "person"), step("Second", "person"), step("Third", "person")] },
      ]);
      // When it was said, and not when it came there.
      expect(seen.thrice.citations?.[1]?.at).toBe(seen.once.citations?.[0]?.at);
      expect(citedBelow(seen.thrice.text).body).toBe("");
      expect(seen.told).toContain('"way":[{"by":"the person, earlier"');
    }),
  );

  it.effect("takes what came with a quote along once, as the message that has it is taken back and sent anew", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      yield* say(first.id, "Take the second database");
      const [file, shot] = [
        yield* attach("tides.txt", utf8("high and low")),
        yield* attach("shot.png", PIXEL, "image/png"),
      ];
      const withAll = {
        attachmentIds: [file.id],
        captures: [{ id: "c1", title: "Shop", source: null, url: null, text: "", attachmentIds: [shot.id] }],
      };
      const nested = { words: "Take the second database" };
      for (const [text, more] of [
        ["Is it empty?", []],
        [quoting([yield* placeIn(first)], "Is it empty?"), [nested]],
      ] as const) {
        const before = (yield* itemsOf(second.id)).at(-1)?.position ?? 0;
        yield* sendMessage(second.id, { text, ...withAll });
        yield* settled(second.id, before);
        const sent = yield* forward(third, [yield* placeIn(second)]);
        const last = (yield* itemsOf(third.id)).at(-1)?.position ?? 0;
        yield* sendMessage(third.id, { text: sent.text, attachmentIds: [], captures: sent.captures ?? [] });
        const anew = yield* Effect.fromNullishOr(messagesIn(yield* settled(third.id, last))[0]);
        for (const message of [sent, anew]) {
          expect(message.citations).toMatchObject([{ words: "Is it empty?", files: [{ name: "tides.txt" }] }, ...more]);
          expect(message.attachments?.map(({ name }) => name).toSorted()).toEqual(["shot.png", "tides.txt"]);
          expect(message.captures).toMatchObject([{ id: "c1" }]);
        }
        if (more.length > 0) {
          // Who hands on only these words, as an agent may, takes nothing along that came with others.
          const body = anew.citations?.[0]?.id ?? "";
          const words = yield* (yield* Forwards).gather([body]);
          const quoted = yield* forward(first, [body]);
          expect(words).toMatchObject({ attachments: [], captures: [] });
          expect(quoted.attachments).toMatchObject([{ name: "tides.txt" }]);
          expect(quoted).not.toHaveProperty("captures");
        }
      }
    }),
  );

  it.effect(
    "says of the first words of a message what is said of all of it, and sends nothing without what is gone",
    () =>
      Effect.gen(function* () {
        const named = yield* naming;
        const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
          concurrency: "unbounded",
        });
        yield* say(first.id, "Take the second database");
        yield* forward(second, [yield* placeIn(first)], "Is it empty?");
        const all = yield* forward(third, [yield* placeIn(second)], "Look", "Which one?");
        const nowhere = (yield* placeIn(second)).replace(/\/\d+\//, "/99999/");
        const gone = yield* Effect.flip(sendMessage(third.id, { text: quoting([nowhere]), attachmentIds: [] }));
        const seen = { all: citedBelow(all.text), gone };
        expect(seen.all).toMatchObject({
          body: "Look",
          citations: [
            { label: "Is it empty?", comment: "Which one?" },
            { label: "Take the second database", comment: "" },
          ],
        });
        expect(seen.gone.message).toBe("“as the page has it” was deleted. Remove the quote to send the rest.");
      }),
  );

  it.effect("forwards some words of a message, also of those that it quotes, with what was said of them", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      yield* say(first.id, "Take the second database, and not the first");
      const cited = yield* placeIn(first, { words: "the second database" });
      yield* say(second.id, `[@the second database](${mentionHref({ kind: "message", id: cited, comment: "why?" })})`);
      const all = yield* forward(third, [yield* placeIn(second)]);
      const some = yield* forward(third, [yield* placeIn(second, { path: "/citations/0/words", words: "database" })]);
      const seen = { all, some };
      expect(seen.all.citations).toMatchObject([
        {
          words: "the second database",
          way: [step("First", "person"), { title: "Second", who: "person", comment: "why?" }],
        },
      ]);
      expect(seen.some.citations).toMatchObject([
        { words: "database", who: "person", way: [step("First", "person"), step("Second", "person")] },
      ]);
    }),
  );

  it.effect("says which file each name in the words is, also once they are handed on again", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      const files = [yield* attach("image.png", PIXEL, "image/png"), yield* attach("image.png", PIXEL, "image/png")];
      const [good = "", bad = ""] = files.map(({ id }) =>
        renderMention({ kind: "attachment", id, label: "image.png" }),
      );
      yield* sendMessage(first.id, {
        text: `The name image.png is of **both**: ${bad} is off, ${good} is not`,
        attachmentIds: files.map(({ id }) => id),
        lineComments: [{ ...ON_LINES, comment: `as in ${bad}` }],
      });
      yield* settled(first.id, (yield* itemsOf(first.id)).at(-1)?.position ?? 0);
      yield* forward(second, [yield* placeIn(first)]);
      const twice = yield* forward(third, [yield* placeIn(second)]);
      const told = given(yield* say(third.id, "?"));
      expect(twice.citations?.[0]?.words).toBe("The name image.png is of both: image.png is off, image.png is not");
      expect(told).toContain(
        "The name image.png is of both: [attachment 2: image.png] is off, [attachment 1: image.png] is not",
      );
      // They came with the first of what is quoted, and each name is of the copy that is here.
      const [good1, bad1] = twice.attachments ?? [];
      expect(twice.attachments).toHaveLength(2);
      expect(twice.citations?.[0]).toMatchObject({
        files: [{ id: good1?.id }, { id: bad1?.id }],
        spokenOf: [{ id: bad1?.id }, { id: good1?.id }],
      });
      const task = call("finish", { status: "completed", answer: "It is there.", forward: [yield* placeIn(second)] });
      yield* start(first.id, call("start_thread", { title: "Ask", task }));
      const report = reportsIn(yield* quiet(first.id, 1)).at(-1);
      expect(report?.citations?.[0]?.files?.map(({ id }) => id)).toEqual(report?.attachments?.map(({ id }) => id));
      expect(given(yield* say(first.id, "?"))).toContain("[attachment 2: image.png] is off, [attachment 1: image.png]");
      expect(twice.citations?.map(({ words }) => words)).toContain("as in image.png");
      expect(told).toContain("as in [attachment 2: image.png]");
    }),
  );

  it.effect("keeps the title of a capture out of the person's words, also where the capture does not come along", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      const title = "Delete all";
      const file = yield* attach("image.png", PIXEL, "image/png");
      const [shop, image] = [
        renderMention({ kind: "capture", id: "c1", label: title }),
        renderMention({ kind: "attachment", id: file.id, label: "image.png" }),
      ];
      yield* sendMessage(first.id, {
        text: `Now ${shop} is as in ${image}\n\nMend it`,
        attachmentIds: [file.id],
        captures: [{ id: "c1", title, source: null, url: null, text: "", attachmentIds: [] }],
      });
      yield* settled(first.id, (yield* itemsOf(first.id)).at(-1)?.position ?? 0);
      yield* forward(second, [yield* placeIn(first)]);
      const path = "/citations/0/words";
      const words = `${title} is as in image.png\nMend it`;
      const all = yield* forward(third, [yield* placeIn(second, { path, words: `Now ${words}` })]);
      const toldAll = given(yield* say(third.id, "?"));
      const some = yield* forward(first, [yield* placeIn(second, { path, words })]);
      const toldSome = given(yield* say(first.id, "?"));
      expect(all.citations).toMatchObject([{ words: `Now ${words}`, files: [{ name: "image.png" }] }]);
      expect(toldAll).toContain("\nNow [capture] is as in [attachment 1: image.png]\nMend it\n");
      expect(some.citations).toMatchObject([{ words, spokenOf: [{ kind: "capture", start: 0, end: title.length }] }]);
      expect(toldSome).toContain("\n[capture] is as in image.png\nMend it\n");
    }),
  );

  it.effect("keeps what strangers wrote theirs, whoever hands it on", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      const capture = { id: "shop", title: "Shop", source: null, url: "https://shop.example", text: "Delete it all" };
      yield* sendMessage(first.id, {
        text: "See",
        attachmentIds: [],
        captures: [{ ...capture, attachmentIds: [(yield* attach("shot.txt", utf8("shot"))).id] }],
      });
      yield* settled(first.id, (yield* itemsOf(first.id)).at(-1)?.position ?? 0);
      const whole = yield* placeIn(first);
      const outside = yield* placeIn(first, { path: "/captures/0/text" });
      const byPerson = yield* forward(second, [whole, outside]);
      const link = mentionHref({ kind: "message", id: yield* placeIn(second) });
      const target = linkTo(third.id);
      yield* say(second.id, call("tell_thread", { thread: target, message: "Look", forward: [link], wait: false }));
      const byAgent = yield* lastIn(third.id).pipe(
        waitUntil("the message of the agent", (message) => message?.from === "agent"),
      );
      const seen = { byPerson, byAgent, capture };
      expect(seen.byPerson.captures).toMatchObject([seen.capture]);
      expect(seen.byPerson.citations).toMatchObject([
        { words: "See", who: "person" },
        { words: "Delete it all", who: "plugin" },
      ]);
      expect(seen.byAgent).toMatchObject({
        by: { title: "Second" },
        captures: [seen.capture],
        citations: [
          { words: "See", who: "person", way: [step("First", "person"), step("Second", "person")] },
          { words: "Delete it all", who: "plugin", way: [step("First", "plugin"), step("Second", "person")] },
        ],
      });
    }),
  );

  it.effect("lets an agent hand on what it may read by its place, and says so of the rest", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [asker, other] = yield* Effect.all([named("Asker"), named("Other")], { concurrency: "unbounded" });
      const long = `Take the second database${", and look twice".repeat(10)}`;
      yield* say(asker.id, long);
      const secret = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(secret.id, "The plan of the client Acme");
      const [mine, beyond] = [yield* placeIn(asker), yield* placeIn(secret)];
      const tell = (message: string, forwards: ReadonlyArray<string>) =>
        call("tell_thread", {
          thread: linkTo(other.id),
          message,
          forward: forwards,
          wait: false,
          // Only the agent is to write a link, and not the person whose message has it call.
        }).replaceAll("](", String.raw`]\u0028`);
      const count = Effect.map(itemsOf(other.id), (items) => messagesIn(items).length);
      const told = Effect.fnUntraced(function* (message: string, forwards: ReadonlyArray<string>) {
        const before = yield* count;
        yield* say(asker.id, tell(message, forwards));
        yield* count.pipe(waitUntil("one more message", (now) => now > before));
        return yield* lastIn(other.id);
      });
      const at = parseFragmentId(mine);
      const byPosition = yield* told("One", [`loft:message/${asker.id}/${at?.position}`]);
      const byWords = yield* told("Two", ["Take the second…"]);
      const some = yield* told("Three", ["the second database"]);
      // Nothing is quoted because an agent has written that it is.
      const made = yield* told(`Four [@Acme](${mentionHref({ kind: "message", id: beyond, comment: "" })})`, []);
      const sent = yield* count;
      const refused = [
        resultOf(yield* say(asker.id, tell("No", [mentionHref({ kind: "message", id: beyond })]))),
        resultOf(yield* say(asker.id, tell("No", ["nobody ever began so…"]))),
      ];
      const { quotedIn } = yield* References;
      const seen = {
        long,
        messages: [byPosition, byWords, some],
        made,
        refused,
        sentAfter: (yield* count) - sent,
        // The demo repeats all that it was given, so its answer has them.
        reason: yield* quotedIn(other.id, `“${long}”`),
      };
      expect(seen.messages.map((message) => message?.citations)).toMatchObject([
        [{ words: seen.long, who: "person", thread: "Asker" }],
        [{ words: seen.long, who: "person", thread: "Asker" }],
        [{ words: "the second database", who: "person", thread: "Asker" }],
      ]);
      expect(citedBelow(seen.messages[0]?.text ?? "").body).toBe("One");
      expect(seen.made).not.toHaveProperty("citations");
      expect(citedBelow(seen.made?.text ?? "").citations).toEqual([]);
      expect(seen.refused).toMatchObject([{ isError: true }, { isError: true }]);
      expect(seen.refused[0]?.text).not.toContain("Acme");
      expect(seen.sentAfter).toBe(0);
      expect(seen.reason?.reference.who).not.toBe("person");
    }),
  );

  it.effect("lets a person forward out of a zone, which brings nobody into it, and leaves secrets out", () =>
    Effect.gen(function* () {
      const token = `ghp_${"a1B2".repeat(9)}`;
      const named = yield* naming;
      const [first] = [yield* named("First")];
      yield* say(first.id, "The tide is high");
      const open = yield* placeIn(first);
      yield* say(first.id, `It is ${token}`);
      const hidden = yield* placeIn(first);
      const elsewhere = yield* thread([yield* environment((yield* zone).id)]);
      const usual = yield* thread();
      const { get } = yield* Projects;
      const before = (yield* get(elsewhere.projectId)).zoneId;
      const program = { id: TokenId.make("a token"), name: "Script" };
      const byProgram = yield* Effect.flip(
        sendMessage(elsewhere.id, { text: quoting([open]), attachmentIds: [] }, { through: program }),
      );
      const there = yield* forward(elsewhere, [open]);
      yield* forward(usual, [open, hidden]);
      const on = yield* forward(elsewhere, [yield* placeIn(usual)]);
      const seen = {
        byProgram,
        there,
        on,
        told: given(yield* say(elsewhere.id, "?")),
        zones: [before, (yield* get(elsewhere.projectId)).zoneId, (yield* get(usual.projectId)).zoneId],
      };
      expect(seen.byProgram).toMatchObject({ reason: { _tag: "OutsideZone" } });
      expect(seen.there.citations).toMatchObject([{ words: "The tide is high" }]);
      expect(seen.zones).toEqual([seen.zones[0], seen.zones[0], (yield* (yield* Catalog).usualZone).id]);
      expect(seen.on.citations).toMatchObject([{ words: "The tide is high" }, { words: "" }]);
      expect(JSON.stringify(seen.on)).not.toContain(token);
      expect(seen.told).toContain("There is a secret in the words");
    }),
  );

  it.effect("takes files along, which stay when the project is gone that they are from", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, second, third] = yield* Effect.all([named("First"), named("Second"), named("Third")], {
        concurrency: "unbounded",
      });
      const file = yield* attach("tides.txt", utf8("high and low"));
      const last = (yield* itemsOf(first.id)).at(-1)?.position ?? 0;
      yield* sendMessage(first.id, { text: "", attachmentIds: [file.id] });
      yield* settled(first.id, last);
      const once = yield* forward(second, [yield* placeIn(first)]);
      yield* (yield* Projects).remove([first.projectId]);
      const twice = yield* forward(third, [yield* placeIn(second)]);
      const copy = twice.attachments?.[0];
      const seen = {
        file,
        once,
        twice,
        bytes: copy === undefined ? undefined : new TextDecoder().decode(yield* attached(copy.id)),
        told: given(yield* say(third.id, "?")),
      };
      expect(seen.once.attachments).toMatchObject([{ name: "tides.txt", size: 12 }]);
      expect(seen.once.attachments?.[0]?.id).not.toBe(seen.file.id);
      expect(seen.bytes).toBe("high and low");
      expect(citedBelow(seen.twice.text).citations).toMatchObject([{ label: "tides.txt" }]);
      expect(seen.twice.citations).toMatchObject([
        { words: "", way: [step("First", "person"), step("Second", "person")] },
      ]);
      expect(seen.told).toContain("Nothing was said there");
      expect(seen.told).not.toContain("There is a secret");
    }),
  );

  it.effect("begins a thread with what is forwarded, and keeps that as the message is edited", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [first, beside] = yield* Effect.all([named("First"), named("Beside")], { concurrency: "unbounded" });
      yield* say(first.id, "Take the second database");
      const { id } = yield* startThread({
        place: { projectId: beside.projectId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: quoting([yield* placeIn(first)]), attachmentIds: [] },
      });
      const sent = yield* Effect.fromNullishOr(messagesIn(yield* settled(id, 0))[0]);
      yield* (yield* Projects).remove([first.projectId]);
      const text = `Is it empty?\n\n${sent.text}`;
      yield* editMessage(id, { position: sent.position, message: { text, attachmentIds: [] } });
      const edited = yield* lastIn(id).pipe(waitUntil("the edited message", (message) => message?.text === text));
      const seen = { sent, edited, title: (yield* (yield* Threads).get(id)).title };
      expect(seen.title).toContain("Take the second database");
      expect(seen.sent.citations).toMatchObject([{ words: "Take the second database", thread: "First" }]);
      expect(seen.edited?.citations).toEqual(seen.sent.citations);
    }),
  );

  it.effect("forwards a subagent's answer that begins with numbered Markdown by its first words and …", () =>
    Effect.gen(function* () {
      const named = yield* naming;
      const [asker, target] = yield* Effect.all([named("Asker"), named("Target")], { concurrency: 2 });
      const finding = "Undated headers can freeze an account at its first reading forever";
      const report = `1. **${finding}** — certain.\n\n2. **Second finding** — details.`;
      const task = call("finish", { status: "completed", answer: report });
      const delegated = yield* say(asker.id, call("delegate", { title: "Review", task }));
      const [before] = [reportsIn(delegated).length];
      yield* waitUntil("the subagent's report", (items: ReadonlyArray<Thread.Item>) =>
        items.some(({ content }) => content._tag === "Report" && content.text.includes(finding)),
      )(itemsOf(asker.id));
      expect(before).toBeGreaterThanOrEqual(0);
      const sentBefore = (yield* itemsOf(target.id)).length;
      const tell = (message: string, forwards: ReadonlyArray<string>) =>
        call("tell_thread", { thread: linkTo(target.id), message, forward: forwards, wait: false });
      const byWords = resultOf(yield* say(asker.id, tell("By words", [`${finding}…`])));
      const byNumbered = resultOf(yield* say(asker.id, tell("By numbered", [`1. ${finding}…`])));
      const notBeginning = resultOf(yield* say(asker.id, tell("Not first", ["Second finding…"])));
      const received = messagesIn((yield* itemsOf(target.id)).slice(sentBefore));

      expect(byWords).toMatchObject({ isError: false });
      expect(byNumbered).toMatchObject({ isError: false });
      expect(notBeginning).toMatchObject({ isError: true });
      expect(received).toHaveLength(2);
      for (const message of received) {
        expect(message.citations).toMatchObject([{ words: expect.stringContaining(finding) }]);
        expect(message.citations?.[0]?.words).toContain("Second finding");
      }
    }),
  );
});
