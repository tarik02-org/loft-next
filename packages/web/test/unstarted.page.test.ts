import { openApp } from "./app.ts";
import { keptAs, leave, openAway, tellAll } from "./closed.ts";
import { Refused } from "./standInServer.ts";

import { Rejected } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import { expect, it } from "vite-plus/test";

const NAMES = ["tides"];
const unstarted = () => Object.keys(localStorage).filter((key) => key.startsWith("loft/unstarted/"));

/** Where this device keeps a text that the server does not have yet: the last part is the ID of its page. */
const unsaved = (text: string) =>
  Object.keys(localStorage).find(
    (key) => key.startsWith("loft/unsaved/") && localStorage.getItem(key)?.includes(text) === true,
  );

/** That somebody is signed in, and what the sidebar has. */
const BEGINS_WITH = ["auth", "list/projects", "list/threads"];
const isOf = (kind: string) => (key: string) => key.startsWith(`part/${encodeURIComponent(`${kind} `)}`);

let app = await openApp(NAMES, tellAll);

/** Sends the first message of a new thread while the server is away, and loads the page again. */
const beginAway = async (text: string) => {
  await app.open("tides");
  await app.pressNew();
  await app.write(text);
  app.server.isAway = true;
  app.server.lose();
  app.send();
  await app.until("the message to have left its field", () => app.written() === "");
  // Without that it has nothing to begin with where there is no server: else it is written only every few seconds.
  leave();
  await keptAs("what the app begins with on this device", (all) => BEGINS_WITH.every((kind) => all.some(isOf(kind))));
  app = await openAway(NAMES);
};

/** Writes into the page of a draft whose thread is being started. */
const writeSince = async (title: string, text: string) => {
  await app.until("its row", () => app.besides(title) !== undefined);
  app.besides(title)?.click();
  // The address and the row lead there before the page does, and until then the field is that of another draft.
  await app.until("its page", () => document.querySelector("main [data-start] > [inert]") !== null);
  await app.write(text);
};

it("asks for a thread again that had no answer as the page was loaded anew, and for the same one", async () => {
  await beginAway("Chart the reef");
  app.server.withhold("threads.start");
  app.server.isAway = false;
  await app.until("the server to be asked", () => app.server.asked("threads.start").length > 0);
  // The page from before asks too, as in another tab: it is one thread all the same.
  const texts = new Map(app.server.asked("threads.start").map(({ newId, message }) => [newId, message.text]));
  expect([...texts.values()]).toEqual(["Chart the reef"]);
  expect(unstarted()).toEqual([...texts.keys()].map((newId) => `loft/unstarted/${newId ?? ""}`));

  // What is written meanwhile goes on in the thread, and does not go with its draft.
  app.server.answer("threads.start", (asked) => app.begin("Chart the reef", asked));
  await writeSince("Chart the reef", "And the lagoon");
  app.server.giveNow("threads.start");
  await app.until("that it is started", () => unstarted().length === 0);
  await app.open("Chart the reef");
  await app.until("what was written since", () => app.written() === "And the lagoon");
});

it("keeps what was written since until it is in the thread, whose project is long in coming", async () => {
  localStorage.clear();
  app = await openAway(NAMES);
  app.server.isAway = false;
  await beginAway("Sound the bay");
  app.server.withhold("threads.start");
  app.server.isAway = false;
  const projectId = ProjectId.make("the bay");
  app.server.answer("threads.start", (asked) => ({ ...app.begin("Sound the bay", asked), projectId }));
  // Only this device has it, for as long as the test looks there.
  app.server.withhold("drafts.save");
  await writeSince("Sound the bay", "And the channel");
  const page = unsaved("And the channel")?.split("/").at(-1);
  expect(page).toBeDefined();

  app.server.withhold("views.watch");
  app.server.giveNow("threads.start");
  await app.until("the views of its project to be asked for", () =>
    app.server.asked("views.watch").some((asked) => asked.owner === projectId && asked.page === page),
  );
  // Whoever closes the page now has it in the next one.
  expect(unsaved("And the channel")).toBeDefined();
  app.server.answerAgain("drafts.save");
  app.server.answerAgain("views.watch");
  app.server.lose();
  await app.until("it to be saved in the thread", () =>
    app.server
      .asked("views.save", ({ owner }) => owner === projectId)
      .flatMap(({ values }) => values)
      .some(({ value }) => value?.includes("And the channel") === true),
  );
});

it("has the message in its draft again where the thread is refused then", async () => {
  localStorage.clear();
  app = await openAway(NAMES);
  app.server.isAway = false;
  await beginAway("Mend the net");
  app.server.answer("threads.start", () => {
    throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: "The model is gone" }));
  });
  // The page from before is refused too. If that was before this one had looked, there would be nothing left to start:
  // it has once somebody can write here.
  await app.pressNew();
  app.server.isAway = false;
  await app.until("why", () => document.body.textContent.includes("The model is gone"));
  await app.until("its draft in this page", () => app.besides("Mend the netDraft") !== undefined);
  await app.until("its draft to be saved", () =>
    app.server
      .asked("drafts.save")
      .flatMap(({ values }) => values)
      .some(({ value }) => value?.includes("Mend the net") === true),
  );
  expect(unstarted()).toEqual([]);
});
