import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { beforeEach, vi } from "vite-plus/test";
import { expect, it } from "@effect/vitest";

import { voice } from "../src/connection/voice.ts";

/** What a page has to do before it comes to rest, one after the other, as sounds from the microphone are too. */
const page = { isBusy: false, waiting: Array<() => void>() };
const track = { isOn: false, stop: () => void (track.isOn = false) };
/** What the page has taken in of the microphone while that is recorded. */
const taken: Array<number> = [];
let isRecorded = false;
const takes = (sound: number) => {
  if (isRecorded) {
    taken.push(sound);
  }
};

/** As browsers have it: at the end it says only what the page has taken in until then. */
class Recorder extends EventTarget {
  static readonly isTypeSupported = () => true;
  readonly mimeType = "audio/webm;codecs=opus";
  get state() {
    return isRecorded ? "recording" : "inactive";
  }
  start() {
    isRecorded = true;
  }
  stop() {
    isRecorded = false;
    this.dispatchEvent(
      Object.assign(new Event("dataavailable"), { data: new Blob([new Uint8Array(taken.splice(0))]) }),
    );
    this.dispatchEvent(new Event("stop"));
  }
}
class Sounds {
  readonly createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined });
  readonly createMediaStreamSource = () => ({ connect: () => undefined });
  readonly close = () => Promise.resolve();
}

vi.stubGlobal("isSecureContext", true);
vi.stubGlobal("MediaRecorder", Recorder);
vi.stubGlobal("AudioContext", Sounds);
vi.stubGlobal("cancelIdleCallback", () => undefined);
vi.stubGlobal("requestIdleCallback", (act: () => void) => {
  if (page.isBusy) {
    page.waiting.push(act);
  } else {
    act();
  }
  return 1;
});
Object.defineProperty(navigator, "mediaDevices", {
  configurable: true,
  value: {
    getUserMedia: () => {
      track.isOn = true;
      return Promise.resolve({ getTracks: () => [track] });
    },
  },
});

beforeEach(() => {
  page.isBusy = false;
  page.waiting = [];
});
/** The page comes to what waited for it. */
const rests = () => {
  page.waiting.splice(0).forEach((act) => {
    act();
  });
};

/** Somebody speaks, and ends it; `then` is what comes of the microphone and the page after that. */
const speak = (then: Effect.Effect<void>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { parts, stop } = yield* voice.listen;
      const recorded = yield* Effect.forkChild(Stream.runCollect(parts));
      takes(1);
      yield* Effect.forkChild(stop, { startImmediately: true });
      yield* then;
      return (yield* Fiber.join(recorded)).flatMap((bytes) => Array.from(bytes));
    }),
  );

it.effect("has the last words, which come from the microphone a moment after somebody has ended it", () =>
  Effect.gen(function* () {
    const recorded = yield* speak(
      Effect.gen(function* () {
        yield* TestClock.adjust("150 millis");
        takes(2);
        yield* TestClock.adjust("150 millis");
      }),
    );
    expect(recorded).toEqual([1, 2]);
    expect(track.isOn).toBe(false);
  }),
);

it.effect("waits for a busy page to take in what was said, and then lets go of the microphone", () =>
  Effect.gen(function* () {
    page.isBusy = true;
    const recorded = yield* speak(
      Effect.gen(function* () {
        yield* TestClock.adjust("2 seconds");
        takes(2);
        rests();
      }),
    );
    expect(recorded).toEqual([1, 2]);
    expect(track.isOn).toBe(false);
  }),
);

it.effect("lets go of the microphone also where the page never comes to rest", () =>
  Effect.gen(function* () {
    page.isBusy = true;
    expect(yield* speak(TestClock.adjust("3 seconds"))).toEqual([1]);
    expect(track.isOn).toBe(false);
  }),
);
