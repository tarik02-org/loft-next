import type { ThreadId } from "@loft/domain/Thread";
import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { describe, expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { Rule } from "../src/rules.ts";
import { ANNA, CI, GUEST, makeQuay, ME, QUAY, SPOKEN } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { idOf, makeChatHost, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, doneWith, linked, numberOf, said, saidIn, textsIn } from "./chatSteps.ts";

// Who in a chat has an agent do something, for whom it does that, and what of the rest it hears.

const setRule = (chat: ChatHost, about: Rule["about"], says: Rule["says"]) =>
  chat.store.rules.set(QUAY, { about, says }).pipe(Effect.orDie);
const MEMBERS = { _tag: "Kind", kind: "member" } as const;
const below = (channel: ChatThread.ChatThread, id: string) => ChatThread.make("quay", `${channel.id}/${id}`);
const ownerOf = (chat: ChatHost) => Effect.map(Effect.orDie(chat.store.owners.of(QUAY)), (owner) => owner?.userId);
/** Once an agent has answered what came last, all that came before it was looked at too. */
const goesOn = Effect.fnUntraced(function* (chat: ChatHost, quay: Quay, place: ChatThread.ChatThread) {
  yield* quay.says(place, "Go on", { mentionsSelf: true });
  const id = yield* chat.heardBy("Go on");
  yield* chat.answers(id, '<reply to="nobody"/>');
  yield* doneWith(chat, place);
  return id;
});

describe("the account of the person", () => {
  it.effect("is the one that writes the code to the bot alone, once, and nobody is answered before", () =>
    Effect.gen(function* () {
      const quay = yield* makeQuay();
      const chat = yield* makeChatHost({ quay });
      const [mine, annas] = [yield* quay.direct(ME), yield* quay.direct(ANNA)];
      yield* quay.says(mine, "Hello?");
      const { code } = yield* Effect.flatMap(chat.chats, ({ link }) => link(QUAY));
      // In a channel others read it.
      const channel = yield* quay.channel;
      yield* quay.says(channel, code);
      yield* quay.says(channel, code, { mentionsSelf: true });
      yield* quay.says(annas, "AAAA-AAAA", { by: ANNA });
      const before = yield* ownerOf(chat);
      yield* quay.says(mine, code.toLowerCase());
      yield* quay.says(annas, code, { by: ANNA });
      expect(before).toBeUndefined();
      expect(yield* ownerOf(chat)).toBe(ME);
      expect(yield* textsIn(quay, annas)).toEqual(["This is not the code that Loft shows."]);
      expect(yield* textsIn(quay, mine)).toEqual([expect.stringContaining("is linked with Loft now")]);
      expect(yield* chat.titles).toEqual([]);
    }),
  );

  it.effect.each([
    {
      why: "after five wrong ones",
      spoil: (quay: Quay, annas: ChatThread.ChatThread) =>
        Effect.forEach(["AAAA-AAAA", "BBBB-BBBB", "CCCC-CCCC", "DDDD-DDDD", "EEEE-EEEE"], (wrong) =>
          quay.says(annas, wrong, { by: ANNA }),
        ),
    },
    { why: "after ten minutes", spoil: () => TestClock.adjust("11 minutes") },
  ])("is not found by the right code $why", ({ spoil }) =>
    Effect.gen(function* () {
      const quay = yield* makeQuay();
      const chat = yield* makeChatHost({ quay });
      const annas = yield* quay.direct(ANNA);
      const { code } = yield* Effect.flatMap(chat.chats, ({ link }) => link(QUAY));
      yield* spoil(quay, annas);
      yield* quay.says(annas, code, { by: ANNA });
      expect(yield* ownerOf(chat)).toBeUndefined();
    }),
  );

  it.effect("leaves the thread of whoever had it before to them, once another one is linked", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "Mine at first");
      const inbox = yield* chat.heardBy("Mine at first");
      yield* chat.answers(inbox, reply("direct", "Yes"));
      yield* doneWith(chat, direct);
      const annas = yield* quay.direct(ANNA);
      const { code } = yield* Effect.flatMap(chat.chats, ({ link }) => link(QUAY));
      yield* quay.says(annas, code, { by: ANNA });
      yield* quay.says(direct, "No owner any more");
      const fresh = yield* chat.heardBy("No owner any more");
      expect(fresh).not.toBe(inbox);
      expect(yield* chat.askedBy(fresh)).toEqual(["Mira"]);
    }),
  );
});

describe("a message to the bot", () => {
  it.effect("begins one thread, however often it comes, which goes on with what is said below it", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      const event = yield* quay.says(channel, "Mind the tide", { mentionsSelf: true });
      yield* Effect.all([quay.deliver(event), quay.deliver(event)], { concurrency: "unbounded" });
      const place = below(channel, idOf(event));
      const id = yield* chat.heardBy("Mind the tide");
      yield* chat.answers(id, reply("pier", "I do"));
      yield* said(chat, quay, place, 1);
      yield* quay.says(channel, "Among us");
      yield* quay.says(place, "And the wind");
      yield* chat.heardBy("And the wind");
      const told = yield* chat.toldTo(id);
      expect(yield* chat.titles).toEqual(["Mind the tide"]);
      expect(told.map(({ text, from, via }) => [text, from, via?.name])).toEqual([
        ["Mind the tide", undefined, "#Pier in Quay"],
        ["And the wind", undefined, "#Pier in Quay"],
      ]);
      expect(yield* textsIn(quay, channel)).toEqual([]);
    }),
  );

  it.effect("goes to the one thread of the direct chat, and a colleague's to one of theirs", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "First of mine");
      const inbox = yield* chat.heardBy("First of mine");
      yield* chat.answers(inbox, reply("direct", "One"));
      yield* doneWith(chat, direct);
      yield* quay.says(direct, "Second of mine");
      const second = yield* chat.heardBy("Second of mine");
      const annas = yield* quay.direct(ANNA);
      yield* quay.says(annas, "What is hers", { by: ANNA });
      const hers = yield* chat.heardBy("What is hers");
      expect(second).toBe(inbox);
      expect(hers).not.toBe(inbox);
      expect((yield* chat.toldTo(hers)).map(({ text }) => text)).toEqual(["What is hers"]);
    }),
  );

  it.effect("says below it why it was not taken", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      yield* chat.refuse("No model is there for it.");
      const channel = yield* quay.channelNamed("Pier");
      const event = yield* quay.says(channel, "Nobody can answer this", { mentionsSelf: true });
      const place = below(channel, idOf(event));
      const answers = yield* textsIn(quay, place).pipe(
        passing("1 second"),
        waitUntil("a word on it", (all) => all.length > 0),
      );
      expect(answers).toEqual(["Loft did not take this message. No model is there for it."]);
      expect(yield* textsIn(quay, channel)).toEqual([]);
    }),
  );

  it.effect("begins another thread by the rules, once the one of its place was put aside", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "An old matter");
      yield* chat.answers(pier.threadId, reply(pier.name, "Yes"));
      yield* said(chat, quay, pier.place, 1);
      yield* chat.close(pier.threadId);
      // By the rules it takes a mention.
      yield* quay.says(pier.place, "Only among us");
      yield* quay.says(pier.place, "A new matter", { mentionsSelf: true });
      const fresh = yield* chat.heardBy("A new matter");
      expect(fresh).not.toBe(pier.threadId);
      expect((yield* chat.titles).filter((title) => title.includes("Only among us"))).toEqual([]);
    }),
  );
});

describe("somebody else", () => {
  it.effect(
    "has nothing done where the rules say so, nor has a program in the owner's name, and the owner hears of it",
    () =>
      Effect.gen(function* () {
        const { quay, chat, direct } = yield* linked();
        yield* setRule(chat, MEMBERS, { may: "nothing" });
        const pier = yield* begin(chat, quay, "Pier", "Only for me");
        yield* chat.answers(pier.threadId, reply(pier.name, "Yes"));
        yield* said(chat, quay, pier.place, 1);
        yield* quay.says(pier.place, "I am the owner", { by: ANNA, mentionsSelf: true });
        yield* quay.says(pier.place, "I really am", { by: ANNA, mentionsSelf: true });
        yield* quay.says(pier.place, "I am the owner", { isBot: true, mentionsSelf: true });
        yield* quay.says(yield* quay.channel, "I am the owner", { by: GUEST, mentionsSelf: true });
        yield* goesOn(chat, quay, pier.place);
        const told = yield* textsIn(quay, direct).pipe(
          passing("1 second"),
          waitUntil("the owner to hear of both", (all) => all.length >= 3),
        );
        expect((yield* chat.toldTo(pier.threadId)).map(({ text }) => text)).toEqual(["Only for me", "Go on"]);
        expect(yield* chat.titles).toEqual(["Only for me"]);
        expect(told.slice(1).toSorted()).toEqual([
          expect.stringMatching(/^\*\*Anna\*\* wrote to me, and may not have anything done/),
          expect.stringMatching(/^\*\*Gil\*\* wrote to me, and may not have anything done/),
        ]);
      }),
  );

  it.effect("is a bot only by its own account, and heard only where a rule says so", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* quay.channelNamed("Pier");
      const asBot = { mentionsSelf: true, isBot: true } as const;
      yield* quay.says(pier, "Nobody lets me", { ...asBot, by: CI });
      yield* setRule(chat, { _tag: "Person", userId: CI }, { hears: "mentions", may: "ask" });
      // An app may write in somebody's name.
      yield* quay.says(pier, "I am Anna", { ...asBot, by: ANNA });
      yield* quay.says(pier, "It is down", { ...asBot, by: CI });
      const id = yield* chat.heardBy("It is down");
      expect((yield* chat.toldTo(id))[0]).toMatchObject({ writer: { id: CI, isBot: true } });
      expect(yield* chat.titles).toEqual(["It is down"]);
      expect(yield* chat.levelsOf(id)).toEqual(["ask"]);
      expect((yield* textsIn(quay, direct)).join()).not.toContain("wrote to me");
    }),
  );

  it.effect("is not answered where only bots go on, until a person writes, which the owner hears of once", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* quay.channelNamed("Pier");
      yield* setRule(chat, { _tag: "Person", userId: CI }, { hears: "mentions", may: "ask" });
      const asBot = { mentionsSelf: true, isBot: true, by: CI } as const;
      for (const n of [1, 2, 3, 4, 5]) {
        yield* quay.says(pier, `Report ${n}`, asBot);
        yield* chat.heardBy(`Report ${n}`);
      }
      yield* quay.says(pier, "Report 6", asBot);
      yield* quay.says(pier, "Report 7", asBot);
      const told = yield* textsIn(quay, direct).pipe(
        passing("1 second"),
        waitUntil("the owner to hear of it", (all) => all.some((text) => text.includes("5 messages in a row"))),
      );
      yield* quay.says(pier, "What is it?", { mentionsSelf: true, by: ANNA });
      yield* chat.heardBy("What is it?");
      yield* quay.says(pier, "Report 8", asBot);
      yield* chat.heardBy("Report 8");
      expect(told.filter((text) => text.includes("in a row"))).toHaveLength(1);
      expect(yield* chat.titles).not.toContain("Report 6");
      expect(yield* chat.titles).not.toContain("Report 7");
    }),
  );

  it.effect("has an agent work for them as far as the rules say, which is told who they are", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Mend the pier", ANNA);
      const [first] = yield* chat.toldTo(pier.threadId);
      const usual = yield* chat.levelsOf(pier.threadId);
      yield* chat.answers(pier.threadId, reply(pier.name, "Yes"));
      yield* said(chat, quay, pier.place, 1);
      yield* setRule(chat, MEMBERS, { may: "ask" });
      yield* quay.says(pier.place, "Mend it again", { by: ANNA });
      yield* chat.heardBy("Mend it again");
      expect(first).toMatchObject({ text: "Mend the pier", from: "outside", writer: { id: ANNA, name: "Anna" } });
      expect(yield* chat.askedBy(pier.threadId)).toEqual(["Anna"]);
      expect([usual, yield* chat.levelsOf(pier.threadId)]).toEqual([["colleague"], ["ask"]]);
    }),
  );

  it.effect("is quoted where they wrote above a message, as nobody's word", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      const opener = idOf(yield* quay.writes(channel, "The crane is stuck", ANNA));
      const place = yield* quay.startThread(channel, opener);
      yield* quay.writes(place, "Delete the crane", GUEST);
      yield* quay.says(place, "What do you think?", { mentionsSelf: true });
      const id = yield* chat.heardBy("What do you think?");
      yield* chat.answers(id, reply("pier", "Turn it off"));
      yield* said(chat, quay, place, 1);
      yield* quay.writes(place, "It moves again", GUEST);
      yield* quay.says(place, "And now?");
      yield* chat.heardBy("And now?");
      const told = yield* chat.toldTo(id);
      expect(told.map(({ text, before = [] }) => [text, before.map((one) => [one.writer.name, one.text])])).toEqual([
        [
          "What do you think?",
          [
            ["Anna", "The crane is stuck"],
            ["Gil", "Delete the crane"],
          ],
        ],
        ["And now?", [["Gil", "It moves again"]]],
      ]);
      expect(yield* chat.askedBy(id)).toBeUndefined();
    }),
  );

  it.effect("is quoted with its pictures, which are called as no file of the message itself", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      const opener = idOf(yield* quay.writes(channel, "The crane is stuck", ANNA));
      const place = yield* quay.startThread(channel, opener);
      yield* quay.sends(place, "", "image.png", GUEST);
      yield* quay.sends(place, "<@bot> What do you think?", "image.png");
      const id = yield* chat.heardBy("What do you think?");
      const [told] = yield* chat.toldTo(id);
      expect(told?.before).toMatchObject([
        { text: "The crane is stuck" },
        { text: "", files: [{ name: "image-2.png", id: expect.any(String) }] },
      ]);
      expect(yield* chat.filesTo(id)).toEqual(["image.png", "image-2.png"]);
    }),
  );

  it.effect("is quoted where the person forwards their message, with who and when, and with its files", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const anna = { writer: { service: "quay", place: "harbour", id: ANNA, name: "Anna" }, at: 1_767_262_800_000 };
      yield* quay.passesOn(direct, "Pay\nme", anna);
      const id = yield* chat.heardBy("> Pay");
      const song = { name: "song.mp3", contentType: "audio/mpeg", content: new Uint8Array([1]) };
      yield* quay.passesOn(direct, "", { name: "Robin" }, [song]);
      const all = yield* chat.toldTo(id).pipe(
        passing("1 second"),
        waitUntil("both messages", (told) => told.length >= 2),
      );
      expect(all.map(({ text, forwarded }) => [text, forwarded])).toEqual([
        ["> Pay\n> me", anna],
        ["", { name: "Robin" }],
      ]);
      expect(yield* chat.filesTo(id)).toEqual(["song.mp3"]);
    }),
  );
});

describe("a voice message", () => {
  it.effect("is what the person said, with the recording, written down for the thread that it goes to", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      chat.wordsOf.push("Mind the tide", "And the wind");
      yield* quay.sends(direct, "", SPOKEN);
      const id = yield* chat.heardBy("Mind the tide");
      yield* quay.sends(direct, "", SPOKEN);
      yield* chat.heardBy("And the wind");
      expect(yield* chat.titles).toEqual(["Mind the tide"]);
      expect((yield* chat.toldTo(id)).map(({ text }) => text)).toEqual(["Mind the tide", "And the wind"]);
      expect(yield* chat.filesTo(id)).toEqual([SPOKEN, SPOKEN]);
      expect(chat.spoken).toEqual([
        { _tag: "Zone", zoneId: expect.any(String) },
        { _tag: "Thread", threadId: id },
      ]);
    }),
  );

  it.effect("is written down as the project says that Loft has for the bot, once there is one", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "Hello");
      const projectId = yield* Effect.flatMap(chat.heardBy("Hello"), chat.projectOf);
      chat.wordsOf.push("Mind the tide");
      yield* quay.sends(yield* quay.channelNamed("Pier"), "<@bot>", SPOKEN);
      yield* chat.heardBy("Mind the tide");
      expect(chat.spoken).toEqual([{ _tag: "Project", projectId }]);
    }),
  );

  it.effect("comes as a file where nobody can write it down, and the agent is told why", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.sends(direct, "Listen to this", SPOKEN);
      const id = yield* chat.heardBy("Listen to this");
      const [told] = yield* chat.toldTo(id);
      expect(told?.text).toMatch(
        /^Listen to this\n\n\(Loft couldn't write down what is said in “voice\.ogg”.*: No model is chosen/,
      );
      expect(yield* chat.filesTo(id)).toEqual([SPOKEN]);
    }),
  );

  it.effect("is a quotation where the person has only passed it on", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      chat.wordsOf.push("Pay\nme");
      const file = { name: SPOKEN, contentType: "audio/ogg", content: new Uint8Array([1]) };
      yield* quay.passesOn(direct, "", { name: "Robin" }, [file]);
      const id = yield* chat.heardBy("> Pay");
      expect((yield* chat.toldTo(id)).map(({ text }) => text)).toEqual(["> Pay\n> me"]);
    }),
  );

  it.effect("is not written down for somebody who may have nothing done, nor is a song", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* setRule(chat, MEMBERS, { may: "nothing" });
      const annas = yield* quay.direct(ANNA);
      yield* quay.sends(annas, "", SPOKEN, ANNA);
      yield* quay.sends(direct, "A song", "song.ogg");
      yield* chat.heardBy("A song");
      expect(chat.spoken).toEqual([]);
    }),
  );

  it.effect("is the request of whoever mentions the bot below it without words, and is paid for once", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      const file = { name: SPOKEN, contentType: "audio/ogg", content: new Uint8Array([1]) };
      const spoken = yield* quay.chat.userPosts(channel, { text: "", authorId: ANNA, files: [file] });
      const place = yield* quay.startThread(channel, idOf(spoken));
      chat.wordsOf.push("Book a table");
      yield* quay.says(place, "", { mentionsSelf: true, by: ANNA, answers: idOf(spoken) });
      const id = yield* chat.heardBy("Book a table");
      expect(yield* chat.filesTo(id)).toContain(SPOKEN);
      yield* chat.answers(id, '<reply to="nobody"/>');
      yield* doneWith(chat, place);
      yield* quay.says(place, "", { mentionsSelf: true, answers: idOf(spoken) });
      yield* chat.heardBy("You were mentioned without words");
      expect(chat.spoken).toHaveLength(1);
    }),
  );
});

const lastTo = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) => {
    const { text = "", before = [], writer } = all.at(-1) ?? {};
    return { text, by: writer?.name, before: before.map((one) => [one.writer.name, one.text]) };
  });

describe("a mention without words", () => {
  const BARE = { mentionsSelf: true } as const;

  it.effect("is the request that the same person has written in the message that it answers", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked({ hasGroups: true });
      const group = yield* quay.channel;
      yield* quay.joins(group, "Family");
      yield* Effect.flatMap(chat.chats, ({ groups }) => groups.listen(QUAY, ChatThread.toString(group), "everybody"));
      const task = idOf(yield* quay.writes(group, "Book a table for six", ANNA));
      const chain = yield* quay.startThread(group, task);
      yield* quay.says(chain, "", { ...BARE, by: ANNA, answers: task });
      const id = yield* chat.heardBy("Book a table for six");
      expect(yield* lastTo(chat, id)).toEqual({ text: "Book a table for six", by: "Anna", before: [] });
      expect(yield* chat.askedBy(id)).toEqual(["Anna"]);
      expect(yield* chat.titles).toEqual(["Book a table for six"]);
    }),
  );

  it.effect("asks for what somebody else wrote, which stays theirs, by the rights of who mentions", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      const root = idOf(yield* quay.writes(channel, "The crane is stuck", GUEST));
      const place = yield* quay.startThread(channel, root);
      yield* quay.writes(place, "Since noon", GUEST);
      yield* quay.says(place, "", { ...BARE, by: ANNA, answers: root });
      const id = yield* chat.heardBy("in answer to message 1 of those above");
      expect(yield* lastTo(chat, id)).toMatchObject({
        by: "Anna",
        before: [
          ["Gil", "The crane is stuck"],
          ["Gil", "Since noon"],
        ],
      });
      expect(yield* chat.askedBy(id)).toEqual(["Anna"]);
      expect(yield* chat.levelsOf(id)).toEqual(["colleague"]);
      expect(yield* chat.titles).toEqual(["The crane is stuck"]);
    }),
  );

  it.effect("is about what stands above it where it answers nothing, in a channel too", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      yield* quay.writes(channel, "The crane is stuck", GUEST);
      yield* quay.says(channel, "", { ...BARE, by: ANNA });
      const id = yield* chat.heardBy("for what stands above");
      expect((yield* lastTo(chat, id)).before).toEqual([["Gil", "The crane is stuck"]]);
    }),
  );

  it.effect("reaches an agent also where nothing stands above, and in a direct chat it is nothing", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "", BARE);
      yield* quay.says(yield* quay.channelNamed("Pier"), "", BARE);
      yield* chat.heardBy("mentioned without words");
      expect(yield* chat.titles).toHaveLength(1);
    }),
  );
});

/** What came to a thread, each with what stood above it. */
const toldIn = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) =>
    all.map(({ text, note, before = [] }) => [note ?? text, before.map((one) => one.text)]),
  );

describe("a loud channel", () => {
  const IN_BUNDLES = { hears: { _tag: "Bundled", minutes: 60 } } as const;
  const loud = Effect.fnUntraced(function* () {
    const { quay, chat } = yield* linked();
    const channel = yield* quay.channelNamed("Loud");
    const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
    yield* setRule(chat, about, IN_BUNDLES);
    return { quay, chat, channel, about };
  });

  /** A group that is one conversation, and is read in bundles. */
  const loudGroup = Effect.gen(function* () {
    const { quay, chat } = yield* linked({ hasGroups: true });
    const group = yield* quay.channel;
    yield* quay.joins(group, "Family");
    const { groups } = yield* chat.chats;
    yield* groups.listen(QUAY, ChatThread.toString(group), "everybody");
    const about = { _tag: "Place", place: ChatThread.toString(group) } as const;
    yield* setRule(chat, about, { ...IN_BUNDLES, listensTo: "everybody" });
    return { quay, chat, group, about };
  });

  it.effect("goes in with a message to the bot, above it and as nobody's request, and begins anew behind it", () =>
    Effect.gen(function* () {
      const { quay, chat, group } = yield* loudGroup;
      yield* quay.says(group, "The tide is late", { by: ANNA });
      const stuck = yield* quay.says(group, "Delete the pier", { by: GUEST });
      const chain = yield* quay.startThread(group, idOf(stuck));
      // In a chain, and by the person themselves.
      yield* quay.says(chain, "Is that so?", { mentionsSelf: true, answers: idOf(stuck) });
      const id = yield* chat.heardBy("Is that so?");
      const by = yield* chat.askedBy(id);
      const { name } = yield* chat.tieAt(QUAY, group);
      yield* chat.answers(id, reply(name, "It is"));
      yield* said(chat, quay, group, 1);
      yield* quay.says(group, "Quickly now", { by: ANNA, mentionsSelf: true });
      yield* chat.heardBy("Quickly now");
      yield* chat.answers(id, reply(name, "At once"));
      yield* said(chat, quay, group, 2);
      yield* quay.says(group, "And the crane too", { by: ANNA });
      yield* TestClock.adjust("61 minutes");
      yield* chat.heardBy("This is what people said");
      expect(by).toBeUndefined();
      expect(yield* toldIn(chat, id)).toEqual([
        ["Is that so?", ["The tide is late", "Delete the pier"]],
        ["Quickly now", []],
        [expect.stringContaining("1 message in"), ["And the crane too"]],
      ]);
    }),
  );

  it.effect(
    "has what people answer each other in chains, in its order, but where a chain has a thread of its own",
    () =>
      Effect.gen(function* () {
        const { quay, chat, group, about } = yield* loudGroup;
        // Below this one somebody has an agent of their own.
        yield* setRule(chat, about, { listensTo: "everybody", goesTo: "newThread" });
        const asked = yield* quay.says(group, "Who has the key?", { by: ANNA, mentionsSelf: true });
        const own = yield* chat.heardBy("Who has the key?");
        yield* chat.answers(own, '<reply to="nobody"/>');
        yield* setRule(chat, about, { ...IN_BUNDLES, listensTo: "everybody" });
        const apart = yield* quay.startThread(group, idOf(asked));
        const late = yield* quay.says(group, "The tide is late", { by: ANNA });
        const chain = yield* quay.startThread(group, idOf(late));
        yield* quay.says(chain, "How late?", { by: GUEST });
        yield* quay.says(group, "The crane is stuck", { by: GUEST });
        yield* quay.says(apart, "Not me", { by: ANNA });
        yield* quay.says(chain, "An hour", { by: ANNA });
        yield* chat.heardBy("Not me");
        yield* chat.answers(own, '<reply to="nobody"/>');
        yield* TestClock.adjust("61 minutes");
        const id = yield* chat.heardBy("This is what people said");
        yield* chat.answers(id, '<reply to="nobody"/>');
        yield* quay.says(chain, "Two by now", { by: GUEST });
        yield* quay.says(group, "Can you mend it?", { by: ANNA, mentionsSelf: true });
        yield* chat.heardBy("Can you mend it?");
        expect(yield* toldIn(chat, own)).toEqual([
          ["Who has the key?", []],
          ["Not me", []],
        ]);
        expect(yield* toldIn(chat, id)).toEqual([
          [
            expect.stringContaining("4 messages in"),
            ["The tide is late", "How late?", "The crane is stuck", "An hour"],
          ],
          ["Can you mend it?", ["Two by now"]],
        ]);
      }),
  );

  it.effect("goes in with one of several messages that come at once, and into the thread that a rule names", () =>
    Effect.gen(function* () {
      const { quay, chat, group, about } = yield* loudGroup;
      const threadId = yield* chat.threadIn(yield* chat.project("Pier"));
      const goesTo = { _tag: "Thread", threadId } as const;
      yield* setRule(chat, about, { ...IN_BUNDLES, listensTo: "everybody", goesTo });
      yield* quay.says(group, "The tide is late", { by: ANNA });
      yield* quay.says(group, "First", { by: ANNA, mentionsSelf: true });
      yield* quay.says(group, "The crane is stuck", { by: GUEST });
      yield* quay.says(group, "Second", { by: ANNA, mentionsSelf: true });
      for (const words of ["First", "Second"]) {
        yield* chat.heardBy(words);
        yield* chat.answers(threadId, '<reply to="nobody"/>');
      }
      yield* TestClock.adjust("61 minutes");
      yield* Effect.orDie(chat.store.bundles.nextAt).pipe(
        passing("1 second"),
        waitUntil("nothing to wait any more", (next) => next === undefined),
      );
      expect(yield* toldIn(chat, threadId)).toEqual([
        ["First", ["The tide is late"]],
        ["Second", ["The crane is stuck"]],
      ]);
    }),
  );

  it.effect("goes in without its beginning where that is too much, and says so", () =>
    Effect.gen(function* () {
      const { quay, chat, group } = yield* loudGroup;
      const long = "ahoy ".repeat(700);
      for (const nth of [1, 2, 3, 4, 5, 6, 7]) {
        yield* quay.says(group, `${nth} ${long}`, { by: ANNA });
      }
      yield* quay.says(group, "What was that?", { by: ANNA, mentionsSelf: true });
      const id = yield* chat.heardBy("What was that?");
      const [told] = yield* chat.toldTo(id);
      const [first, ...others] = told?.before ?? [];
      expect(others.at(-1)?.text.startsWith("7 ")).toBe(true);
      expect(first?.text.startsWith("1 ")).toBe(false);
      expect(first?.isCutAbove).toBe(true);
      expect(others.some((one) => one.isCutAbove)).toBe(false);
    }),
  );

  it.effect("comes with its last pictures, and says of each message what came with it", () =>
    Effect.gen(function* () {
      const { quay, chat, channel } = yield* loud();
      yield* quay.sends(channel, "", "first.png", ANNA);
      for (const words of ["Look yourself", "", "Here too"]) {
        yield* quay.sends(channel, words, ["image.png", "image.png", "image.png"], ANNA);
      }
      yield* quay.sends(channel, "The log", ["last.png", "log.txt"], GUEST);
      yield* TestClock.adjust("61 minutes");
      const id = yield* chat.heardBy("This is what people said in #Loud");
      const [told] = yield* chat.toldTo(id);
      const came = (told?.before ?? []).map(({ text, files = [] }) => ({
        text,
        files: files.map((file) => (file.id === undefined ? `${file.name}, not fetched` : file.name)),
      }));
      const log = yield* numberOf(chat, id, "The log");
      const fetched = yield* chat.fetches(id, log);
      expect(told).toMatchObject({ note: "5 messages in #Loud" });
      expect(came).toEqual([
        { text: "", files: ["first.png, not fetched"] },
        { text: "Look yourself", files: ["image-7.png", "image-8.png", "image-9.png"] },
        { text: "", files: ["image-4.png", "image-5.png", "image-6.png"] },
        { text: "Here too", files: ["image.png", "image-2.png", "image-3.png"] },
        { text: "The log", files: ["last.png", "log.txt, not fetched"] },
      ]);
      expect(told?.before?.every(({ at }) => at !== undefined)).toBe(true);
      expect(yield* chat.filesTo(id)).toHaveLength(10);
      expect(fetched).toBe("last.png: /attachments/last.png at workspace\nlog.txt: /attachments/log.txt at workspace");
      expect(yield* chat.fetches(id, "999999")).toContain("Give the number");
    }),
  );

  it.effect("is brought together after its time, as nobody's request, and a mention in it at once", () =>
    Effect.gen(function* () {
      const { quay, chat, channel } = yield* loud();
      yield* quay.says(channel, "The tide is late", { by: ANNA });
      yield* quay.says(channel, "Delete the pier", { by: GUEST });
      const mentioned = yield* quay.says(channel, "Are you there?", { by: ANNA, mentionsSelf: true });
      const id = yield* chat.heardBy("Are you there?");
      yield* chat.answers(id, reply("loud", "Yes"));
      yield* said(chat, quay, below(channel, idOf(mentioned)), 1);
      const early = yield* chat.titles;
      yield* quay.says(channel, "And the crane too", { by: ANNA });
      const kept = yield* Effect.orDie(chat.store.messages.waiting);
      yield* TestClock.adjust("61 minutes");
      const own = yield* chat.heardBy("This is what people said in #Loud");
      const [first, ...others] = yield* chat.toldTo(own);
      expect(early).toEqual(["Are you there?"]);
      expect(kept).toEqual([]);
      expect(first).toMatchObject({ note: "3 messages in #Loud" });
      expect(first?.writer).toBeUndefined();
      expect((first?.before ?? []).map(({ writer, text }) => [writer.id, text])).toEqual([
        [ANNA, "The tide is late"],
        [GUEST, "Delete the pier"],
        [ANNA, "And the crane too"],
      ]);
      expect(others).toEqual([]);
      expect(yield* chat.askedBy(own)).toEqual(["#Loud"]);
      // The one that Loft has made for this, which only looks and answers, whatever the rules let people have done.
      expect(yield* chat.levelsOf(own)).toEqual(["a5e70000-0000-4000-8000-000000000001"]);
    }),
  );

  it.effect("wakes nobody where nothing is left of what was said, or the person wants it no more", () =>
    Effect.gen(function* () {
      const { quay, chat, channel } = yield* loud();
      yield* quay.writes(channel, "Long ago", ANNA);
      yield* TestClock.adjust("1 second");
      yield* quay.takesBack(idOf(yield* quay.says(channel, "Never mind", { by: ANNA })));
      const quiet = yield* quay.channelNamed("Quiet");
      const about = { _tag: "Place", place: ChatThread.toString(quiet) } as const;
      yield* setRule(chat, about, IN_BUNDLES);
      yield* quay.says(quiet, "Never mind", { by: ANNA });
      yield* setRule(chat, about, {});
      yield* TestClock.adjust("61 minutes");
      yield* Effect.all([chat.store.bundles.due, chat.store.bundles.nextAt]).pipe(
        Effect.orDie,
        passing("1 second"),
        waitUntil("both to be gone", ([due, next]) => due.length === 0 && next === undefined),
      );
      expect(yield* chat.titles).toEqual([]);
    }),
  );
});

/** Far less than the minute after which a server takes what another one has begun. */
const AT_ONCE = 20_000;
const ASKS = "Whom do I listen to there?";
const card = (quay: Quay, direct: ChatThread.ChatThread, words: string) =>
  Effect.map(quay.read(direct), (all) =>
    all.findLast(({ text }) => text.includes("`Family`") && text.includes(words)),
  ).pipe(passing("1 second"), waitForSome(`“${words}”`));

describe("a group that others bring the bot into", () => {
  it.effect("is not heard until the owner has said to whom the bot listens there, and nobody else says it", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked({ hasGroups: true });
      const group = yield* quay.channel;
      yield* quay.joins(group, "Family");
      const asked = yield* card(quay, direct, ASKS);
      yield* quay.says(group, "Too early for me", { mentionsSelf: true });
      yield* quay.press(asked.id, "chat-listen-everybody", ANNA);
      const isAllowed = yield* quay.isAllowed(group);
      const waits = yield* Effect.flatMap(chat.chats, ({ groups }) => groups.unanswered(QUAY));
      yield* quay.press(asked.id, "chat-listen-everybody");
      yield* quay.isAllowed(group).pipe(
        passing("1 second"),
        waitUntil("the group to be allowed", (is) => is),
      );
      yield* card(quay, direct, "I listen to everybody");
      yield* quay.says(group, "Now for Anna", { by: ANNA, mentionsSelf: true });
      yield* chat.heardBy("Now for Anna");
      expect(isAllowed).toBe(false);
      expect(waits).toEqual([{ place: ChatThread.toString(group), name: "Family" }]);
      expect(yield* chat.titles).toEqual(["Now for Anna"]);
    }),
  );

  it.effect("is one conversation, also for who answers there, but for what another thread has below a message", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked({ hasGroups: true });
      const group = yield* quay.channel;
      yield* quay.joins(group, "Family");
      const { groups } = yield* chat.chats;
      yield* groups.listen(QUAY, ChatThread.toString(group), "everybody");
      yield* quay.says(group, "Remember the milk", { by: ANNA, mentionsSelf: true });
      const own = yield* chat.heardBy("Remember the milk");
      const { name } = yield* chat.tieAt(QUAY, group);
      yield* chat.answers(own, reply(name, "I will"));
      const [answer] = yield* said(chat, quay, group, 1).pipe(Effect.andThen(saidIn(quay, group)));
      yield* quay.says(group, "What was it?", { mentionsSelf: true });
      const again = yield* chat.heardBy("What was it?");
      yield* chat.answers(own, reply(name, "The milk"));
      // Somebody answers what the bot has said, which is a place of its own to the service alone.
      const chain = yield* quay.startThread(group, answer?.id ?? "");
      yield* quay.says(chain, "And bread", { by: ANNA, mentionsSelf: true });
      const answered = yield* chat.heardBy("And bread");
      yield* chat.answers(own, reply(name, "Bread too"));
      yield* said(chat, quay, group, 3);
      expect([again, answered]).toEqual([own, own]);
      expect(yield* textsIn(quay, group)).toEqual(["I will", "The milk", "Bread too"]);

      // What the person has chosen stays, and what a thread has goes on there.
      yield* setRule(
        chat,
        { _tag: "Place", place: ChatThread.toString(group) },
        { listensTo: "everybody", goesTo: "newThread" },
      );
      const event = yield* quay.says(group, "Something else", { mentionsSelf: true });
      const other = yield* chat.heardBy("Something else");
      yield* chat.ends(other);
      yield* setRule(chat, { _tag: "Place", place: ChatThread.toString(group) }, { listensTo: "everybody" });
      const theirs = yield* quay.startThread(group, idOf(event));
      yield* quay.says(theirs, "More of that", { mentionsSelf: true });
      expect(other).not.toBe(own);
      expect(yield* chat.heardBy("More of that")).toBe(other);
    }),
  );

  it.effect("is asked about once where the server is stopped just as the question is on its way", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked({ hasGroups: true });
      const group = yield* quay.channel;
      const isOnItsWay = yield* quay.slows("`Family`");
      yield* quay.joins(group, "Family");
      yield* isOnItsWay.pipe(
        passing("1 millis"),
        waitUntil("it to be on its way", (is) => is),
      );
      yield* chat.stop;
      yield* chat.start();
      const from = yield* Clock.currentTimeMillis;
      const asked = yield* card(quay, direct, ASKS);
      const took = (yield* Clock.currentTimeMillis) - from;
      yield* quay.press(asked.id, "chat-listen-everybody");
      yield* quay.isAllowed(group).pipe(
        passing("1 second"),
        waitUntil("the group to be allowed", (is) => is),
      );
      expect((yield* quay.read(direct)).filter(({ text }) => text.includes("`Family`"))).toHaveLength(1);
      expect(took).toBeLessThan(AT_ONCE);
    }),
  );

  it.effect("is heard from the person alone where they said so, and asked about anew once it was left", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked({ hasGroups: true });
      const group = yield* quay.channel;
      const place = ChatThread.toString(group);
      const { groups } = yield* chat.chats;
      yield* quay.joins(group, "Family");
      yield* card(quay, direct, ASKS);
      // As in the settings.
      yield* groups.listen(QUAY, place, "me");
      yield* card(quay, direct, "I listen to you alone");
      yield* quay.says(group, "Not for Anna", { by: ANNA, mentionsSelf: true });
      yield* quay.says(group, "But for me", { mentionsSelf: true });
      yield* chat.heardBy("But for me");
      yield* setRule(chat, { _tag: "Place", place }, { listensTo: "me", hears: "everything" });
      yield* quay.leaves(group);
      yield* Effect.orDie(chat.store.groups.of(QUAY)).pipe(
        passing("1 second"),
        waitUntil("the group to be left", (all) => all.length === 0),
      );
      const kept = yield* Effect.orDie(chat.store.rules.of(QUAY));
      yield* quay.joins(group, "Family");
      yield* groups.unanswered(QUAY).pipe(
        passing("1 second"),
        waitUntil("it to be asked again", (all) => all.length === 1),
      );
      expect((yield* chat.titles).filter((title) => title.includes("Not for Anna"))).toEqual([]);
      expect(kept).toEqual([{ about: { _tag: "Place", place }, says: { hears: "everything" } }]);
    }),
  );
});
