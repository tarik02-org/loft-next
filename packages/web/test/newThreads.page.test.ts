import { allHere, oneHere, openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { expect, it, vi } from "vite-plus/test";

import { Refused } from "./standInServer.ts";

const app = await openApp(["Tidewatch"]);
const draftIn = () => new URLSearchParams(window.location.search).get("draft");
const pressBeside = async (name: string) => {
  await app.until(`${name} in the sidebar`, () => app.besides(name) !== undefined);
  app.besides(name)?.click();
};

it("has a row for each thread that was begun, and goes back to what was written in it", async () => {
  await app.open("Tidewatch");
  await app.pressNew();
  await app.write("Compare three sonar libraries");
  const first = draftIn();
  // At once, as whoever has a second thought: it is another one all the same.
  await app.pressNew();
  await app.until("another one, with nothing in it", () => draftIn() !== first && app.written() === "");
  await app.write("Order the buoys");
  await pressBeside("Compare three sonar librariesDraft");
  await app.until("what was written there", () => app.written() === "Compare three sonar libraries");
  expect(draftIn()).toBe(first);
});

it("takes one away, and gives it back", async () => {
  const text = "Mind the anchor";
  const values = () => app.server.asked("drafts.save").flatMap((saved) => saved.values);
  await app.open("Tidewatch");
  await app.pressNew();
  await app.write(text);
  await app.until("it to be saved", () => values().some(({ value }) => value?.includes(text)));
  const id = values().find(({ value }) => value?.includes(text))?.id;
  /** What the server was told last of this one, and not of any other. */
  const saved = () => values().findLast((one) => one.id === id && !one.isOthers);
  await app.open("Tidewatch");

  const remove = `Remove the draft: ${text}`;
  await pressBeside(remove);
  await app.until("no row of it", () => app.besides(remove) === undefined);
  await app.until("that it is gone at the server", () => saved()?.value === null);
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo")?.click();
  await app.until("its row", () => app.besides(remove) !== undefined);
  await app.until("that it is saved again", () => saved()?.value?.includes(text) === true);
  expect(saved()).toMatchObject({ isOthers: false, kind: "thread" });
});

/** The model's button, which says the level too. */
const modelOf = () => oneHere('main [aria-label^="Model: "]');
const levelLine = () => document.querySelector<HTMLElement>('[aria-label="Permissions: Standard"]');
const isOn = (level: string) => modelOf()?.getAttribute("aria-label")?.endsWith(`, permission level ${level}`) === true;
const askOf = () =>
  [...document.querySelectorAll("[role=menuitemradio]")].find(({ textContent }) => textContent.startsWith("Ask"));
it("starts on the level that was chosen before the first message, which its draft keeps", async () => {
  await app.open("Tidewatch");
  await app.pressNew();
  await app.until("the level that is usual", () => isOn("Standard"));
  modelOf()?.click();
  await app.until("the line of the level", () => levelLine() !== null);
  levelLine()?.click();
  await app.until("the levels", () => askOf() !== undefined);
  askOf()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await app.until("the level that was chosen", () => isOn("Ask first"));
  await app.write("Sound the horn");
  await app.open("Tidewatch");
  await pressBeside("Sound the hornDraft");
  await app.until("what was written there", () => app.written() === "Sound the horn");
  expect(isOn("Ask first")).toBe(true);
  app.send();
  await app.until("the server to be asked", () => app.server.asked("threads.start").length === 1);
  expect(app.server.asked("threads.start")[0]).toMatchObject({ level: "ask" });
});

/** The one in front: of a tab behind it, the field is there too. */
const field = () =>
  allHere("main [contenteditable=true]").find((one) => one.checkVisibility({ visibilityProperty: true }));
/** The part of the page that the message field is in and that nobody can write in for now. */
const closedField = () => field()?.closest("[inert]") ?? null;
/** Sends it, and waits for the field to be free for what comes next. */
const sendOff = async () => {
  app.send();
  await app.until("an empty field", () => app.written() === "");
};

/** From a page without such a field: on another start page, what is written next could still go into that one. */
const beginAnew = async () => {
  await app.open("Tidewatch");
  await app.pressNew();
};

it("gives the message back to its field where the thread was not started", async () => {
  app.server.answer("threads.start", () => {
    throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: "The model is gone" }));
  });
  await beginAnew();
  await app.write("Paint the hull");
  app.send();
  await app.sees("Couldn't start the thread");
  await app.until("the message in its field", () => app.written() === "Paint the hull");
  expect(closedField()).toBeNull();
});

it("tells whoever has gone elsewhere that the message was not sent, and has it in its draft", async () => {
  await beginAnew();
  await app.write("Caulk the deck");
  app.server.isAway = true;
  app.server.lose();
  await sendOff();
  const left = draftIn();
  await app.pressNew();
  await app.until("another start page", () => draftIn() !== left);
  app.server.isAway = false;
  await app.until("why", () => /Couldn't send your message.*The model is gone/.test(document.body.textContent));
  await pressBeside("Caulk the deckDraft");
  await app.until("the message in its field", () => app.written() === "Caulk the deck");
  expect(closedField()).toBeNull();
});

it("gives the message back before what was written since", async () => {
  app.server.withhold("threads.start");
  await beginAnew();
  await app.write("Scrape the keel");
  await sendOff();
  await app.write("and the rudder");
  app.server.giveNow("threads.start");
  await app.until("the message in its field", () => app.written().startsWith("Scrape the keel"));
  expect(app.written()).toBe("Scrape the keeland the rudder");
});

it("goes on in the thread with what is written while that is started, and with the focus", async () => {
  app.server.answer("threads.start", (asked) => app.begin("Paint the mast", asked));
  app.server.withhold("threads.start");
  await beginAnew();
  app.focusMessage();
  await app.write("Paint the mast");
  const animate = vi.spyOn(Element.prototype, "animate");
  await sendOff();
  expect(closedField()).toBeNull();
  expect(document.activeElement).toBe(field());
  await app.sees("Paint the mast");
  await app.sees("Thinking");
  await app.write("And the boom");
  const before = field();
  app.server.giveNow("threads.start");
  await app.comesTo("Paint the mast");
  await app.until("what was written since", () => app.written() === "And the boom");
  expect(field()).not.toBe(before);
  await app.until("the focus", () => document.activeElement === field());
  expect(app.count("Thinking")).toBe(1);
  // Who wants no motion sees all of it at its place.
  const durations = animate.mock.calls.map(([, timing]) => (typeof timing === "object" ? timing.duration : timing));
  expect(new Set(durations)).toEqual(new Set([0]));
  // It has gone along, and is not left behind in a draft.
  await app.pressNew();
  expect(app.written()).toBe("");
});

it("leaves whoever has gone elsewhere there once the thread is started, which has what they wrote since", async () => {
  app.server.answer("threads.start", (asked) => app.begin("Splice the rope", asked));
  app.server.withhold("threads.start");
  await beginAnew();
  await app.write("Splice the rope");
  await sendOff();
  await app.write("And oil the block");
  const left = draftIn();
  await app.pressNew();
  await app.until("another start page", () => draftIn() !== null && draftIn() !== left);
  const other = draftIn();
  app.server.giveNow("threads.start");
  await app.until("the row of the thread", () => app.besides("Splice the rope") !== undefined);
  await app.until("no draft of it", () => app.besides("Splice the ropeDraft") === undefined);
  expect(draftIn()).toBe(other);
  // At once, as they may close Loft without a look at the thread.
  const saved = () => app.server.asked("views.save").flatMap(({ values }) => values);
  await app.until("what was written since, with the thread", () =>
    saved().some(({ key, value }) => key.startsWith("draft/thread") && value?.includes("And oil the block") === true),
  );
  await app.open("Splice the rope");
  await app.until("it in the field", () => app.written() === "And oil the block");
});
