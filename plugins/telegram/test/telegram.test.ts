import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { AtWork } from "@loft/plugin-chat/contract/WorkSign";
import { expect, it } from "@effect/vitest";
import { Button, linkButton } from "effect/chat/ChatUi";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import { identity } from "effect/Function";
import * as Stream from "effect/Stream";

import {
  ACCOUNT,
  ALONE,
  ANNA,
  becomingSupergroup,
  CREW,
  CREW_NOW,
  FAMILY,
  FORUM,
  joinedOf,
  mentionIn,
  messageOf,
  MIRA,
  stopOf,
  TOKEN,
  USERNAME,
} from "../src/testing/fakeTelegram.ts";
import { beforeId } from "../src/server/places.ts";
import { at, makeTelegramHere } from "./telegramHere.ts";

/** A server that has a bot. */
const desk = Effect.gen(function* () {
  const here = yield* makeTelegramHere;
  const server = yield* here.start;
  yield* server.save(yield* here.wanted());
  return { ...here, server, bot: yield* server.connection };
});
const inGroup = (id: number, text: string, more: object = {}) =>
  messageOf(id, text, { chat: FAMILY, ...(text.includes(USERNAME) ? mentionIn(text) : {}), ...more });
const sound = (id: string) => ({ file_id: id, file_unique_id: id, duration: 3, mime_type: "audio/ogg" });
const photo = (id: string) => ({ photo: [{ file_id: id, width: 9, height: 9 }], media_group_id: "album" });
const edited = ({ message }: { readonly message: object }) => ({ edited_message: { ...message, edit_date: 77 } });
const put = (...all: ReadonlyArray<string>) => all.map((emoji) => ({ type: "emoji", emoji }));
/** What Mira says to a message there. */
const answering = (target: number, by: object = ANNA) => ({
  reply_to_message: { message_id: target, date: 1, chat: FAMILY, from: by },
  from: MIRA,
});

it.effect("adds a bot by its token, and says what is wrong with others", () =>
  Effect.gen(function* () {
    const here = yield* makeTelegramHere;
    const { telegram, wanted } = here;
    const { save } = yield* here.start;
    const refused = Effect.fnUntraced(function* (token?: string) {
      return (yield* Effect.flip(save(yield* wanted(token)))).detail;
    });
    const wrong = [yield* refused("7002:other"), yield* refused("no token at all")];
    telegram.now.webhook = "https://elsewhere.example/hook";
    wrong.push(yield* refused());
    telegram.now.webhook = "";
    const added = yield* save(yield* wanted());
    const seen = { wrong, added, again: yield* refused() };
    expect(seen.wrong).toEqual([
      "Telegram does not know this token. @BotFather shows the one that is good now.",
      "Telegram does not know this token. @BotFather shows the one that is good now.",
      "Telegram sends what this bot hears to elsewhere.example. Turn that off there, or make another bot for Loft.",
    ]);
    expect(seen.added).toMatchObject({ accountId: ACCOUNT, username: USERNAME, name: "Quay", problem: null });
    expect(seen.again).toBe(`@${USERNAME} is here already. Change that one.`);
    expect(JSON.stringify(seen)).not.toContain(TOKEN);
  }),
);

it.effect("hears a direct chat, with the code of the link, and an album as one message", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    const { aloneWith, linkWith, readable, who } = bot;
    const { message: words } = messageOf(4, "", { ...photo("two"), caption: "Our boats" });
    yield* telegram.happens(messageOf(1, "/start"), messageOf(2, "/start ABCD-2345"), messageOf(3, "", photo("one")), {
      message: { ...words, text: undefined },
    });
    const all = yield* server.heard(2);
    const { known, kind } = yield* who(String(MIRA.id));
    const seen = {
      link: linkWith?.("ABCD-2345"),
      said: yield* Effect.forEach(all, ({ message }) => readable(message)),
      texts: all.map(({ message }) => message.text),
      kinds: all.map((event) => event.kind),
      files: all.map(({ message }) => message.attachments.map(({ id }) => id)),
      called: all.flatMap(({ message }) => message.attachments.map(({ name, contentType }) => [name, contentType])),
      alone: yield* aloneWith(at(MIRA.id)),
      known,
      kind,
    };
    expect(seen.link).toBe(`https://t.me/${USERNAME}?start=ABCD-2345`);
    expect(seen.texts).toEqual(["ABCD-2345", "Our boats"]);
    expect(seen.said[1]).toBe("Our boats");
    expect(seen.kinds).toEqual(["direct", "direct"]);
    expect(seen.files).toEqual([[], ["one", "two"]]);
    // Telegram says of a photo neither a name nor that it is one.
    expect(seen.called).toEqual([
      ["picture-3.jpg", "image/jpeg"],
      ["picture-4.jpg", "image/jpeg"],
    ]);
    expect(seen.alone).toBe(String(MIRA.id));
    expect(seen.known).toMatchObject({ service: "telegram", id: String(MIRA.id), handle: "mira", name: "Mira K" });
    expect(seen.kind).toBe("stranger");
  }),
);

it.effect("tells a bot from a person, and from a group in whose name several people write", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    const ci = { id: 503, is_bot: true, first_name: "Shop CI", username: "shop_ci_bot" };
    const inName = { id: 1_087_968_824, is_bot: true, first_name: "Group", username: "GroupAnonymousBot" };
    yield* telegram.happens(
      messageOf(1, "Staging is down", { from: ci }),
      messageOf(2, "Deploy it", { from: inName, sender_chat: FAMILY }),
      messageOf(3, "Yes"),
    );
    yield* server.heard(3);
    const [itself, shared, mira] = yield* Effect.forEach([ci, FAMILY, MIRA], ({ id }) => bot.who(String(id)));
    expect(itself).toMatchObject({ kind: "bot", known: { id: "503", isBot: true } });
    expect(itself?.known.isShared).toBeUndefined();
    expect(shared).toMatchObject({ kind: "stranger", known: { isShared: true } });
    expect(mira?.known).not.toHaveProperty("isBot");
    expect(mira?.known).not.toHaveProperty("isShared");
  }),
);

it.effect("says which file is spoken, and that a song is none, also of one that was forwarded", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    const forward_origin = { type: "hidden_user", sender_user_name: "Robin", date: 1_798_000_000 };
    yield* telegram.happens(
      messageOf(1, "", { voice: sound("said") }),
      messageOf(2, "", { audio: { ...sound("song"), file_name: "song.ogg" } }),
      messageOf(3, "", { voice: sound("passed"), forward_origin }),
      messageOf(4, "", { voice: { ...sound("made"), mime_type: "audio/mpeg" } }),
    );
    const all = (yield* server.heard(4)).map(({ message }) => message);
    expect(all.map((message) => bot.spokenIn?.(message))).toEqual([
      [{ fileId: "said", seconds: 3 }],
      [],
      [{ fileId: "passed", seconds: 3 }],
      [{ fileId: "made", seconds: 3 }],
    ]);
    expect(all.flatMap(({ attachments }) => attachments.map(({ id, name }) => [id, name]))).toEqual([
      ["said", "voice-1.ogg"],
      ["song", "song.ogg"],
      ["passed", "voice-3.ogg"],
      ["made", "voice-4.mp3"],
    ]);
  }),
);

it.effect(
  "waits for the other parts of an album, which come one by one, and hears nothing of what it says itself",
  () =>
    Effect.gen(function* () {
      const { server, telegram } = yield* desk;
      const isHeld = (wanted: boolean) =>
        telegram.isHeld.pipe(waitUntil(`somebody to wait: ${wanted}`, (is) => is === wanted));
      yield* isHeld(true);
      yield* telegram.happens(messageOf(3, "", photo("one")));
      yield* isHeld(false);
      yield* telegram.happens(messageOf(4, "", photo("two")));
      const [album] = yield* server.heard(1);
      const self = { id: Number(ACCOUNT), is_bot: true, first_name: "Quay" };
      yield* telegram.happens(messageOf(5, "Mine", { from: self }), messageOf(6, "Yours"));
      const all = yield* server.heard(2);
      expect(album?.message.attachments.map(({ id }) => id)).toEqual(["one", "two"]);
      expect(all.map(({ message }) => message.text)).toEqual(["", "Yours"]);
    }),
);

/** The person answers a message of the bot in their chat with it. */
const answers = (id: number, text: string, target: string) =>
  messageOf(id, text, {
    reply_to_message: {
      message_id: Number(target),
      date: 1,
      chat: { id: MIRA.id, type: "private" },
      from: { id: Number(ACCOUNT), is_bot: true, first_name: "Quay" },
    },
  });

it.effect(
  "has answers to what an agent wrote first be a thread of their own with one person, and nothing else there",
  () =>
    Effect.gen(function* () {
      const { bot, server, telegram } = yield* desk;
      const direct = at(MIRA.id);
      const usual = yield* bot.adapter.post(direct, { markdown: "Good evening" });
      const morning = yield* bot.adapter.post(direct, { markdown: "A quiet night" });
      const chain = yield* bot.adapter.startThread(direct, morning.id);
      yield* telegram.happens(
        answers(101, "Was the crane at rest?", morning.id),
        answers(102, "And to you", usual.id),
        messageOf(103, "What else is new?"),
      );
      const heard = yield* server.heard(3);
      const more = yield* bot.adapter.post(chain, { markdown: "All night" });
      yield* telegram.happens(answers(9900, "Thanks", more.id));
      const last = (yield* server.heard(4))[3];
      const before = yield* Stream.runCollect(bot.adapter.history(chain, { direction: "backward", from: "9900" }));
      expect(chain.id).toBe(`${MIRA.id}/r${morning.id}`);
      expect(heard.map(({ kind, thread }) => [kind, thread.id])).toEqual([
        ["thread", chain.id],
        ["direct", direct.id],
        ["direct", direct.id],
      ]);
      expect(last?.thread.id).toBe(chain.id);
      expect(before.map(({ text }) => text).toSorted()).toEqual([
        "A quiet night",
        "All night",
        "Was the crane at rest?",
      ]);
      expect(yield* bot.aloneWith(chain)).toBe(String(MIRA.id));
    }),
);

it.effect("goes on below a message of the person's own, once Loft has begun a thread there", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    const direct = at(MIRA.id);
    yield* telegram.happens(messageOf(103, "Make it 120"));
    yield* server.heard(1);
    const chain = yield* bot.adapter.startThread(direct, "103");
    const { id } = yield* bot.adapter.post(chain, { markdown: "It is 120 now" });
    yield* telegram.happens(answers(9900, "And the date?", id), messageOf(9901, "What else is new?"));
    const heard = yield* server.heard(3);
    expect(heard.map(({ thread }) => thread.id)).toEqual([direct.id, `${MIRA.id}/r103`, direct.id]);
    expect(telegram.askedFor("sendMessage").at(-1)?.["reply_parameters"]).toMatchObject({ message_id: 103 });
    expect((yield* bot.adapter.fetchMessage(direct, "103")).text).toBe("Make it 120");
  }),
);

it.effect("hears the new words of a message that it knows, where that was, and nothing of any other", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, telegram } = yield* desk;
    yield* allowed(bot, FAMILY);
    yield* telegram.happens(
      inGroup(11, "When is high tide?", { from: ANNA }),
      inGroup(13, `@${USERNAME} do you know?`, answering(11)),
      messageOf(14, "At sicks"),
    );
    yield* server.heard(3);
    yield* telegram.happens(
      edited(inGroup(13, `@${USERNAME} do you know it?`, answering(11))),
      edited(messageOf(99, "Never heard")),
      edited(messageOf(14, "At six")),
    );
    const { changed } = server.chats;
    yield* Effect.sync(() => changed.length).pipe(waitUntil("both", (count) => count >= 2));
    const kept = yield* Stream.runCollect(bot.adapter.history(at(MIRA.id), { direction: "backward" }));
    expect(
      changed.map(({ event: { kind, message }, at: when }) => [message.text, message.thread.id, kind, when]),
    ).toEqual([
      [`@${USERNAME} do you know it?`, `${FAMILY.id}/r11`, "thread", "77"],
      ["At six", String(MIRA.id), "direct", "77"],
    ]);
    expect(kept.map(({ text }) => text)).toEqual(["At six"]);
  }),
);

it.effect("hears what is put on messages, and puts one there itself, which Telegram may not have", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    yield* telegram.happens(
      {
        message_reaction: {
          chat: FAMILY,
          message_id: 9001,
          user: ANNA,
          date: 1,
          old_reaction: put("👍", "🔥"),
          new_reaction: [...put("🔥", "🎉"), { type: "custom_emoji", custom_emoji_id: "1" }],
        },
      },
      messageOf(1, "ahoy"),
    );
    yield* server.heard(1);
    const reacting = yield* Effect.fromNullishOr(yield* bot.reacting ?? Effect.undefined);
    const chain = at(`${FAMILY.id}/r11`);
    yield* reacting.set(chain, "13", { emoji: "❤\uFE0F", isBack: false });
    yield* reacting.set(chain, "13", { emoji: "❤", isBack: true });
    const refused = yield* Effect.flip(reacting.set(chain, "13", { emoji: "🧭", isBack: false }));
    expect(server.chats.heard.slice(0, 2)).toMatchObject([
      { _tag: "ReactionAdded", emoji: "🎉", messageId: "9001", userId: String(ANNA.id) },
      { _tag: "ReactionRemoved", emoji: "👍", messageId: "9001" },
    ]);
    expect(telegram.askedFor("setMessageReaction").slice(0, 2)).toEqual([
      { chat_id: String(FAMILY.id), message_id: 13, reaction: [{ type: "emoji", emoji: "❤" }] },
      { chat_id: String(FAMILY.id), message_id: 13, reaction: [] },
    ]);
    expect(reacting.kinds).toContain("❤");
    expect(refused.retry).toBe("denied");
  }),
);

it.effect("has a chain of replies in a group be a thread, once it is for the bot", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, telegram } = yield* desk;
    yield* allowed(bot, FAMILY);
    yield* telegram.happens(
      inGroup(11, "When is high tide?", { from: ANNA }),
      inGroup(12, "No idea", answering(11)),
      inGroup(13, `@${USERNAME} do you know?`, answering(11)),
    );
    const [first, second, third] = yield* server.heard(3);
    const chain = at(`${FAMILY.id}/r11`);
    const { id } = yield* bot.adapter.post(chain, { markdown: "At **six**." });
    yield* telegram.happens(
      inGroup(9900, "Thanks", answering(Number(id), { id: Number(ACCOUNT), is_bot: true, first_name: "Quay" })),
    );
    const fourth = (yield* server.heard(4))[3];
    const before = yield* Stream.runCollect(
      bot.adapter.history(chain, { direction: "backward", from: fourth?.message.id ?? "" }),
    );
    const begun = yield* bot.adapter.startThread(at(FAMILY.id), "12");
    const seen = {
      places: [first, second, third, fourth].map((event) => [event?.kind, event?.thread.id]),
      parent: (yield* bot.adapter.getThread(chain)).parent?.id,
      before: before.map(({ text }) => text),
      sent: telegram.askedFor("sendMessage").map((params) => [params["chat_id"], params["reply_parameters"]]),
      begun: begun.id,
      links: [bot.linkTo(chain), bot.linkTo(at(FAMILY.id), "12"), bot.linkTo(at(MIRA.id), "1")],
    };
    const group = String(FAMILY.id);
    expect(seen.places).toEqual([
      ["channel", group],
      ["channel", group],
      ["thread", `${group}/r11`],
      ["thread", `${group}/r11`],
    ]);
    expect(seen.parent).toBe(group);
    expect(seen.before).toEqual(["At **six**.", `@${USERNAME} do you know?`, "When is high tide?"]);
    // It answers whoever wrote there last.
    expect(seen.sent).toEqual([[FAMILY.id, { message_id: 13, allow_sending_without_reply: false }]]);
    expect(seen.begun).toBe(`${group}/r12`);
    expect(seen.links).toEqual(["https://t.me/c/1234/11", "https://t.me/c/1234/12", null]);
  }),
);

it.effect("knows what a message answers that it was never told of itself", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, tables, telegram } = yield* desk;
    const target = { reply_to_message: inGroup(11, "Book a table for six", { from: ANNA }).message, from: ANNA };
    yield* telegram.happens(joinedOf(FAMILY), inGroup(12, `@${USERNAME}`, target));
    yield* server.heard(1);
    const early = tables.messages.size;
    yield* allowed(bot, FAMILY);
    yield* telegram.happens(inGroup(13, `@${USERNAME}`, target));
    const event = (yield* server.heard(2))[1];
    const chain = at(`${FAMILY.id}/r11`);
    const { author, text } = yield* bot.adapter.fetchMessage(chain, "11");
    const before = yield* Stream.runCollect(bot.adapter.history(chain, { direction: "backward", from: "13" }));
    expect(early).toBe(0);
    expect(event?.thread.id).toBe(chain.id);
    expect([author.id, text]).toEqual([String(ANNA.id), "Book a table for six"]);
    expect(before.map(({ id }) => id)).toEqual(["11"]);
  }),
);

it.effect("shows an agent at work as a draft in a chat with one person, and hears its button to stop", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    let now: AtWork = { step: undefined, answer: undefined };
    const sign = bot.atWork?.(at(MIRA.id));
    const showing = yield* Effect.forkChild(
      sign?.show(
        Effect.sync(() => now),
        { canStop: true },
      ) ?? Effect.never,
    );
    const drafts = Effect.sync(() => telegram.askedFor("sendMessageDraft"));
    const drafted = (what: string) =>
      drafts.pipe(
        passing("100 millis"),
        waitUntil(`a draft with ${what}`, (all) => JSON.stringify(all.at(-1) ?? null).includes(what)),
      );
    yield* drafted("draft_id");
    now = { step: "running a command", answer: undefined };
    yield* drafted("Running a command…");
    // What Telegram would take for more than text is as harmless in a draft as in the message.
    const text = "High <b>tide</b> at ![six](https://tides.example/six.png)";
    now = { step: undefined, answer: text };
    yield* drafted("tide");
    telegram.now.isFlooded = true;
    now = { step: undefined, answer: `${text}, and low at noon` };
    yield* drafted("low at noon");
    telegram.now.isFlooded = false;
    now = { step: undefined, answer: `${text}, and low at noon. So wait.` };
    yield* drafted("So wait.");
    yield* Fiber.interrupt(showing);
    const all = yield* drafts;
    yield* bot.adapter.post(at(MIRA.id), { markdown: text });
    yield* telegram.happens(stopOf(ALONE));
    const [stop] = yield* Effect.sync(() => server.chats.heard.slice()).pipe(
      waitUntil("the button", (events) => events.length > 0),
    );
    const [sent] = telegram.askedFor("sendMessage");
    const seen = {
      hasAnswer: sign?.hasAnswer,
      numbers: new Set(all.map((one) => one["draft_id"])).size,
      first: all[0],
      isAsSent: all.some((one) => Equal.equals([one["text"], one["entities"]], [sent?.["text"], sent?.["entities"]])),
      after: (yield* drafts).length - all.length,
      stop,
    };
    expect(seen).toMatchObject({ hasAnswer: true, numbers: 1, isAsSent: true, after: 0 });
    // Telegram takes none with zero.
    expect(seen.first?.["draft_id"]).toBeGreaterThan(0);
    expect(seen.first).toMatchObject({
      chat_id: MIRA.id,
      can_stop: true,
      // Telegram says itself that the bot is thinking.
      text: "",
    });
    expect(seen.stop).toMatchObject({ _tag: "StopRequested", userId: String(MIRA.id), thread: at(MIRA.id) });
  }),
);

it.effect("writes as people do, and with a layout only what has one, also where that comes later", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const TABLE = "| Day | Tide |\n| --- | --- |\n| Monday | 2 |";
    const LONG = "ahoy ".repeat(900);
    const direct = at(MIRA.id);
    const post = (markdown: string) => bot.adapter.post(direct, { markdown });
    const { id } = yield* post("**Six** at the [pier](https://tides.example/pier), says @anna:\n\n- `low` *tide*");
    yield* Effect.forEach([TABLE, "# Tides\n\nAt six.", LONG], post);
    yield* Effect.forEach(["At ~~six~~ seven", TABLE, "At eight"], (markdown) =>
      bot.adapter.edit(direct, id, { markdown }),
    );
    // A name in the text calls nobody, so there is a sign in it that nobody sees.
    const text = "Six at the pier, says @\u2060anna:\n\n• low tide";
    const of = (part: string) => ({ offset: text.indexOf(part), length: part.length });
    expect(telegram.askedFor("sendMessage")).toEqual([
      {
        chat_id: MIRA.id,
        text,
        entities: [
          { type: "bold", ...of("Six") },
          { type: "text_link", ...of("pier"), url: "https://tides.example/pier" },
          { type: "code", ...of("low") },
          { type: "italic", ...of("tide") },
        ],
        link_preview_options: { is_disabled: true },
      },
    ]);
    expect(telegram.askedFor("sendRichMessage")).toHaveLength(3);
    expect(telegram.askedFor("editMessageText").map((one) => one["text"] ?? "a layout")).toEqual([
      "At six seven",
      "a layout",
      "At eight",
    ]);
  }),
);

const ADDRESSES = [
  ["with a query", "https://a.example/setup?username=bob"],
  ["with all that the library escapes", "https://a.example/a_b_c?x=$1&y=~z~|w#h=1"],
  ["at the end of a sentence", "See https://a.example/setup?username=bob."],
  ["in brackets, with some of its own", "One (https://a.example/tide_(sea)?at=6) of $5 = 5"],
  ["in another alphabet", "https://порт.example/шлях?назва=так&рік=1"],
  ["without a scheme", "www.a.example/setup?username=bob"],
  ["one below the other", "https://a.example/?a=b\nhttps://a.example/?c=d|e"],
  ["in angle brackets", "<https://a.example/setup?username=bob>", "https://a.example/setup?username=bob"],
  ["with a backslash of its own", String.raw`https://a.example/?a=b\=c`, "https://a.example/?a=b%5C=c"],
  ["with a tag right behind it", "https://a.example/?a=b<br>c = d", "https://a.example/?a=b<br>c = d"],
  ["behind a letter and signs", "At**https://a.example/?a=b**", "Athttps://a.example/?a=b"],
  ["in code", "`https://a.example/?a\\=b|c`", String.raw`https://a.example/?a\=b|c`],
] as const;
it.effect.each(ADDRESSES)("sends an address as it was written, %s", ([, written, shown = written]) =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const { id } = yield* bot.adapter.post(at(MIRA.id), { markdown: written });
    yield* bot.adapter.edit(at(MIRA.id), id, { markdown: `So: ${written}` });
    expect(telegram.askedFor("sendMessage").map((one) => one["text"])).toEqual([shown]);
    expect(telegram.askedFor("editMessageText").map((one) => one["text"])).toEqual([`So: ${shown}`]);
  }),
);

it.effect.each([
  ["on a line of its own", "https://a.example/@bob"],
  ["in a sentence", "Ask @\u2060anna, see https://a.example/x?by=@bob. And @\u2060bob"],
  ["behind a bracket", "[see https://a.example/@bob]"],
  ["behind the same in code", "`https://a.example/@bob`: https://a.example/@bob"],
  ["without a scheme", "www.a.example/@bob?a=b"],
  ["in another alphabet", "https://порт.example/@bob"],
] as const)("sends a name in an address as it was written, as a part of a link that calls nobody: %s", ([, shown]) =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    yield* bot.adapter.post(at(MIRA.id), { markdown: shown.replaceAll("\u2060", "") });
    const [sent] = telegram.askedFor("sendMessage");
    const text = shown.replaceAll("`", "");
    const [address = ""] = /(?:https:|www)[^\s\]]*@bob(?:\?a=b)?(?!`)/.exec(shown) ?? [];
    expect(sent).toMatchObject({ text });
    expect([sent?.["entities"]].flat()).toContainEqual({
      type: "text_link",
      offset: text.lastIndexOf(address),
      length: address.length,
      url: address.replace(/^www/, "http://www"),
    });
  }),
);

it.effect("sends no link that Telegram would refuse the message for, and calls nobody by a name in it", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    yield* bot.adapter.post(at(MIRA.id), { markdown: "http://localhost:4400/@bob" });
    expect(telegram.askedFor("sendMessage")).toMatchObject([
      { text: "http://localhost:4400/@\u2060bob", entities: [] },
    ]);
  }),
);

const LAID_OUT = [
  ["with a query", "https://a.example/setup?username=bob", "<https://a.example/setup?username=bob>"],
  [
    "with all that the library escapes",
    "https://a.example/a_b_c?x=$1&y=~z~|w#h=1",
    "<https://a.example/a_b_c?x=$1&y=~z~|w#h=1>",
  ],
  ["with a name", "https://a.example/@bob.", "<https://a.example/@bob>."],
  ["with a tag right behind it", "https://a.example/?a=b<br>", "<https://a.example/?a=b>&lt;br>"],
  [
    "that angle brackets cannot hold",
    "https://a.example/(x)?a>b",
    "[https&#58;&#47;&#47;a&#46;example&#47;&#40;x&#41;&#63;a&#62;b](https://a.example/%28x%29?a%3Eb)",
  ],
  ["without a scheme", "www.a.example?a=b", "[www&#46;a&#46;example&#63;a&#61;b](http://www.a.example?a=b)"],
  ["in code", "`https://a.example/?a=b`", "`https://a.example/?a=b`"],
  ["of a link", "[Set up](https://a.example/?a=b)", "[Set up](https://a.example/?a=b)"],
] as const;
it.effect.each(LAID_OUT)(
  "sends an address in a message with a layout as a link in which nothing is escaped: %s",
  (one) =>
    Effect.gen(function* () {
      const { bot, telegram } = yield* desk;
      const [, written, link] = one;
      const { id } = yield* bot.adapter.post(at(MIRA.id), { markdown: `# Tides = 2\n\nSee ${written}` });
      yield* bot.adapter.edit(at(MIRA.id), id, { markdown: `# Tides = 3\n\nSee ${written}` });
      const markdown = (tides: number) => ({ rich_message: { markdown: `# Tides \\= ${tides}\n\nSee ${link}` } });
      expect(telegram.askedFor("sendRichMessage")).toMatchObject([markdown(2)]);
      expect(telegram.askedFor("editMessageText")).toMatchObject([markdown(3)]);
    }),
);

it.effect("does so in a table, and in a text that is too long for an ordinary message", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const url = "https://a.example/?a=b";
    const long = "ahoy ".repeat(900);
    yield* bot.adapter.post(at(MIRA.id), { markdown: `| At |\n| --- |\n| ${url} |` });
    yield* bot.adapter.post(at(MIRA.id), { markdown: `${long}${url}` });
    expect(telegram.askedFor("sendRichMessage")).toMatchObject([
      { rich_message: { markdown: `| At |\n| --- |\n| <${url}> |` } },
      { rich_message: { markdown: `${long}<${url}>` } },
    ]);
  }),
);

it.effect("sends the address of a link as it was written, and has one that is still being written only grow", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const url = "https://a.example/setup?username=bob";
    yield* bot.adapter.post(at(MIRA.id), { markdown: `[Set up](${url})` });
    const [sent] = telegram.askedFor("sendMessage");
    const whole = "At https://a.example/?a=$b|c=d now";
    let answer = "At";
    const showing = yield* Effect.forkChild(
      bot.atWork?.(at(MIRA.id))?.show(
        Effect.sync(() => ({ step: undefined, answer })),
        { canStop: false },
      ) ?? Effect.void,
      { startImmediately: true },
    );
    const drafts = Effect.sync(() => telegram.askedFor("sendMessageDraft").map((one) => String(one["text"])));
    for (let end = 4; end <= whole.length; end += 1) {
      answer = whole.slice(0, end);
      yield* drafts.pipe(
        passing("100 millis"),
        waitUntil(`a draft of ${answer}`, (all) => all.at(-1) === answer.trim()),
      );
    }
    yield* Fiber.interrupt(showing);
    expect(sent).toMatchObject({ text: "Set up", entities: [{ type: "text_link", url }] });
    expect((yield* drafts).every((one) => whole.startsWith(one))).toBe(true);
  }),
);

it.effect("mentions somebody by their handle, or by their ID where they have none, and nobody else", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, telegram } = yield* desk;
    yield* allowed(bot, FAMILY);
    yield* telegram.happens(inGroup(11, "Six?", { from: ANNA }), inGroup(12, "Seven", { from: MIRA }));
    yield* server.heard(2);
    const [mira, anna] = yield* Effect.forEach([MIRA, ANNA], ({ id }) =>
      Effect.map(bot.who(String(id)), ({ known }) => bot.mention(known)),
    );
    const { known: named } = yield* bot.who(String(ANNA.id));
    const post = (markdown: string) =>
      bot.notifying([String(MIRA.id), String(ANNA.id)])(bot.adapter.post(at(FAMILY.id), { markdown }));
    yield* post(`${mira}, ask **${anna}**, not @bo or [him](tg://user?id=7)`);
    // What somebody calls themselves is no handle of another one.
    yield* post(`Ask ${bot.mention({ ...named, name: "@bo [x]" })}`);
    yield* post(`# Tides\n\n${mira}`);
    yield* bot.adapter.post(at(FAMILY.id), { markdown: `Ask ${anna}` });

    const sent = telegram.askedFor("sendMessage");
    const text = "@mira, ask Anna, not @\u2060bo or";
    expect(sent[0]?.["text"]).toContain(text);
    const mentionsOf = (index: number) =>
      [sent[index]?.["entities"]].flat().filter((one) => JSON.stringify(one ?? {}).includes("user"));
    expect(mentionsOf(0)).toEqual([
      {
        type: "text_mention",
        offset: text.indexOf("Anna"),
        length: 4,
        user: { id: ANNA.id, is_bot: false, first_name: "Anna" },
      },
    ]);
    expect(sent[1]?.["text"]).toBe("Ask bo x");
    expect(mentionsOf(1)).toMatchObject([{ type: "text_mention", user: { id: ANNA.id } }]);
    expect(JSON.stringify(telegram.askedFor("sendRichMessage")[0])).toContain(`[@mira](tg://user?id=${MIRA.id})`);
    expect(mentionsOf(2)).toEqual([]);
    expect(bot.mention({ ...named, id: String(FAMILY.id) })).toBeUndefined();
  }),
);

it.effect("says in a group that it is typing, in the right topic", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const signs = [`${FORUM.id}/45`, `${FAMILY.id}/r30`].map((place) => bot.atWork?.(at(place)));
    const now = Effect.succeed({ step: undefined, answer: undefined });
    yield* Effect.forEach(signs, (sign) => Effect.forkChild(sign?.show(now, { canStop: false }) ?? Effect.never));
    const actions = yield* Effect.sync(() => telegram.askedFor("sendChatAction")).pipe(
      waitUntil("both to be told", (all) => all.length >= 2),
    );
    expect(signs.map((sign) => sign?.hasAnswer)).toEqual([false, false]);
    expect(actions).toEqual(
      expect.arrayContaining([
        { chat_id: FORUM.id, message_thread_id: 45, action: "typing" },
        { chat_id: FAMILY.id, action: "typing" },
      ]),
    );
    expect(telegram.askedFor("sendMessageDraft")).toEqual([]);
  }),
);

it.effect("has a topic of a forum be a thread, and says of a press in which place it was", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, telegram } = yield* desk;
    yield* allowed(bot, FORUM);
    yield* allowed(bot, FAMILY);
    const inTopic = { chat: FORUM, is_topic_message: true, message_thread_id: 45 };
    yield* telegram.happens(messageOf(21, "Boats", inTopic));
    const [event] = yield* server.heard(1);
    const topic = at(`${FORUM.id}/45`);
    const chain = at(`${FAMILY.id}/r30`);
    const actions = [
      Button.make({ id: "allow", label: "Allow", value: "once" }),
      // Telegram refuses a message with such a link.
      linkButton({ label: "Open in Loft", url: "http://localhost:4400/threads/1" }),
    ];
    yield* bot.adapter.post(topic, { markdown: "Here" });
    const { id } = yield* bot.adapter.post(chain, { markdown: "May I?", actions });
    const keyboard = { inline_keyboard: [[{ text: "Allow", callback_data: "allow\u001fonce" }]] };
    yield* telegram.happens({
      callback_query: {
        id: "press",
        from: MIRA,
        data: "allow\u001fonce",
        message: { message_id: Number(id), date: 5, chat: FAMILY, reply_markup: keyboard },
      },
    });
    const [press] = yield* Effect.sync(() => server.chats.pressed.slice()).pipe(
      waitUntil("a press", (all) => all.length > 0),
    );
    const [inForum, asking] = telegram.askedFor("sendMessage");
    const seen = { kind: event?.kind, place: event?.thread.id, inForum, asking, press };
    expect([seen.kind, seen.place]).toEqual(["thread", topic.id]);
    expect(seen.inForum).toMatchObject({ chat_id: FORUM.id, message_thread_id: 45 });
    expect(seen.asking?.["reply_markup"]).toEqual(keyboard);
    expect(seen.press).toMatchObject({ id: "allow", value: "once", userId: String(MIRA.id), thread: chain });
  }),
);

it.effect("keeps nothing of what is said in a group before the person has allowed it, nor after it has left", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, tables, telegram } = yield* desk;
    const kept = Effect.sync(() => [...tables.messages.values()].map(({ content }) => content.text));
    yield* telegram.happens(joinedOf(FAMILY), inGroup(31, "Between us"));
    yield* server.heard(1);
    const early = yield* kept;
    yield* allowed(bot, FAMILY);
    yield* telegram.happens(inGroup(32, "For all"));
    yield* server.heard(2);
    const later = yield* kept;
    yield* telegram.happens(joinedOf(FAMILY, "kicked"), joinedOf(FAMILY));
    yield* telegram.waiting.pipe(waitUntil("all to be taken", (count) => count === 0));
    yield* telegram.happens(inGroup(33, "Between us again"));
    yield* server.heard(3);
    const seen = { early, later, again: yield* kept };
    expect(seen.early).toEqual([]);
    expect(seen.later).toEqual(["For all"]);
    expect(seen.again).toEqual(["For all"]);
  }),
);

it.effect("has Telegram keep what was not taken, and says it again until it is", () =>
  Effect.gen(function* () {
    const { server, telegram } = yield* desk;
    server.chats.now.accepts = false;
    yield* telegram.happens(messageOf(41, "one"), messageOf(42, "two"));
    yield* Effect.sync(() => server.chats.now.refused).pipe(
      passing("500 millis"),
      waitUntil("it to be refused twice", (count) => count > 1),
    );
    const before = yield* telegram.waiting;
    server.chats.now.accepts = true;
    const all = yield* server.heard(2);
    yield* telegram.waiting.pipe(waitUntil("Telegram to forget them", (count) => count === 0));
    expect(before).toBe(2);
    expect(all.map(({ message }) => message.text)).toEqual(["one", "two"]);
  }),
);

it.effect("answers without a reply where the message is gone, and says why it is not heard", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const state = yield* bot.status.pipe(
      Stream.map((status) => status.state),
      Stream.takeUntil(({ _tag }) => _tag === "Well"),
      Stream.runLast,
    );
    telegram.now.deleted = new Set([50]);
    yield* bot.adapter.post(at(`${FAMILY.id}/r50`), { markdown: "Late" });
    telegram.now.token = "7001:another";
    yield* telegram.happens(messageOf(51, "Hello?"));
    const broken = yield* bot.status.pipe(
      Stream.map((status) => status.state),
      Stream.filter(({ _tag }) => _tag === "Broken"),
      Stream.runHead,
    );
    const seen = {
      state,
      broken,
      targets: telegram.askedFor("sendMessage").map((params) => params["reply_parameters"] !== undefined),
    };
    expect(seen.state).toMatchObject({ value: { _tag: "Well" } });
    expect(seen.broken).toMatchObject({
      value: { needsPerson: true, why: expect.stringContaining("does not know this token") },
    });
    expect(seen.targets).toEqual([true, false]);
  }),
);

it.effect("shows words of the message that it answers, or goes without if these are not in it", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    telegram.now.quotable = "When is high tide?";
    const answer = (words: string) =>
      (bot.quoting?.(words) ?? identity)(
        bot.adapter.post(at(MIRA.id), { markdown: "At six.", replyTo: { messageId: "11" } }),
      );
    yield* answer("high tide");
    yield* answer("low tide");
    const seen = telegram.askedFor("sendMessage").map((params) => params["reply_parameters"]);
    const plain = { message_id: 11, allow_sending_without_reply: false };
    expect(seen).toEqual([{ ...plain, quote: "high tide" }, { ...plain, quote: "low tide" }, plain]);
  }),
);

it.effect("forwards a message as Telegram does, an album as one, and says so where one may not be forwarded", () =>
  Effect.gen(function* () {
    const { bot, server, telegram } = yield* desk;
    const { message: words } = messageOf(4, "", { ...photo("two"), caption: "Our boats" });
    yield* telegram.happens(
      messageOf(3, "", photo("one")),
      { message: { ...words, text: undefined } },
      messageOf(5, "Not for others"),
    );
    const [album, guarded] = yield* server.heard(2);
    telegram.now.guarded = new Set([5]);
    const pass = (event: typeof album, to: string) =>
      event === undefined ? Effect.succeed([]) : (bot.forward?.(event.message, at(to)) ?? Effect.succeed([]));
    const there = yield* pass(album, `${FORUM.id}/45`);
    const none = yield* pass(guarded, `${FORUM.id}/45`);
    const known = yield* bot.adapter.fetchMessage(at(`${FORUM.id}/45`), there[0] ?? "");
    expect(there).toHaveLength(2);
    expect(none).toEqual([]);
    expect(known.author.isSelf).toBe(true);
    expect(telegram.askedFor("forwardMessages")[0]).toEqual({
      chat_id: FORUM.id,
      message_thread_id: 45,
      from_chat_id: MIRA.id,
      message_ids: [3, 4],
    });
  }),
);

it.effect("has one server ask Telegram at a time, and another one go on where that has stopped", () =>
  Effect.gen(function* () {
    const { server, start, telegram } = yield* desk;
    const asked = () => telegram.askedFor("getUpdates").length;
    yield* Effect.sync(asked).pipe(waitUntil("it to ask", (count) => count > 1));
    const second = yield* start;
    yield* telegram.happens(messageOf(61, "Once"));
    yield* server.heard(1);
    yield* telegram.waiting.pipe(waitUntil("it to be taken", (count) => count === 0));
    yield* server.stop;
    yield* telegram.happens(messageOf(62, "Twice"));
    const after = yield* second.heard(1);
    expect(server.chats.heard).toHaveLength(1);
    expect(after.map(({ message }) => message.text)).toEqual(["Twice"]);
  }),
);

it.effect("is gone once it is removed, and not off from the start where a person had turned it off", () =>
  Effect.gen(function* () {
    const { bot, off, server } = yield* desk;
    off.add(bot.id).add("telegram:another");
    const [stored] = yield* server.list;
    yield* server.remove((yield* Effect.fromNullishOr(stored)).id);
    yield* Effect.sync(() => server.chats.now.connections.length).pipe(
      waitUntil("it to be gone", (count) => count === 0),
    );
    expect(bot.id).toBe(`telegram:${ACCOUNT}`);
    expect([...off]).toEqual(["telegram:another"]);
  }),
);

const inCrew = (id: number, text: string, chat: object = CREW, more: object = {}) =>
  messageOf(id, text, { chat, from: ANNA, ...mentionIn(text), ...more });

it.effect("goes on with a group that Telegram gives another ID, and takes no message from before for a new one", () =>
  Effect.gen(function* () {
    const { allowed, bot, server, telegram } = yield* desk;
    yield* allowed(bot, CREW);
    yield* telegram.happens(inCrew(11, `@${USERNAME} remember the milk`));
    yield* server.heard(1);
    server.chats.now.channels = [at(CREW.id), at(FAMILY.id)];
    telegram.now.moved.set(CREW.id, CREW_NOW.id);
    yield* telegram.happens(...becomingSupergroup(12), inCrew(11, `@${USERNAME} what was it?`, CREW_NOW));
    const [, last] = yield* server.heard(2);
    const now = at(CREW_NOW.id);
    const all = yield* Stream.runCollect(bot.adapter.history(now, { direction: "backward" }));
    const [first] = server.chats.moved;
    const old = yield* bot.adapter.fetchMessage(now, beforeId("11"));
    yield* bot.adapter.post(now, { markdown: "The milk", replyTo: { messageId: old.id } });
    yield* bot.adapter.post(at(`${CREW_NOW.id}/r${old.id}`), { markdown: "And bread" });
    const groups = yield* bot.groups?.joined.pipe(Stream.take(1), Stream.runCollect) ?? Effect.succeed([]);
    expect([first?.from, first?.to]).toEqual([at(CREW.id), now]);
    expect(first?.placeNow(at(`${CREW.id}/r11`))).toEqual(at(`${CREW_NOW.id}/r${beforeId("11")}`));
    expect(first?.placeNow(at(`${FAMILY.id}/r11`))).toEqual(at(`${FAMILY.id}/r11`));
    expect(last?.message.thread).toEqual(now);
    expect(all.map(({ text }) => text)).toEqual([`@${USERNAME} what was it?`, `@${USERNAME} remember the milk`]);
    expect(groups).toEqual([[{ thread: now, name: "Crew" }]]);
    // Telegram has nothing any more that these could answer, forward or open.
    expect(telegram.askedFor("sendMessage").map((one) => [String(one["chat_id"]), one["reply_parameters"]])).toEqual([
      [String(CREW_NOW.id), undefined],
      [String(CREW_NOW.id), undefined],
    ]);
    expect(yield* bot.forward?.(old, at(MIRA.id)) ?? Effect.succeed(["none"])).toEqual([]);
    expect([bot.linkTo(now, old.id), bot.linkTo(now, "11")]).toEqual([null, "https://t.me/c/3000004321/11"]);
  }),
);

it.effect("finds out by itself which groups had got another ID before, and writes nothing there for that", () =>
  Effect.gen(function* () {
    const here = yield* makeTelegramHere;
    const { telegram } = here;
    const first = yield* here.start;
    yield* first.save(yield* here.wanted());
    const bot = yield* first.connection;
    yield* here.allowed(bot, CREW);
    yield* telegram.happens(inCrew(11, `@${USERNAME} remember the milk`));
    yield* first.heard(1);
    yield* first.stop;
    const gone = { id: -77, type: "group", title: "Gone" };
    telegram.now.moved.set(CREW.id, CREW_NOW.id);
    const asked = telegram.asked.length;
    const second = yield* here.start;
    second.chats.now.channels = [CREW.id, FAMILY.id, gone.id, MIRA.id].map(at);
    yield* telegram.happens(inCrew(1, `@${USERNAME} what was it?`, CREW_NOW));
    yield* second.heard(1);
    const kept = yield* Stream.runCollect(
      (yield* second.connection).adapter.history(at(CREW_NOW.id), { direction: "backward" }),
    );
    const others = telegram.asked.slice(asked).filter(({ method }) => !["getMe", "getUpdates"].includes(method));
    expect(second.chats.moved.map(({ from, to }) => [from, to])).toEqual([[at(CREW.id), at(CREW_NOW.id)]]);
    expect(kept.map(({ text }) => text)).toEqual([`@${USERNAME} what was it?`, `@${USERNAME} remember the milk`]);
    expect(new Set(others.map(({ method }) => method))).toEqual(new Set(["getChatMemberCount"]));
  }),
);

const file = (name: string, contentType: string) => ({ name, contentType, content: new TextEncoder().encode(name) });
const PICTURES = [file("dawn.png", "image/png"), file("dusk.jpg", "image/jpeg")];
const TABLE = file("tides.csv", "text/csv");

it.effect("sends a picture as one, all else as a document, and several as albums of one kind", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    const post = (files: ReadonlyArray<typeof TABLE>, markdown = "") =>
      bot.adapter.post(at(MIRA.id), { markdown, files });
    const albums = bot.together?.([TABLE, ...PICTURES]) ?? [];
    expect(albums.map((some) => some.map(({ name }) => name))).toEqual([["tides.csv"], ["dawn.png", "dusk.jpg"]]);

    yield* post([TABLE], "For **today**");
    expect(telegram.askedFor("sendDocument")).toMatchObject([
      { chat_id: String(MIRA.id), caption: "For today", document: "attach://f1", f1: "tides.csv" },
    ]);
    expect(telegram.askedFor("sendDocument")[0]?.["caption_entities"]).toEqual([
      { type: "bold", offset: 4, length: 5 },
    ]);
    yield* post(PICTURES.slice(0, 1));
    expect(telegram.askedFor("sendPhoto")).toMatchObject([{ photo: "attach://f1", f1: "dawn.png" }]);
    const album = yield* post(PICTURES, "Both");
    expect(telegram.askedFor("sendMediaGroup")).toMatchObject([
      {
        media: [
          { type: "photo", media: "attach://f1", caption: "Both" },
          { type: "photo", media: "attach://f2" },
        ],
        f1: "dawn.png",
        f2: "dusk.jpg",
      },
    ]);
    // It is known by its first message, for an answer to it.
    expect(yield* bot.adapter.fetchMessage(at(MIRA.id), album.id)).toMatchObject({ text: "Both" });
  }),
);

it.effect("sends a picture that Telegram does not take as one as a document, and nothing twice", () =>
  Effect.gen(function* () {
    const { bot, telegram } = yield* desk;
    telegram.now.takesPhotos = false;
    yield* bot.adapter.post(at(MIRA.id), { markdown: "", files: PICTURES.slice(0, 1) });
    expect([telegram.askedFor("sendPhoto").length, telegram.askedFor("sendDocument").length]).toEqual([1, 1]);
    // Nobody knows whether it got there, so it is not tried again.
    telegram.now.takesFiles = false;
    const error = yield* Effect.flip(bot.adapter.post(at(MIRA.id), { markdown: "", files: [TABLE] }));
    expect(error.retry).toBe("uncertain");
    expect(telegram.askedFor("sendDocument")).toHaveLength(2);
  }),
);
