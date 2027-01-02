import { agent, allHere, calls, openApp, user } from "./app.ts";

import { sight } from "@loft/client/connection/sight";
import { wantedInThread } from "@loft/client/thread/wanted";
import { sentHere } from "@loft/client/message/sent";
import { USUAL } from "@loft/domain/Theme";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

// Somebody comes back to a thread in which so much was said that only its end is told.

type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
beforeAll(async () => {
  app = await openApp(["end", "lost", "up", "edits", "asks", "sends", "led"], (server) => {
    server.answer("themes.appearance", () => ({ revision: 1, themes: [], chosen: { ...USUAL, motion: "off" } }));
  });
}, 60_000);

const turns = (name: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => [
    user(`${name} question ${from + index}.`),
    agent(`${name} answer ${from + index}.`),
  ]).flat();
const followers = (name: string) =>
  app.server.followers("threads.events", ({ threadId }) => threadId === ThreadId.make(name));

const openWith = async (name: string, count: number) => {
  app.tellInPages(name, 10);
  app.say(name, "idle", turns(name, 1, count));
  await app.open(name);
  await app.sees(`${name} answer ${count}.`);
  await app.until("the page to follow it", () => followers(name) === 1);
};
/** Nobody sees the page while that happens. */
const misses = async (name: string, happens: () => void) => {
  sight.setState({ isResting: true });
  await app.until("nobody to follow it", () => followers(name) === 0);
  happens();
  sight.setState({ isResting: false });
  await app.until("the page to follow it again", () => followers(name) === 1);
};

it("shows the end, and reads what was missed once somebody goes up there", async () => {
  await openWith("end", 8);
  const before = app.server.asked("threads.window").length;
  await misses("end", () => {
    app.say("end", "idle", turns("end", 9, 60));
  });
  await app.comesIntoSight("end answer 60.");
  expect(app.count("end answer 8.")).toBe(0);
  app.scrollTo(0);
  await app.sees("end answer 45.");
  expect(app.count("end answer 60.")).toBe(1);
  expect(app.server.asked("threads.window").length).toBeGreaterThan(before);
});

it("shows the end too where the connection was lost for as long", async () => {
  await openWith("lost", 8);
  app.server.isAway = true;
  app.server.lose();
  app.say("lost", "idle", turns("lost", 9, 60));
  app.server.isAway = false;
  await app.comesIntoSight("lost answer 60.");
  expect(app.count("lost answer 8.")).toBe(0);
  expect(app.count("lost answer 60.")).toBe(1);
});

it("leaves who reads further up at the very rows that they read, each of them once", async () => {
  await openWith("up", 9);
  app.scrollTo(0.3);
  const inSight = app.rowsInSight();
  expect(inSight.join(" ")).not.toContain("up answer 9.");
  await misses("up", () => {
    app.say("up", "idle", turns("up", 10, 80));
  });
  await app.until("what is new, somewhere below", () => {
    const asked = app.server.asked("threads.events", ({ threadId }) => threadId === ThreadId.make("up"));
    return asked.at(-1)?.after?.position === 18;
  });
  await app.until("the same rows", () => app.rowsInSight().join() === inSight.join());
  const row = inSight.at(-1) ?? "";
  expect(app.count(row.slice(0, 20))).toBe(1);
  app.scrollTo(1);
  await app.comesIntoSight("up answer 80.");
});

it("keeps what somebody was writing in the place of an earlier message", async () => {
  await openWith("edits", 8);
  await app.press("Edit from here");
  await app.until("the message in the field", () => app.written().includes("edits question 8."));
  await app.write("And another thing");
  await misses("edits", () => {
    app.say("edits", "idle", turns("edits", 9, 60));
  });
  await app.comesIntoSight("edits answer 60.");
  await app.until("what was written", () => app.written().includes("And another thing"));
  expect(app.count("Editing a message")).toBe(1);
});

it("reads the place again that somebody was led to as the thread began anew", async () => {
  await openWith("led", 30);
  app.server.withhold("threads.window");
  wantedInThread.want(ThreadId.make("led"), { place: { _tag: "Text", position: 5 }, words: [] });
  const windows = () => app.server.asked("threads.window", ({ threadId }) => threadId === ThreadId.make("led")).length;
  await app.until("the question for it", () => windows() === 1);
  await misses("led", () => {
    app.say("led", "idle", turns("led", 31, 80));
  });
  await app.until("the thread as it is now", () => {
    const asked = app.server.asked("threads.events", ({ threadId }) => threadId === ThreadId.make("led"));
    return asked.at(-1)?.after?.position === 60;
  });
  app.server.giveNow("threads.window");
  await app.comesIntoSight("led question 3.");
  expect(app.count("led question 3.")).toBe(1);
});

it("has the card of a question once, whose call was missed", async () => {
  await openWith("asks", 8);
  await misses("asks", () => {
    app.say("asks", "running", [user("Which pier?"), calls("call", "ask", {})]);
    app.ask("asks", "call", {
      _tag: "Questions",
      isAwaited: false,
      questions: [{ name: "Pier", question: "Which pier is it?", several: false, choices: [] }],
    });
    app.say("asks", "running", turns("asks", 9, 60));
  });
  await app.until("its card", () => allHere("main form").length === 1);
  expect(app.count("Which pier is it?")).toBe(1);
});

it("does not take a message for one that waits which was taken in what was missed", async () => {
  await openWith("sends", 8);
  sentHere.put(ThreadId.make("sends"), {
    id: "sent:lost",
    at: 0,
    after: 16,
    text: "Is anybody there?",
    recording: undefined,
    files: [],
    captures: [],
    lineComments: [],
    folders: [],
    credentials: [],
    isSteer: false,
  });
  await app.sees("Is anybody there?");
  await misses("sends", () => {
    app.say("sends", "running", [user("Is anybody there?", { sentAs: "sent:lost" }), ...turns("sends", 9, 60)]);
  });
  await app.comesIntoSight("sends answer 60.");
  expect(app.count("Is anybody there?")).toBe(0);
});
