import * as BrowserKeyValueStore from "@effect/platform-browser/BrowserKeyValueStore";
import * as IndexedDb from "@effect/platform-browser/IndexedDb";
import { NoMicrophone } from "@loft/client/connection/place";
import type { Listening, Voice } from "@loft/client/connection/place";
import { idle } from "@loft/ui/later";
import type * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { alone } from "#/connection/alone.ts";
import { host } from "#/host/here.ts";

/** What services take, the smallest first. Safari has only the second in older versions. */
const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
/** Enough for speech, and a tenth of what a browser takes otherwise. */
const BITS_PER_SECOND = 32_000;
/** So much of it is lost at most if the page is gone. */
const PART_MS = 1000;
/** A microphone is behind the person, and one without a cable more so. */
const LAST_WORDS = Duration.millis(300);
/** However busy the page is, the microphone is not on for longer than this after they have ended it. */
const LONGEST_AFTER = Duration.seconds(3);

const whyNot = (cause: unknown): NoMicrophone => {
  switch (cause instanceof DOMException ? cause.name : "") {
    case "NotAllowedError":
    case "SecurityError":
      return new NoMicrophone({
        message:
          host.askForServer === undefined
            ? "Loft may not use the microphone. Allow it for this page in your browser, and try again"
            : "Loft may not use the microphone. Allow it for Loft in your system's privacy settings, and try again",
      });
    case "NotFoundError":
      return new NoMicrophone({ message: "No microphone was found" });
    case "NotReadableError":
      return new NoMicrophone({ message: "Couldn't turn on the microphone. Another app may be using it" });
    default:
      return new NoMicrophone({ message: "Couldn't turn on the microphone" });
  }
};
const NO_HTTPS = new NoMicrophone({
  message: "The microphone needs HTTPS. Open Loft at an address that begins with https://, or at localhost",
});

const letGo = (heard: MediaStream) => {
  heard.getTracks().forEach((track) => {
    track.stop();
  });
};
const open = Effect.suspend(() => {
  const answer = navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return Effect.tryPromise({ try: () => answer, catch: whyNot }).pipe(
    // Somebody may give leave only after nobody wants it any more.
    Effect.onInterrupt(() => Effect.tryPromise(() => answer).pipe(Effect.map(letGo), Effect.ignore, Effect.forkDetach)),
  );
});

/** How loud it is, as somebody hears that: twice as loud is far more than twice as much. */
const loudnessOf = Effect.fnUntraced(function* (heard: MediaStream) {
  const context = yield* Effect.acquireRelease(
    Effect.sync(() => new AudioContext()),
    (made) => Effect.promise(() => made.close()),
  );
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(heard).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
    return Math.min(1, Math.sqrt(Math.sqrt(power)) * 1.4);
  };
});

const listen = Effect.gen(function* () {
  // Browsers have none in a page without TLS.
  if (!window.isSecureContext || !("mediaDevices" in navigator)) {
    return yield* NO_HTTPS;
  }
  const heard = yield* Effect.acquireRelease(open, (one) => Effect.sync(() => letGo(one)), { interruptible: true });
  const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(heard, {
    audioBitsPerSecond: BITS_PER_SECOND,
    ...(mimeType === undefined ? {} : { mimeType }),
  });
  const parts = yield* Queue.unbounded<Blob, Cause.Done>();
  recorder.addEventListener("dataavailable", ({ data }) => {
    if (data.size > 0) {
      Queue.offerUnsafe(parts, data);
    }
  });
  // It stops by itself where the microphone is taken away, and then too says first what it has.
  recorder.addEventListener("stop", () => {
    Queue.endUnsafe(parts);
  });
  const halt = Effect.sync(() => {
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
  });
  yield* Effect.addFinalizer(() => halt);
  recorder.start(PART_MS);
  return {
    mimeType: recorder.mimeType,
    parts: Stream.fromQueue(parts).pipe(
      Stream.mapEffect((data) => Effect.promise(() => data.arrayBuffer())),
      Stream.map((buffer) => new Uint8Array(buffer)),
    ),
    // What the page has not taken in yet is lost once the recorder stops, and a busy one may be seconds behind.
    stop: Effect.sleep(LAST_WORDS).pipe(
      Effect.andThen(idle),
      Effect.timeoutOption(LONGEST_AFTER),
      Effect.andThen(halt),
    ),
    loudness: yield* loudnessOf(heard),
  } satisfies Listening;
});

export const voice: Voice = {
  listen,
  fileOf: (parts, { name, type, at }) =>
    new File(
      parts.map((part) => new Uint8Array(part)),
      name,
      { type, lastModified: at },
    ),
  // Where there are no locks there is no microphone either.
  alone: (name) => Effect.map(alone(name), (isAlone) => isAlone !== false),
  recordings: Layer.provide(
    BrowserKeyValueStore.layerIndexedDb({ database: "loft-recordings" }),
    IndexedDb.layerWindow,
  ),
};
