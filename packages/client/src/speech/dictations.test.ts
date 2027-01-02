import { AttachmentId } from "@loft/domain/Attachment";
import { linesOf } from "@loft/domain/documentOf";
import { ModelId } from "@loft/domain/Model";
import { NotWritten } from "@loft/domain/speech";
import { waitUntil } from "@loft/domain/testing/waiting";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { ThreadId } from "@loft/domain/Thread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import type * as Cause from "effect/Cause";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { NoMicrophone } from "#/connection/place.ts";
import type { Device, Voice } from "#/connection/place.ts";
import { UploadFailed } from "#/connection/uploading.ts";
import { changeMessage, NOTHING } from "#/message/messageDraft.ts";
import type { Telling } from "#/message/telling.ts";
import { makeDictations, Unheard } from "#/speech/dictations.ts";
import type { Said, Taken } from "#/speech/dictations.ts";
import { makeRecordings } from "#/speech/recordings.ts";
import type { Spoken } from "#/speech/recordings.ts";
import { draftStore } from "#/testing/draftStore.ts";
import { makeDevice, placeOf } from "#/testing/place.ts";

const THREAD = ThreadId.make("tides");
const SPOKEN: Spoken = { at: { _tag: "Thread", threadId: THREAD }, before: "Then" };
const DRAFT = "thread tides";

/** What a browser keeps while its pages come and go. */
const makeBrowser = Effect.gen(function* () {
  const kept = Context.get(yield* Layer.build(KeyValueStore.layerMemory), KeyValueStore.KeyValueStore);
  return { device: makeDevice(), kept, names: new Set<string>(), store: draftStore() };
});
type Browser = Effect.Success<typeof makeBrowser>;

type Wish = Parameters<Parameters<typeof makeDictations>[0]["write"]>[0];

/** A page with a microphone into which the test speaks, and a server that answers as it says. */
const openPage = ({ device, kept, names, store }: Browser) => {
  const wishes: Array<Wish> = [];
  const uploads: Array<number> = [];
  const problems: Array<string> = [];
  const actions: Array<() => void> = [];
  const said = Queue.unbounded<Uint8Array, Cause.Done>().pipe(Effect.runSync);
  const page = {
    wishes,
    uploads,
    problems,
    actions,
    isOn: false,
    refuses: undefined as NoMicrophone | undefined,
    /** Whether the person gives leave. */
    asking: Effect.void,
    uploading: Effect.void as Effect.Effect<void, UploadFailed>,
    answer: (_wish: Wish): Effect.Effect<{ readonly text: string }, NotWritten | Unheard> =>
      Effect.succeed({ text: "rebase it" }),
    /** What the field that is on the page got. */
    field: undefined as Array<string> | undefined,
  };
  const voice: Voice = {
    ...placeOf().voice,
    listen: Effect.gen(function* () {
      if (page.refuses !== undefined) {
        return yield* page.refuses;
      }
      yield* page.asking;
      page.isOn = true;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          page.isOn = false;
        }),
      );
      return {
        mimeType: "audio/webm;codecs=opus",
        parts: Stream.fromQueue(said),
        stop: Effect.asVoid(Queue.end(said)),
        loudness: () => 0,
      };
    }),
    alone: (name) =>
      Effect.acquireRelease(
        Effect.sync(() => !names.has(name) && names.add(name).size > 0),
        (isAlone) => Effect.sync(() => isAlone && names.delete(name)),
      ),
    recordings: Layer.succeed(KeyValueStore.KeyValueStore, kept),
  };
  const recordings = Effect.runSync(Effect.cached(makeRecordings(device, voice.recordings)));
  const dictations = makeDictations({
    voice: Effect.succeed(voice),
    recordings,
    upload: ({ name, size }) =>
      Effect.map(page.uploading, () => {
        uploads.push(size);
        return { id: AttachmentId.make(`file-${uploads.length}`), name, mimeType: "audio/webm", size };
      }),
    write: (wish) =>
      Effect.suspend(() => {
        wishes.push(wish);
        return page.answer(wish);
      }),
    newId: () => crypto.randomUUID(),
  });
  const tell: Telling = {
    done: (_says, action) => action && actions.push(action.onAct),
    failed: () => undefined,
    problem: (says) => problems.push(says),
  };
  const place = { store, name: DRAFT };
  const key = DRAFT;
  const phase = () => dictations.store.getState()[0]?.phase._tag;
  return {
    page,
    dictations,
    place,
    key,
    phase,
    begin: () => {
      dictations.begin({ key, place, spoken: () => SPOKEN, insert: () => undefined }, tell);
    },
    says: (...bytes: ReadonlyArray<number>) => Queue.offer(said, new Uint8Array(bytes)),
    comesTo: (wanted: ReturnType<typeof phase>) =>
      Effect.sync(phase).pipe(waitUntil(`the phase ${wanted}`, (now) => now === wanted)),
    id: () => dictations.store.getState()[0]?.id ?? "",
    drop: () => {
      dictations.drop(dictations.store.getState()[0]?.id ?? "", tell);
    },
    text: () => {
      const { document } = changeMessage(place, (draft) => draft);
      return document === null ? undefined : toMarkdown(document);
    },
  };
};
const recordingsOn = (device: Device) => device.keys().length;

/** Somebody has spoken, and what they said is kept. */
const speak = Effect.fnUntraced(function* (on: ReturnType<typeof openPage>, device: Device) {
  on.begin();
  yield* on.comesTo("Listening");
  yield* on.says(1, 2, 3);
  yield* Effect.sync(() => device.keys().map((key) => device.get(key) ?? "")).pipe(
    waitUntil("the part to be kept", ([one = ""]) => one.includes('"parts":1')),
  );
});

it.live("puts what was said into the field once it is ended, lets go of the microphone, and keeps nothing of it", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    const got: Array<string> = [];
    one.dictations.addField({
      key: DRAFT,
      place: one.place,
      spoken: () => SPOKEN,
      insert: (text) => got.push(text),
    });
    yield* speak(one, browser.device);
    expect(one.page.isOn).toBe(true);
    yield* one.says(4);
    one.dictations.end(one.id());
    yield* one.comesTo(undefined);
    expect(got).toEqual(["rebase it"]);
    expect(one.page).toMatchObject({ isOn: false, uploads: [4], wishes: [{ ...SPOKEN, attachmentId: "file-1" }] });
    expect(recordingsOn(browser.device)).toBe(0);
    expect(browser.names.size).toBe(0);
  }),
);

it.live("leaves alone the field of another draft that is called the same, as each new thread's is", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    yield* speak(one, browser.device);
    const got: Array<string> = [];
    one.dictations.addField({
      key: "another new thread",
      place: { store: draftStore(), name: DRAFT },
      spoken: () => ({ at: { _tag: "Thread", threadId: ThreadId.make("elsewhere") }, before: "" }),
      insert: (text) => got.push(text),
    });
    one.dictations.end(one.id());
    yield* one.comesTo(undefined);
    expect(got).toEqual([]);
    expect(one.text()).toBe("rebase it");
    expect(one.page.wishes).toMatchObject([SPOKEN]);
  }),
);

it.live("records nobody who has left while they were asked for the microphone", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    const isAllowed = yield* Deferred.make<void>();
    one.page.asking = Deferred.await(isAllowed);
    one.begin();
    yield* one.comesTo("Opening");
    one.dictations.end(one.id());
    yield* one.comesTo(undefined);
    yield* Deferred.succeed(isAllowed, undefined);
    yield* Effect.yieldNow;
    expect(one.page.isOn).toBe(false);
    expect(browser.names.size).toBe(0);
  }),
);

it.live("puts it into the draft where the field is gone by then", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo(undefined);
    expect(one.text()).toBe("rebase it");
  }),
);

/** Takes what is written at the press, and sends it as the test says. */
const sender = ({ place }: Pick<ReturnType<typeof openPage>, "place">) => {
  const here = {
    sent: [] as Array<{ readonly text: string; readonly said: Said }>,
    isTaken: true,
    take: (): Taken => {
      const draft = changeMessage(place, (now) => now);
      changeMessage(place, () => NOTHING);
      return {
        draft,
        send: (said, onEnd) => {
          here.sent.push({ text: toMarkdown(draft.document ?? {}), said });
          onEnd(here.isTaken);
        },
      };
    },
  };
  return here;
};
const type = ({ place }: Pick<ReturnType<typeof openPage>, "place">, text: string) =>
  changeMessage(place, (draft) => ({ ...draft, document: { type: "doc", content: [...linesOf(text)] } }));

it.live("has what was said be a message with what was written at the press, and not with what came after", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    const { sent, take } = sender(one);
    const isUploaded = yield* Deferred.make<void, UploadFailed>();
    one.page.uploading = Deferred.await(isUploaded);
    yield* speak(one, browser.device);
    type(one, "Then");
    one.dictations.send(one.id(), take);
    one.dictations.send(one.id(), take);
    yield* one.comesTo("Sending");
    type(one, "Next");
    yield* Deferred.fail(isUploaded, new UploadFailed({ message: "No room" }));
    yield* one.comesTo("Failed");
    expect(sent).toEqual([]);
    expect(one.text()).toBe("Then\nNext");
    expect(recordingsOn(browser.device)).toBe(1);
    one.page.uploading = Effect.void;
    one.dictations.send(one.id(), take);
    yield* one.comesTo(undefined);
    expect(sent).toMatchObject([{ text: "Then\nNext", said: { file: { id: "file-1", name: "speech.weba" } } }]);
    expect(one.text()).toBeUndefined();
    expect(one.page.wishes).toEqual([]);
    yield* Effect.sync(() => recordingsOn(browser.device)).pipe(waitUntil("nothing kept", (count) => count === 0));
  }),
);

it.live("has the recording and the text again where the server refused the message", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    const here = sender(one);
    here.isTaken = false;
    yield* speak(one, browser.device);
    type(one, "Then");
    one.dictations.send(one.id(), here.take);
    yield* one.comesTo("Left");
    expect(one.text()).toBe("Then");
    here.isTaken = true;
    one.dictations.send(one.id(), here.take);
    yield* one.comesTo(undefined);
    expect(here.sent).toMatchObject([
      { text: "Then", said: { file: { name: "speech.weba" } } },
      { text: "Then", said: { file: { name: "speech.weba" } } },
    ]);
  }),
);

it.live("has both again after a reload on the way", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.uploading = Effect.never;
    yield* speak(one, browser.device);
    type(one, "Then");
    one.dictations.send(one.id(), sender(one).take);
    yield* one.comesTo("Sending");
    expect(one.text()).toBeUndefined();
    yield* Effect.sync(() => browser.device.keys().map((key) => browser.device.get(key) ?? "")).pipe(
      waitUntil("the text to be kept", ([kept = ""]) => kept.includes("Then")),
    );

    browser.names.clear();
    const next = openPage(browser);
    yield* next.dictations.find(next);
    expect(next.phase()).toBe("Left");
    expect(next.text()).toBe("Then");
  }),
);

it.live("keeps the recording where the service fails, and asks another model without sending it anew", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = () => new NotWritten({ reason: "Failed", detail: "cpa refused it" });
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo("Failed");
    expect(one.dictations.store.getState()[0]?.phase).toMatchObject({ detail: "cpa refused it" });
    expect(recordingsOn(browser.device)).toBe(1);
    one.page.answer = () => Effect.succeed({ text: "rebase it" });
    one.dictations.again(one.id(), SPOKEN, ModelId.make("lb/other"));
    yield* one.comesTo(undefined);
    expect(one.page.uploads).toHaveLength(1);
    const [first, second] = one.page.wishes;
    expect(second).toMatchObject({ model: "lb/other", attachmentId: "file-1" });
    expect(second?.newId).not.toBe(first?.newId);
  }),
);

it.live("asks by the same ID where nobody knows what became of it, so that nobody pays twice", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = () => new Unheard();
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo("Failed");
    one.dictations.again(one.id(), SPOKEN);
    yield* one.comesTo("Failed");
    yield* Effect.sync(() => one.page.wishes.length).pipe(waitUntil("another try", (count) => count === 2));
    expect(new Set(one.page.wishes.map(({ newId }) => newId)).size).toBe(1);
  }),
);

it.live("asks another model anew where nobody knows what became of the one before, also after a reload", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = () => new Unheard();
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo("Failed");
    one.dictations.again(one.id(), SPOKEN, ModelId.make("lb/other"));
    yield* Effect.sync(() => one.page.wishes.length).pipe(waitUntil("another try", (count) => count === 2));
    const [first, second] = one.page.wishes;
    expect(second?.newId).not.toBe(first?.newId);

    browser.names.clear();
    const next = openPage(browser);
    yield* next.dictations.find(next);
    yield* next.comesTo(undefined);
    expect(next.page.wishes).toEqual([second]);
  }),
);

it.live("asks nobody again by itself after a reload where the service has refused it", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = () => new NotWritten({ reason: "Failed", detail: "It heard no words" });
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo("Failed");

    browser.names.clear();
    const next = openPage(browser);
    yield* next.dictations.find(next);
    expect(next.phase()).toBe("Left");
    expect(next.page.wishes).toEqual([]);
  }),
);

it.live("sends it anew once where the server has it no longer", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = ({ attachmentId }) =>
      attachmentId === "file-1"
        ? new NotWritten({ reason: "Gone", detail: "It is gone" })
        : Effect.succeed({ text: "rebase it" });
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* one.comesTo(undefined);
    expect(one.page.uploads).toEqual([3, 3]);
    expect(one.text()).toBe("rebase it");
  }),
);

it.live("goes on after a reload with what was waited for, and asks about what was still being said", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.answer = () => Effect.never;
    yield* speak(one, browser.device);
    one.dictations.end(one.id());
    yield* Effect.sync(() => one.page.wishes.length).pipe(waitUntil("the server to be asked", (count) => count === 1));
    // Another page at the same time leaves it alone.
    const beside = openPage(browser);
    yield* beside.dictations.find(beside);
    expect(beside.phase()).toBeUndefined();

    browser.names.clear();
    const next = openPage(browser);
    yield* next.dictations.find(next);
    yield* next.comesTo(undefined);
    expect(next.page.wishes[0]).toEqual(one.page.wishes[0]);
    expect(next.page.uploads).toEqual([]);
    expect(next.text()).toBe("rebase it");

    yield* speak(next, browser.device);
    browser.names.clear();
    const last = openPage(browser);
    yield* last.dictations.find(last);
    expect(last.phase()).toBe("Left");
    last.dictations.again(last.id(), SPOKEN);
    yield* last.comesTo(undefined);
    expect(last.page.uploads).toEqual([3]);
  }),
);

it.live("deletes one that nobody wants, unless they think better of it", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    yield* speak(one, browser.device);
    one.drop();
    expect(one.phase()).toBeUndefined();
    yield* Effect.sync(() => one.page.actions.length).pipe(waitUntil("a way back", (count) => count === 1));
    expect(one.page.isOn).toBe(false);
    // A page that comes now finds nothing.
    browser.names.clear();
    const next = openPage(browser);
    yield* next.dictations.find(next);
    expect(next.phase()).toBeUndefined();
    expect(one.page.wishes).toEqual([]);
  }),
);

it.live("brings one back that was deleted by mistake", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    yield* speak(one, browser.device);
    one.drop();
    yield* Effect.sync(() => one.page.actions.length).pipe(waitUntil("a way back", (count) => count === 1));
    one.page.actions[0]?.();
    expect(one.phase()).toBe("Left");
    one.dictations.again(one.id(), SPOKEN);
    yield* one.comesTo(undefined);
    expect(one.text()).toBe("rebase it");
  }),
);

it.live("says why there is no microphone, and keeps nothing", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    one.page.refuses = new NoMicrophone({ message: "No microphone was found" });
    one.begin();
    yield* Effect.sync(() => one.page.problems).pipe(waitUntil("why not", (all) => all.length === 1));
    yield* one.comesTo(undefined);
    expect(one.page.problems).toEqual(["No microphone was found"]);
    expect(recordingsOn(browser.device)).toBe(0);
  }),
);

it.live("does not begin twice, and keeps it where it could not be sent", () =>
  Effect.gen(function* () {
    const browser = yield* makeBrowser;
    const one = openPage(browser);
    const isSent = yield* Deferred.make<void, UploadFailed>();
    one.page.uploading = Deferred.await(isSent);
    yield* speak(one, browser.device);
    one.begin();
    expect(one.dictations.store.getState()).toHaveLength(1);
    one.dictations.end(one.id());
    yield* one.comesTo("Writing");
    expect(one.dictations.isBusy()).toBe(true);
    yield* Deferred.fail(isSent, new UploadFailed({ message: "No room" }));
    yield* one.comesTo("Failed");
    expect(recordingsOn(browser.device)).toBe(1);
  }),
);
