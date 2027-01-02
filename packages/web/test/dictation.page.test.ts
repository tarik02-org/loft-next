import { allHere, oneHere, openApp } from "./app.ts";
import { Refused } from "./standInServer.ts";

import { NoMicrophone } from "@loft/client/connection/place";
import type { Place, SentAnswer, Voice } from "@loft/client/connection/place";
import { Rejected } from "@loft/domain/error";
import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import type { ModelOrder } from "@loft/domain/Profile";
import { NOTHING } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { NotWritten } from "@loft/domain/speech";
import type { SpeechModel } from "@loft/domain/speechModels";
import * as UrlPath from "@loft/utils/UrlPath";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { beforeEach, expect, it, vi } from "vite-plus/test";

/** What the microphone does: none is in a test. */
const heard: { isOn: boolean; refusal: string | undefined } = { isOn: false, refusal: undefined };
const listen: Voice["listen"] = Effect.gen(function* () {
  if (heard.refusal !== undefined) {
    return yield* new NoMicrophone({ message: heard.refusal });
  }
  const parts = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      heard.isOn = true;
    }),
    () =>
      Effect.sync(() => {
        heard.isOn = false;
      }),
  );
  yield* Queue.offer(parts, new Uint8Array([1, 2]));
  return {
    mimeType: "audio/webm;codecs=opus",
    parts: Stream.fromQueue(parts),
    stop: Effect.asVoid(Queue.end(parts)),
    loudness: () => 0.5,
  };
});
vi.mock("../src/connection/voice.ts", async (original) => ({
  voice: {
    ...(await original<{ readonly voice: Voice }>()).voice,
    listen,
    alone: () => Effect.succeed(true),
    recordings: KeyValueStore.layerMemory,
  },
}));
const KEPT = { _tag: "Kept", id: "speech" } as const;
const uploads: { end: SentAnswer } = { end: KEPT };
const resumable: Place["resumable"] = () =>
  Effect.succeed({ send: () => Effect.sync(() => uploads.end), forget: Effect.void });
vi.mock("../src/connection/resumable.ts", () => ({ resumable }));

const ASTRA = ModelId.make("cpa/gpt-6.3-astra");
let settings: Settings = {};
let hearing: ReadonlyArray<SpeechModel> = [
  { id: ASTRA, name: "GPT-6.3 Astra", vendor: "GPT", provider: "cpa", hears: true, price: null },
  { id: ModelId.make("lb/other"), name: "Other", vendor: "GPT", provider: "lb", hears: false, price: null },
];
const NOTES: ModelOrder = {
  id: ProfileId.make("dictation"),
  name: "Dictation",
  _tag: "Order",
  asks: "speech",
  models: [ASTRA, ModelId.make("lb/other")],
};

const app = await openApp(
  [
    "Tides",
    "Beside",
    "Chosen",
    "Pressed",
    "Secret",
    "Older",
    "Dropped",
    "Failing",
    "Unchosen",
    "Later",
    "Refused",
    "Off",
    "Held",
    "Keys",
    "Taken",
    "Sent",
    "Unsent",
    "Refusing",
    "Command",
  ],
  (server) => {
    server.answer("profiles.list", () => [NOTES]);
    server.answer("settings.get", () => settings);
    server.answer("speech.models", () => hearing);
    server.answer("speech.write", () => ({ text: "rebase the branch.", model: ASTRA }));
  },
);
/** Has the settings be so, and waits until the page has them. */
const say = async (next: Settings) => {
  const before = app.server.asked("settings.get").length;
  settings = next;
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("the settings to be read", () => app.server.asked("settings.get").length > before);
  await new Promise(requestAnimationFrame);
};
beforeEach(() => {
  heard.refusal = undefined;
});

const asked = () => new URLSearchParams(window.location.search);
const begin = async (name: string) => {
  await app.open(name);
  await app.press("Dictate");
  await app.until("the microphone", () => heard.isOn);
};
/** In the thread that is shown, and the tab: what is not shown is kept as it was. */
const names = () =>
  allHere("[role=option]").flatMap((one) => (one.closest("[inert]") === null ? [one.textContent] : []));
const tabOfList = () => oneHere('[aria-label="What the model is for"] [aria-selected=true]');
const isThere = (label: string) => allHere(`[aria-label="${label}"]`).length > 0;

it("puts what was said at the caret, and sends nothing", async () => {
  await say({ speechModel: ASTRA });
  await app.open("Tides");
  await app.write("Then");
  await begin("Tides");
  await app.until("the bar", () => isThere("Write it down"));
  // What is still being said belongs to the message too.
  app.send();
  await app.press("Write it down");
  await app.until("the text", () => app.written() === "Then rebase the branch.");
  expect(heard.isOn).toBe(false);
  expect(app.server.asked("speech.write")).toMatchObject([
    { at: { _tag: "Thread", threadId: "Tides" }, before: "Then", attachmentId: "speech" },
  ]);
  expect(app.server.asked("threads.send")).toEqual([]);
  expect(isThere("Send")).toBe(true);
});

/** Presses the microphone as a finger or a mouse does, and answers with what ends that. */
const hold = async (name: string) => {
  await app.open(name);
  const button = await app.button("Dictate");
  const tell = (type: string) => {
    button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0 }));
  };
  tell("pointerdown");
  await app.until("the microphone", () => heard.isOn);
  return (how = "pointerup") => {
    tell(how);
    button.click();
  };
};
/** Longer than a tap. */
const pause = () => app.sees("0:01");
const letGoOfKeys = () => window.dispatchEvent(new KeyboardEvent("keyup", { key: "L" }));

it("writes down what was said while the button was held, and goes on after a tap", async () => {
  await say({ speechModel: ASTRA });
  const letGo = await hold("Held");
  expect(isThere("Write it down")).toBe(false);
  expect(isThere("Send as audio")).toBe(false);
  await pause();
  letGo();
  await app.until("the text", () => app.written() === "rebase the branch.");
  expect(heard.isOn).toBe(false);
  await app.until("the button", () => isThere("Dictate"));
  const tap = await hold("Held");
  tap();
  await app.until("the bar", () => isThere("Write it down"));
  expect(heard.isOn).toBe(true);
  await app.press("Delete the recording");
  await app.until("the microphone to be off", () => !heard.isOn);
});

it("ends what was said while the button was held also where the phone takes the finger away", async () => {
  const letGo = await hold("Taken");
  await pause();
  letGo("pointercancel");
  await app.until("the text", () => app.written() === "rebase the branch.");
  expect(heard.isOn).toBe(false);
});

it("writes down what was said while the keys were held, and goes on after a tap on them", async () => {
  await app.open("Keys");
  const press = async () => {
    app.key("L", { code: "KeyL", ctrlKey: true, shiftKey: true });
    await app.until("the microphone", () => heard.isOn);
  };
  await press();
  await app.until("the bar", () => isThere("Write it down"));
  letGoOfKeys();
  await pause();
  letGoOfKeys();
  expect(heard.isOn).toBe(true);
  app.key("L", { code: "KeyL", ctrlKey: true, shiftKey: true });
  await app.until("the text", () => app.written() === "rebase the branch.");
  await app.until("the button", () => isThere("Dictate"));
  await press();
  await pause();
  letGoOfKeys();
  await app.until("the second text", () => app.written() === "rebase the branch. rebase the branch.");
  await app.until("the button", () => isThere("Dictate"));
  await press();
  await pause();
  // The keys are let go in another window.
  window.dispatchEvent(new Event("blur"));
  await app.until("the microphone to be off", () => !heard.isOn);
});

const editor = () => {
  const element: TiptapEditorHTMLElement | undefined = allHere("main [contenteditable=true]")[0];
  if (element?.editor === undefined) {
    throw new Error("The field is not there");
  }
  return element.editor;
};
const tiles = () => allHere("main [aria-label=Attached] li").length;
const chips = () => allHere("main [contenteditable=true] .react-renderer").length;
/** A message that says "See", and a picture right behind it with nothing after. Answers with where the picture is. */
const withPicture = async (name: string) => {
  await app.open(name);
  await app.write("See");
  app.pasteFiles([new File(["x"], "a.png", { type: "image/png" })]);
  await app.until("the picture", () => chips() === 1 && tiles() === 1);
  editor().view.dispatch(editor().state.tr.delete(6, 7));
  return 5;
};
const speak = async (name: string) => {
  const before = app.written();
  await begin(name);
  await app.press("Write it down");
  await app.until("the text", () => app.written() !== before);
  return { text: app.written(), chips: chips(), tiles: tiles() };
};

it("keeps a space between what was said and a picture in the text", async () => {
  const at = await withPicture("Beside");
  editor().commands.setTextSelection(at + 1);
  expect(await speak("Beside")).toEqual({ text: "See a.png rebase the branch.", chips: 1, tiles: 1 });
  editor().commands.setTextSelection(at);
  expect(await speak("Beside")).toEqual({
    text: "See rebase the branch. a.png rebase the branch.",
    chips: 1,
    tiles: 1,
  });
});

it("puts what was said behind a picture that is chosen, and not in its place", async () => {
  editor().commands.setNodeSelection(await withPicture("Chosen"));
  expect(await speak("Chosen")).toEqual({ text: "See a.png rebase the branch.", chips: 1, tiles: 1 });
});

it("drops it with Escape also where something beside the field was pressed last, and stops no agent", async () => {
  await app.open("Pressed");
  app.takeAll("Pressed");
  await app.button("Stop");
  await begin("Pressed");
  document.querySelector<HTMLElement>("aside a")?.focus();
  expect(app.key("Escape", { code: "Escape" })).toBe(true);
  await app.until("the microphone to be off", () => !heard.isOn);
  expect(app.server.asked("threads.stop")).toEqual([]);
});

it("tells nobody the end of a secret whose beginning is too far from the caret to go along", async () => {
  const secret = `ghp_${"a1B2c3D4".repeat(5).slice(0, 36)}`;
  await app.open("Secret");
  await app.write(`${secret} ${"x".repeat(280)}`);
  await begin("Secret");
  await app.until("the bar", () => isThere("Write it down"));
  await app.press("Write it down");
  await app.until("the text", () => app.written().includes("rebase the branch."));
  const { before } = app.server.asked("speech.write").at(-1) ?? {};
  expect(before).toMatch(/x{280}$/);
  expect(before).not.toContain("D4");
});

it("shows whoever speaks that they do, also while an older recording is written down", async () => {
  let isAway = true;
  app.server.refuse("speech.write", new NotWritten({ reason: "Failed", detail: "cpa is away" }), () => isAway);
  await begin("Older");
  await app.press("Write it down");
  await app.sees("cpa is away");
  await begin("Older");
  await app.until("the bar", () => isThere("Write it down"));
  app.server.withhold("speech.write");
  isAway = false;
  await app.press("Try again");
  await app.misses("cpa is away");
  expect(isThere("Write it down")).toBe(true);
  await app.press("Write it down");
  await app.until("the microphone to be off", () => !heard.isOn);
  app.server.giveNow("speech.write");
});

it("drops it with Escape, which stops no agent, and brings it back", async () => {
  await app.open("Dropped");
  app.takeAll("Dropped");
  await app.button("Stop");
  await begin("Dropped");
  app.focusMessage();
  expect(app.key("Escape", { code: "Escape" })).toBe(true);
  await app.until("the microphone to be off", () => !heard.isOn);
  expect(app.server.asked("threads.stop")).toEqual([]);
  await app.until("a way back", () => document.body.textContent.includes("Recording deleted"));
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo")?.click();
  await app.sees("isn't written down yet");
  expect(app.written()).toBe("");
});

it("goes to the new thread that it was said for, by what the project says that this is to be in", async () => {
  await say({ speechModel: ASTRA });
  const count = app.server.asked("speech.write").length;
  app.server.withhold("speech.write");
  await app.open("Tides");
  window.history.pushState(null, "", UrlPath.make`/?project=${"project of Tides"}`);
  await app.until("the start page", () => oneHere("[data-start] [aria-label='New inside: Tides']") !== null);
  oneHere("[data-start] [aria-label=Dictate]")?.click();
  await app.until("the microphone", () => heard.isOn);
  await app.until("the bar", () => isThere("Write it down"));
  oneHere("[data-start] [aria-label='Write it down']")?.click();
  await app.until("the server to be asked", () => app.server.asked("speech.write").length > count);
  expect(app.server.asked("speech.write").at(-1)?.at).toEqual({ _tag: "Project", projectId: "project of Tides" });
  const first = window.location.search;
  await app.pressNew();
  await app.until("another start page", () => window.location.search !== first && isThere("Dictate"));
  app.server.giveNow("speech.write");
  await app.until("its text in the first one", () => app.besides("rebase the branch.Draft") !== undefined);
  expect(app.written()).toBe("");
});

/** Whether the address names a draft, and not only that there is one. */
const isNamed = () => !["true", null].includes(asked().get("draft"));

it("keeps to the draft of a tab from the first moment, so that a reload finds the recording", async () => {
  window.history.pushState(null, "", UrlPath.make`/projects/${"project of Tides"}?draft=true`);
  await app.until("the new thread", () => app.tabs().includes("New thread") && isThere("Dictate"));
  expect(isNamed()).toBe(false);
  await app.press("Dictate");
  await app.until("the microphone", () => heard.isOn);
  await app.until("the draft in the address", isNamed);
  await app.press("Delete the recording");
});

it("keeps what a service could not write down, for another try with another model", async () => {
  app.server.answer("speech.write", ({ model }) => ({
    text: "at last",
    model: typeof model === "string" ? model : ASTRA,
  }));
  const detail = "cpa refused it with status 500";
  app.server.refuse("speech.write", new NotWritten({ reason: "Failed", detail }), ({ model }) => model === ASTRA);
  await begin("Failing");
  await app.press("Write it down");
  await app.sees("cpa refused it with status 500");
  await app.press("Another model");
  await app.press("Other from lb");
  await app.until("the text", () => app.written() === "at last");
  await app.misses("cpa refused it");
  expect(app.server.asked("speech.write").map(({ model }) => model)).toContain("lb/other");
});

it("sends what was said with what is written, and says in the thread how it stands with the words", async () => {
  app.server.answer("threads.send", app.take);
  app.server.answer("threads.writeAgain", () => undefined);
  await app.open("Sent");
  await app.write("Then");
  await begin("Sent");
  await app.press("Send as audio");
  await app.sees("Writing it down");
  expect(heard.isOn).toBe(false);
  expect(app.written()).toBe("");
  expect(isThere("Play")).toBe(true);
  expect(app.server.asked("threads.send").at(-1)?.message).toMatchObject({
    text: "Then",
    recording: { attachmentId: "speech" },
  });
  app.unwritten("Sent", { _tag: "Failed", detail: "cpa is overloaded" });
  await app.sees("cpa is overloaded");
  await app.misses("Writing it down");
  await app.press("Another model");
  await app.press("Other from lb");
  await app.until("another try", () => app.server.asked("threads.writeAgain").length === 1);
  expect(app.server.asked("threads.writeAgain")).toMatchObject([{ threadId: "Sent", model: "lb/other" }]);
  await app.press("Take back");
  await app.until("the text in the field again", () => app.written() === "Then");
  expect(isThere("Play")).toBe(false);
});

it("keeps what could not be sent, with what is written", async () => {
  uploads.end = { _tag: "Refused", status: 507, says: "The disk is full" };
  await app.open("Unsent");
  await app.write("Then");
  await begin("Unsent");
  await app.press("Send as audio");
  await app.sees("Couldn't send what you said");
  await app.sees("The disk is full");
  expect(app.written()).toBe("Then");
  uploads.end = KEPT;
  await app.press("Try again");
  await app.sees("Writing it down");
  await app.misses("Couldn't send what you said");
  expect(app.server.asked("threads.send").at(-1)?.message).toMatchObject({ text: "Then" });
});

it("has the recording again where the server refuses the message", async () => {
  app.server.answer("threads.send", () => {
    throw new Refused(new Rejected({ reason: { _tag: "Invalid" }, detail: "It is turned off" }));
  });
  await app.open("Refusing");
  await app.write("Then");
  await begin("Refusing");
  await app.press("Send as audio");
  await app.sees("It is turned off");
  await app.sees("isn't written down yet");
  expect(app.written()).toBe("Then");
  app.server.answer("threads.send", app.take);
  await app.press("Send as audio");
  await app.sees("Writing it down");
  expect(app.server.asked("threads.send").at(-1)?.message).toMatchObject({ recording: { attachmentId: "speech" } });
});

it("offers to send no command with what is said, as no agent is to read it", async () => {
  await app.open("Command");
  await app.write("/fork look into this");
  await begin("Command");
  expect(isThere("Write it down")).toBe(true);
  expect(isThere("Send as audio")).toBe(false);
  await app.press("Delete the recording");
});

it("leads to what there is to choose where no model is chosen, and takes what is chosen from then on", async () => {
  await say({});
  await app.open("Unchosen");
  await app.press("Dictate");
  await app.until("the profile", () => names().some((one) => one.startsWith("Dictation")));
  allHere("[role=option]")
    .find(({ textContent }) => textContent.startsWith("Dictation"))
    ?.click();
  await app.until("the choice to be kept", () => app.server.asked("threads.update").length > 0);
  expect(heard.isOn).toBe(false);
  const speechModel = { profile: NOTES.id };
  expect(app.server.asked("threads.update").at(-1)).toMatchObject({ threadId: "Unchosen", speechModel });
  await begin("Later");
  expect(app.server.asked("threads.update").at(-1)).toMatchObject({ threadId: "Later", speechModel });
  await app.press("Delete the recording");
});

it("opens its list by the right button, beside that of the models for the thread", async () => {
  await say({ speechModel: ASTRA });
  await app.open("Pressed");
  await app.button("Dictate");
  oneHere("[aria-label=Dictate]")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await app.until("those that write down speech", () => names().length === 3);
  expect(names()[0]).toContain("GPT-6.3 Astra, then Other");
  expect(tabOfList()?.textContent).toBe("Transcribe");
  tabOfList()?.focus();
  app.key("ArrowLeft");
  await app.until("those for the thread", () => names().some((one) => one.includes("Echo")));
  expect(tabOfList()?.textContent).toBe("Chat");
  app.key("Escape");
});

it("says why the microphone does not come on", async () => {
  await say({ speechModel: ASTRA });
  heard.refusal = "Loft may not use the microphone";
  await app.open("Refused");
  await app.press("Dictate");
  await app.until("why not", () => document.body.textContent.includes("Loft may not use the microphone"));
  expect(isThere("Write it down")).toBe(false);
});

it("is not there where the person wants none, or no model hears", async () => {
  await say({ speechModel: NOTHING });
  await app.open("Off");
  await app.until("the field without it", () => !isThere("Dictate"));
  expect(isThere("Send")).toBe(true);
  await say({ speechModel: ASTRA });
  await app.until("it", () => isThere("Dictate"));
  hearing = [];
  app.server.tell("changes.watch", [["models"]]);
  await app.until("the field without it", () => !isThere("Dictate"));
});
