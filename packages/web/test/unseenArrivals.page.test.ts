import { agent, openApp, user } from "./app.ts";

import { sight } from "@loft/client/connection/sight";
import { sentHere } from "@loft/client/message/sent";
import { ThreadId } from "@loft/domain/Thread";
import * as motion from "@loft/ui/foldMotion";
import { expect, it, vi } from "vite-plus/test";

// As in production: rendering twice consumes the arrival before the row can move.
vi.mock(import("react"), async (load) => {
  const react = await load();
  return { ...react, StrictMode: react.Fragment };
});

const app = await openApp(["pier"]);
const now = performance.now.bind(performance);
let ahead = 0;
vi.spyOn(performance, "now").mockImplementation(() => now() + ahead);
const moved = vi.spyOn(motion, "easeHeight");
const rows = () =>
  moved.mock.calls.flatMap(([place]) => (place.hasAttribute("data-anchor") ? [place.textContent] : []));

it("animates nothing that was said while nobody saw the page, also in a thread that was just started", async () => {
  sentHere.put(ThreadId.make("pier"), {
    id: "sent:1",
    at: 0,
    after: 0,
    text: "Which pier?",
    recording: undefined,
    files: [],
    captures: [],
    lineComments: [],
    folders: [],
    credentials: [],
    isSteer: false,
  });
  app.say("pier", "running", [user("Which pier?", { sentAs: "sent:1" })]);
  await app.open("pier");
  await app.sees("Which pier?");
  ahead += 1000;
  app.say("pier", "running", [agent("Pier three.")]);
  await app.sees("Pier three.");
  expect(rows()).toContainEqual(expect.stringContaining("Pier three."));

  sight.setState({ isResting: true });
  await app.until("nobody to follow it", () => app.server.followers("threads.events") === 0);
  moved.mockClear();
  app.say("pier", "running", [user("Where?"), agent("By the market.")]);
  sight.setState({ isResting: false });
  await app.sees("By the market.");
  expect(rows()).toEqual([]);
});
