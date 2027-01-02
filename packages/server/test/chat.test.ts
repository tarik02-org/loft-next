// @module-tag database
import { ask as askStore } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { stays, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { renderMention } from "@loft/domain/Mention";
import { Requests } from "../src/access/Requests.ts";
import { makeProject, previewProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Contexts } from "../src/context/Contexts.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { History } from "../src/history/History.ts";
import { MarkStore } from "../src/history/MarkStore.ts";
import { MarkStoreLive } from "../src/history/MarkStoreLive.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { Threads } from "../src/threads/Threads.ts";
import { ANNA, chats, chatStore, isWaitedForAt, makeQuay, ME, QUAY, WITH_CHAT } from "./support/kits/chatKit.ts";
import { programsOver } from "./support/kits/outsideAccess.ts";
import { ofOwn, ofTool, projectSays } from "./support/policies.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { askedBy, environment, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf, utf8 } from "./support/plain.ts";
import { itemsOf, lastPosition, linkTo, withoutStatus } from "./support/threads.ts";

// The main ways through the chat with all of Loft: that a mention gets its answer, and what Loft itself holds, which are
// rights of whoever asks, what a link brings in, and whose turn a note is. All else is in `plugins/chat/test`.

const quay = await forFile(makeQuay());
const plugins = [...WITH_CHAT, kettlePlugin, quay.plugin];
const heard = quay.isHeard.pipe(waitUntil("the chat to be heard", (is) => is));

const direct = await forFile(quay.direct(ME));
const link = Effect.gen(function* () {
  yield* heard;
  const { code } = yield* (yield* chats).link(QUAY);
  yield* quay.says(direct, code);
});

const answersIn = (place: ChatThread.ChatThread) =>
  Effect.map(quay.read(place), (all) => all.filter(({ by }) => by === "bot"));
const answered = (place: ChatThread.ChatThread, words: string, count = 1) =>
  Effect.gen(function* () {
    const all = yield* quay.read(place);
    const texts = all.filter(({ by, text }) => by === "bot" && text.includes(words));
    return texts.length >= count && !(yield* isWaitedForAt(place)) ? texts : undefined;
  }).pipe(waitForSome(`an answer with ${words}`));
/** The place below a message in a channel. */
const below = (channel: ChatThread.ChatThread, messageId: string) =>
  quay.chat
    .messages(channel)
    .pipe(Effect.andThen(Effect.sync(() => ChatThread.make("quay", `${channel.id}/${messageId}`))));
const threadsNamed = (words: string) =>
  Effect.map(
    Effect.flatMap(ThreadStore, ({ list }) => askStore(list)),
    (all) => all.filter(({ title }) => title.includes(words)),
  );

/** The one that a message has begun. */
const begunBy = (words: string) =>
  Effect.map(threadsNamed(words), ([own]) => own).pipe(waitForSome(`a thread of ${words}`));

const mention = Effect.fnUntraced(function* (text: string, name?: string) {
  const channel = yield* name === undefined ? quay.channel : quay.channelNamed(name);
  const event = yield* quay.says(channel, text, { mentionsSelf: true });
  const id = event._tag === "MessageCreated" ? event.message.id : "";
  return { event, channel, place: yield* below(channel, id) };
});

const notesIn = (id: ThreadId) =>
  Effect.flatMap(History, ({ itemsAfter }) =>
    Effect.map(itemsAfter(id, 0), (items) =>
      withoutStatus(items).flatMap(({ content }) =>
        content._tag === "User" && content.note !== undefined ? [content.note] : [],
      ),
    ),
  );
const rested = (id: ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil("the agent to rest", ({ state }) => state !== "running"),
  );

const tiedAt = (place: ChatThread.ChatThread) =>
  Effect.flatMap(chatStore, ({ ties }) => ties.at(QUAY, ChatThread.toString(place))).pipe(
    Effect.orDie,
    waitForSome("the thread of the place"),
  );
/** The agent of a thread that is in no chat tells that of another one something. */
const tells = Effect.fnUntraced(function* (id: ThreadId, message: string) {
  const other = yield* thread();
  yield* projectSays(other.projectId, ofOwn("thread.send", "allow", (yield* rested(id)).projectId));
  yield* say(other.id, call("tell_thread", { thread: linkTo(id), message, wait: false }));
});

const handOn = (place: string, title: string) => `! chat__hand_on ${JSON.stringify({ place, title })}`;

const heardIn = (id: ThreadId) =>
  Effect.flatMap(History, ({ itemsAfter }) =>
    Effect.map(itemsAfter(id, 0), (items) =>
      withoutStatus(items).flatMap(({ content }) => (content._tag === "User" ? [content] : [])),
    ),
  );

layer(
  LoftThatStops().pipe(
    Layer.tap((loft) =>
      Effect.provideContext(Effect.all([onServer(Effect.andThen(zone, thread())), restart({ plugins })]), loft),
    ),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("writes first for an automation, where the person has let its project, and hears who answers", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const own = yield* thread();
        const team = yield* quay.channelNamed("Team");
        yield* (yield* chatStore).rules
          .set(QUAY, {
            about: { _tag: "Place", place: ChatThread.toString(team) },
            says: { writesFirst: { _tag: "Project", projectId: own.projectId } },
          })
          .pipe(Effect.orDie);
        const threads = yield* Threads;
        yield* threads.enqueue(own.id, {
          source: "automation",
          text: '<reply to="team">A quiet night</reply>',
          ceiling: null,
        });
        yield* (yield* AgentRunner).wake(own.id);
        const [first] = yield* quay.read(team).pipe(waitUntil("the message in the channel", (all) => all.length > 0));
        const place = yield* quay.startThread(team, first?.id ?? "");
        // It is written down a moment after the message is there, which nobody would answer so soon.
        yield* (yield* chatStore).openings
          .at(QUAY, ChatThread.toString(place))
          .pipe(Effect.orDie, waitForSome("the place for answers"));
        yield* rested(own.id);
        yield* quay.says(place, "Was the crane at rest?");
        yield* answered(place, "Was the crane at rest?");
        const said = (yield* heardIn(own.id)).map(({ text }) => text);
        expect(first?.text).toBe("A quiet night");
        expect(said).toContain("Was the crane at rest?");
      }),
    ),
  );

  it.effect("forwards a one-word direct message but cannot move it against project policy", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        yield* quay.says(direct, "Так");
        yield* answered(direct, "Так");
        const { threadId, name } = yield* tiedAt(direct);
        const { projectId } = yield* rested(threadId);
        const message = (yield* heardIn(threadId)).find(({ text }) => text === "Так")?.via?.message;
        yield* projectSays(projectId, ofTool("chat/hand_on", "never"));
        const move = call("chat__hand_on", { place: name, message, title: "Harbour chart" });
        const refused = resultOf(yield* say(threadId, move));
        yield* projectSays(projectId);
        expect(refused?.text).toContain("do not allow this (chat.hand-on");

        const other = yield* thread();
        yield* projectSays(projectId, ofOwn("thread.send", "allow", other.projectId));
        // The demo call itself must not be a second match.
        const tell = call("tell_thread", { thread: linkTo(other.id), message: "Look", forward: ["Так"], wait: false });
        const result = resultOf(yield* say(threadId, tell.replace("Так", String.raw`\u0422ак`)));
        expect(result?.isError).toBe(false);
        const sent = yield* heardIn(other.id).pipe(
          Effect.map((all) => all.find(({ from }) => from === "agent")),
          waitForSome("the forwarded message"),
        );
        yield* projectSays(projectId);
        expect(sent.citations).toMatchObject([{ words: "Так", who: "person" }]);
      }),
    ),
  );

  it.effect("writes into the person's own chat also in a turn that the agent of another thread began", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        yield* quay.says(direct, "Mind the well");
        yield* answered(direct, "Mind the well");
        const { threadId, name } = yield* tiedAt(direct);
        yield* rested(threadId);
        yield* tells(threadId, `= <reply to="${name}">The well is full</reply>`);
        const [said] = yield* answered(direct, "The well is full");
        yield* rested(threadId);
        expect(said?.text).toBe("The well is full");
        expect(yield* notesIn(threadId)).toEqual([]);
      }),
    ),
  );

  it.effect("tells an agent whose last word was not sent, whoever began its turn", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place } = yield* mention("Look at the winch");
        yield* answered(place, "Look at the winch");
        const { threadId, name, called } = yield* tiedAt(place);
        yield* rested(threadId);
        yield* tells(threadId, `= <reply to="${name}">The winch is free</reply>`);
        const notes = yield* notesIn(threadId).pipe(waitUntil("the agent to be told", (all) => all.length > 0));
        // It says nothing there as it hears that, so the person is to hear of the end.
        yield* Effect.flatMap(History, ({ isForPerson }) => isForPerson(threadId)).pipe(
          waitUntil("the person to be told", (is) => is),
        );
        expect(notes).toEqual([`Told: not sent to ${called}`]);
        expect((yield* answersIn(place)).map(({ text }) => text)).not.toContain("The winch is free");
      }),
    ),
  );

  it.effect("begins one thread for a mention, however often it comes, and goes on in it", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { event, place } = yield* mention("Mind the tide");
        yield* Effect.all([quay.deliver(event), quay.deliver(event)], { concurrency: "unbounded" });
        yield* answered(place, "Mind the tide");
        yield* quay.says(place, "And the wind");
        yield* answered(place, "And the wind");
        const threads = yield* threadsNamed("Mind the tide");
        const items = yield* itemsOf((yield* begunBy("Mind the tide")).id);
        const seen = {
          threads: threads.length,
          said: items.flatMap(({ content }) =>
            content._tag === "User" ? [[content.text, content.from, content.via?.name]] : [],
          ),
          answers: (yield* answersIn(place)).length,
        };
        expect(seen).toEqual({
          threads: 1,
          said: [
            ["Mind the tide", undefined, "Quay"],
            ["And the wind", undefined, "Quay"],
          ],
          answers: 2,
        });
      }),
    ),
  );

  it.effect("opens the thread of a place that is one conversation again, with all that it knows", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const channel = yield* quay.channelNamed("Crew");
        const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
        yield* (yield* chatStore).rules.set(QUAY, { about, says: { goesTo: "placeThread" } }).pipe(Effect.orDie);
        yield* quay.says(channel, "Remember the milk", { mentionsSelf: true });
        yield* answered(channel, "Remember the milk");
        const { threadId } = yield* tiedAt(channel);
        yield* rested(threadId);
        const { get, update } = yield* Threads;
        yield* update(threadId, { settled: true });
        const { closedAt } = yield* get(threadId);
        yield* quay.says(channel, "What was it?", { mentionsSelf: true, by: ANNA });
        yield* answered(channel, "What was it?");
        yield* rested(threadId);
        expect(closedAt).not.toBeNull();
        expect((yield* tiedAt(channel)).threadId).toBe(threadId);
        expect((yield* get(threadId)).closedAt).toBeNull();
        expect((yield* heardIn(threadId)).map(({ text }) => text)).toEqual(["Remember the milk", "What was it?"]);
      }),
    ),
  );

  it.effect("says nothing of a message that was deleted while it waited for the agent", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place } = yield* mention("Mind the gap");
        yield* answered(place, "Mind the gap");
        const { threadId } = yield* tiedAt(place);
        yield* rested(threadId);
        // What somebody else writes gets into no turn of the person, and waits until that is over.
        yield* start(threadId, "$ sleep 3");
        yield* Effect.flatMap(Threads, ({ get }) => get(threadId)).pipe(
          waitUntil("the agent to be at work", ({ state }) => state === "running"),
        );
        const late = yield* quay.says(place, "Never mind", { by: ANNA });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          SELECT 1 FROM thread_inbox WHERE thread_id = ${threadId} AND delivered_at IS NULL AND throttled
        `.pipe(waitUntil("it to wait", (all) => all.length > 0));
        yield* quay.deletes(late);
        yield* rested(threadId);
        yield* isWaitedForAt(place).pipe(waitUntil("nobody to be waited for", (is) => !is));
        const said = yield* answersIn(place).pipe(stays((all) => all.length === 1));
        expect(said.map(({ text }) => text)).toEqual([expect.stringContaining("Mind the gap")]);
      }),
    ),
  );

  it.effect("tells an agent with its next message, though that is from the app, what became of those before", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { event, place } = yield* mention("Sound the horn at sicks");
        const [answer] = yield* answered(place, "Sound the horn");
        yield* quay.rewords(event, "Sound the horn at six");
        yield* quay.reacts(place, answer?.id ?? "", "👍", { by: ANNA });
        const { id } = yield* begunBy("Sound the horn");
        const told = (part: string) =>
          Effect.flatMap(Contexts, ({ text }) => text({ threadId: id, place: "message", id: `chat/${part}` }));
        const before = yield* Effect.exit(told("changed"));
        yield* say(id, "Go on");
        yield* rested(id);
        const seen = { changed: yield* told("changed"), reactions: yield* told("reactions") };
        expect(before._tag).toBe("Failure");
        expect(seen.changed).toContain("> Sound the horn at six");
        expect(seen.reactions).toContain("👍 Anna");
        expect((yield* heardIn(id)).map(({ text }) => text)).toEqual(["Sound the horn at sicks", "Go on"]);
      }),
    ),
  );

  it.effect("goes on in a thread that was made a project, where others reach the threads beside it no more", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place: other } = yield* mention("Count the gulls");
        yield* answered(other, "Count the gulls");
        const { projectId: from } = yield* begunBy("Count the gulls");
        const channel = yield* quay.channelNamed("Slip");
        const opener = yield* quay.says(channel, "Oil the slip", { by: ANNA, mentionsSelf: true });
        const place = yield* below(channel, opener._tag === "MessageCreated" ? opener.message.id : "");
        yield* answered(place, "Oil the slip");
        const { id } = yield* begunBy("Oil the slip");
        yield* rested(id);
        const reached = Effect.gen(function* () {
          const ceiling = yield* (yield* Ceilings).of({ threadId: id });
          return ceiling === undefined ? undefined : (yield* ceiling.projects).map((project) => project.id);
        });
        const before = { reached: yield* reached, preview: yield* previewProject(id) };
        const { id: to } = yield* makeProject(id);
        yield* quay.says(place, "And the winch", { by: ANNA });
        yield* answered(place, "And the winch");
        yield* rested(id);
        expect(before).toMatchObject({ reached: [from], preview: { hasGuests: true } });
        expect((yield* (yield* Threads).get(id)).projectId).toBe(to);
        expect((yield* heardIn(id)).map(({ text }) => text)).toEqual(["Oil the slip", "And the winch"]);
        expect(yield* reached).toEqual([to]);
      }),
    ),
  );

  it.effect("brings nothing into a thread by a link in what is forwarded, but by one in what is said of it", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place } = yield* mention("Look at that link");
        yield* answered(place, "Look at that link");
        const { id, projectId } = yield* begunBy("Look at that link");
        const { zoneId } = yield* (yield* Projects).get(projectId);
        const { id: environmentId, name } = yield* environment(zoneId);
        const equipment = yield* Equipment;
        const isHere = Effect.map(equipment.of(projectId, id), (all) =>
          all.some(({ instance, standing }) => instance.place.row === environmentId && standing === "here"),
        );
        const env = renderMention({ kind: "environment", id: environmentId, label: name });
        yield* quay.passesOn(place, `Use ${env}`, { name: "Robin" });
        const until = (count: number) => heardIn(id).pipe(waitUntil("the message", (all) => all.length >= count));
        yield* until(2);
        const before = yield* isHere;
        yield* quay.passesOn(place, "Is it free?", { name: "Robin", note: `Look on ${env}` });
        const all = yield* until(3);
        const seen = { before, after: yield* isHere, text: all.at(-1)?.text };
        expect(seen).toEqual({ before: false, after: true, text: `Look on ${env}\n\n> Is it free?` });
      }),
    ),
  );

  it.effect("sends a colleague the files that it may read for them, as it answers with words, and no others", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const channel = yield* quay.channelNamed("Tide house");
        const opener = yield* quay.says(channel, "Read the tides", { by: ANNA, mentionsSelf: true });
        const place = yield* below(channel, opener._tag === "MessageCreated" ? opener.message.id : "");
        yield* answered(place, "Read the tides");
        const { id: threadId, projectId } = yield* begunBy("Read the tides");
        const { name: to } = yield* tiedAt(place);
        yield* rested(threadId);
        const files = yield* WorkspaceFiles;
        yield* files.write(projectId, "/workspace/tides.csv", utf8("six,seven"));
        // As what `generate_image` has made is there.
        yield* (yield* Attachments).add(
          { name: "tides.txt", mimeType: "text/plain", content: Stream.make(utf8("high")) },
          projectId,
          { threadId, callId: CallId.make("made") },
        );
        const attached = yield* environment((yield* (yield* Projects).get(projectId)).zoneId);
        const other = yield* environment((yield* (yield* Projects).get(projectId)).zoneId);
        yield* (yield* Projects).bring(projectId, { by: "person", threadId: undefined, environmentIds: [attached.id] });

        /** What comes of it as Anna has the agent call a tool: what is asked is declined. */
        const has = Effect.fnUntraced(function* (tool: string, input: Record<string, unknown>) {
          const before = yield* lastPosition(threadId);
          yield* quay.says(place, call(tool, input), { by: ANNA });
          const asked = yield* Effect.gen(function* () {
            const items = yield* itemsOf(threadId, before);
            const open = (yield* (yield* Requests).ofThread(threadId)).filter(({ answer }) => answer === null);
            return open.length > 0 || resultOf(items) !== undefined ? open : undefined;
          }).pipe(waitForSome(`what comes of ${tool}`));
          yield* Effect.forEach(asked, ({ id }) =>
            Effect.flatMap(Requests, ({ answer }) => answer(id, { _tag: "Declined" })),
          );
          yield* rested(threadId);
          const result = resultOf(yield* itemsOf(threadId, before));
          return {
            asked: asked.flatMap(({ ask }) => (ask._tag === "Approval" ? [ask.action.kind] : [])),
            isError: result?.isError,
            text: result?.text ?? "",
          };
        });
        const sent = (...all: ReadonlyArray<Record<string, unknown>>) => has("chat__send_files", { to, files: all });
        const there = Effect.map(quay.chat.messages(place), (all) =>
          all.flatMap(({ author, attachments }) => (author.isSelf ? attachments.map(({ name }) => name) : [])),
        );
        const kept = [
          { at: "workspace", path: "tides.csv" },
          // By the path that `generate_image` answers with, though an environment is what is meant without a place.
          { path: "/attachments/tides.txt" },
        ];
        const store = yield* chatStore;
        const may = (level: "read" | "ask" | "colleague") =>
          store.rules.set(QUAY, { about: { _tag: "Person", userId: ANNA }, says: { may: level } }).pipe(Effect.orDie);
        for (const level of ["colleague", "ask", "read"] as const) {
          yield* may(level);
          expect(yield* sent(...kept)).toMatchObject({ asked: [], isError: false });
        }
        expect(yield* there).toEqual(Array.from({ length: 3 }, () => ["tides.csv", "tides.txt"]).flat());

        // What it may not read out, it does not send either: a whole computer is asked about, and another one is not there.
        yield* may("colleague");
        for (const at of [attached.name, other.name]) {
          const file = { at, path: "/etc/hostname" };
          const [read, send] = [yield* has("read", file), yield* sent(file)];
          expect({ at, asked: send.asked, isError: send.isError }).toEqual({ at, asked: read.asked, isError: true });
          expect(read).toMatchObject({ asked: at === attached.name ? ["file.read"] : [], isError: true });
        }

        yield* projectSays(projectId, ofTool("chat/send_files", "ask"));
        expect(yield* sent(...kept)).toMatchObject({ asked: ["chat.send-files"], isError: true });
        yield* projectSays(projectId, ofTool("chat/send_files", "never"));
        expect(yield* sent(...kept)).toMatchObject({ asked: [], isError: true });
        yield* projectSays(projectId);
        expect(yield* there).toHaveLength(6);
      }),
    ),
  );

  it.effect("asks the owner before a colleague's place is handed on, and gives the colleague no more there", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const channel = yield* quay.channelNamed("Dock");
        const opener = yield* quay.says(channel, "Paint the dock", { by: ANNA, mentionsSelf: true });
        const place = yield* below(channel, opener._tag === "MessageCreated" ? opener.message.id : "");
        yield* answered(place, "Paint the dock");
        yield* quay.says(place, handOn("dock", "A painted dock"), { by: ANNA });
        const requests = yield* Requests;
        const { id: threadId } = yield* begunBy("Paint the dock");
        yield* heardIn(threadId).pipe(
          waitUntil("what Anna wants to reach the agent", (all) => all.some(({ text }) => text.includes("hand_on"))),
        );
        const [open] = yield* askedBy(threadId);
        const begunBefore = (yield* threadsNamed("A painted dock")).length;
        yield* open === undefined ? Effect.void : requests.answer(open.id, { _tag: "Approved" });
        const own = yield* begunBy("A painted dock");
        const items = yield* itemsOf(own.id).pipe(
          waitUntil("its first message", (all) => all.some(({ content }) => content._tag === "User")),
        );
        const first = items.find(({ content }) => content._tag === "User")?.content;
        const seen = {
          begunBefore,
          asked: open?.ask._tag === "Approval" ? open.ask.action.kind : undefined,
          by: first?._tag === "User" ? [first.writer?.name] : [],
          programs: yield* programsOver(own.id),
        };
        expect(seen).toEqual({
          begunBefore: 0,
          asked: "chat.hand-on",
          by: ["Anna"],
          programs: ["Anna (harbour)"],
        });
      }),
    ),
  );

  it.effect(
    "hands on what is said in a channel that is read in batches, once the owner agrees, and writes nothing else",
    () =>
      onServer(
        Effect.gen(function* () {
          yield* link;
          const channel = yield* quay.channelNamed("Loud");
          const hears = { _tag: "Bundled", minutes: 1 } as const;
          const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
          yield* Effect.orDie((yield* chatStore).rules.set(QUAY, { about, says: { hears } }));
          yield* quay.says(channel, "The crane is stuck", { by: ANNA });
          const sql = yield* SqlClient.SqlClient;
          const isDue = Effect.flatMap(
            now,
            (time) => sql`UPDATE plugin_chat.bundles SET due_at = ${time} RETURNING place`,
          );
          yield* isDue.pipe(waitUntil("the batch to begin", (all) => all.length > 0));
          // Whatever comes there has the batches looked at, and not only once a minute.
          yield* quay.says(channel, "It is the big one", { by: ANNA });
          const { id: threadId } = yield* begunBy("#Loud");
          yield* rested(threadId);
          const ceiling = yield* Effect.flatMap(MarkStore, (marks) => marks.of({ threadId })).pipe(
            Effect.provide(MarkStoreLive),
            Effect.orDie,
          );
          const goesOn = Effect.fnUntraced(function* (key: string, text: string) {
            yield* (yield* Threads).enqueue(threadId, { source: "automation", key, text, ceiling });
            yield* (yield* AgentRunner).wake(threadId);
          });

          yield* goesOn("another", BOIL);
          const refused = yield* Effect.map(itemsOf(threadId), resultOf).pipe(waitForSome("what became of the kettle"));
          const message = { place: "loud", message: "The crane is stuck", title: "The crane" };
          yield* goesOn("on", `! chat__hand_on ${JSON.stringify(message)}`);
          const [open] = yield* askedBy(threadId);
          const begunBefore = (yield* threadsNamed("The crane")).length;
          yield* open === undefined ? Effect.void : (yield* Requests).answer(open.id, { _tag: "Approved" });
          const own = yield* begunBy("The crane");
          const [first] = yield* heardIn(own.id).pipe(waitUntil("its first message", (all) => all.length > 0));

          expect(refused).toMatchObject({
            isError: true,
            text: expect.stringContaining("The level here (Read only) does not allow this"),
          });
          expect(open?.ask).toMatchObject({ _tag: "Approval", action: { kind: "chat.hand-on" } });
          expect(begunBefore).toBe(0);
          expect([first?.text, first?.writer?.name]).toEqual(["The crane is stuck", "Anna"]);
        }),
      ),
  );

  it.effect("keeps what a colleague's turn is reminded of out of a turn of the owner", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place } = yield* mention("Two at the lock", "Lock");
        yield* answered(place, "Two at the lock");
        const own = yield* begunBy("Two at the lock");
        yield* quay.says(place, "= I say this in Loft alone", { by: ANNA });
        yield* say(own.id, "$ sleep 2");
        yield* notesIn(own.id).pipe(waitUntil("the reminder", (all) => all.length > 0));
        yield* rested(own.id);
        const history = yield* History;
        const page = yield* history.turnsSince(yield* history.branch(own.id), 0);
        const seen = page.turns.flatMap(({ askedBy: asker, items }) =>
          items.some(({ content }) => content._tag === "User" && content.text === "$ sleep 2")
            ? [asker ?? "nobody else"]
            : [],
        );
        expect(seen).toEqual(["nobody else"]);
        // Also of the turn that the reminder began, which is for her too.
        const others = page.turns.flatMap(({ askedBy: askers = [] }) => askers);
        expect(new Set(others.map(({ name }) => name))).toEqual(new Set(["Anna (harbour)"]));
        expect(new Set(others.map(({ limitsAt }) => limitsAt?.row))).toEqual(new Set([QUAY]));
        expect(page.turns.every(({ askedBy: askers = [] }) => askers.length <= 1)).toBe(true);
      }),
    ),
  );

  it.effect("says that the agent was stopped only where it was, though a colleague's message comes to it first", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const { place } = yield* mention("Three at the crane", "Crane");
        yield* answered(place, "Three at the crane");
        const { threadId, name } = yield* tiedAt(place);
        const says = (text: string) => `= <reply to="${name}">${text}</reply>`;
        const unread = (count: number) =>
          tiedAt(place).pipe(waitUntil(`${count} unread`, (tie) => tie.unread.length === count));
        const isDone = isWaitedForAt(place).pipe(waitUntil("nobody to wait there", (is) => !is));
        const words = Effect.map(answersIn(place), (all) => all.map(({ text }) => text).slice(1));
        const boils = Effect.gen(function* () {
          yield* quay.says(place, BOIL, { by: ANNA });
          yield* heardIn(threadId).pipe(waitUntil("a turn of Anna", (all) => all.at(-1)?.text === BOIL));
          return yield* askedBy(threadId);
        });
        const [open] = yield* boils;
        yield* quay.says(place, says("Boats"));
        yield* unread(1);
        yield* quay.says(place, says("Gulls"), { by: ANNA });
        yield* unread(2);
        yield* pending(yield* ThreadInbox, threadId).pipe(
          waitUntil("only that of the owner to wait for its turn", (all) => all.length === 1),
        );
        yield* open === undefined ? Effect.void : (yield* Requests).answer(open.id, { _tag: "Approved" });
        yield* answered(place, "Boats");
        yield* isDone;
        const heardFirst = (yield* heardIn(threadId)).map(({ text }) => text).slice(-2);
        const before = yield* words;
        yield* boils;
        yield* quay.says(place, says("Never"));
        yield* unread(1);
        yield* quay.deliver({ _tag: "StopRequested", thread: place, id: "s", userId: ME, messageIds: [], raw: null });
        yield* isDone;
        expect(heardFirst).toEqual([says("Gulls"), says("Boats")]);
        expect(before).toEqual(["Gulls", "Boats"]);
        expect(yield* words).toEqual(["Gulls", "Boats", "Stopped."]);
      }),
    ),
  );
});
