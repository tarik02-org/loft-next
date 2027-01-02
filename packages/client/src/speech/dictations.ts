import type { Attachment } from "@loft/domain/Attachment";
import { linesOf } from "@loft/domain/documentOf";
import type { ModelId } from "@loft/domain/Model";
import { LONGEST_RECORDING, NotWritten, keptEnding, recordingTypeIn } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { createStore } from "zustand";

import type { PickedFile, Voice } from "#/connection/place.ts";
import type { UploadFailed } from "#/connection/uploading.ts";
import { withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import type { DraftPlace } from "#/message/messageDraft.ts";
import type { Telling } from "#/message/telling.ts";
import type { Recording, Recordings, Spoken } from "#/speech/recordings.ts";

export type Phase =
  /** The microphone comes on, and the person may be asked for leave. */
  | { readonly _tag: "Opening" }
  | { readonly _tag: "Listening"; readonly since: number; readonly loudness: () => number }
  | { readonly _tag: "Writing" }
  /** It is on its way to the server, and is a message once it is there. */
  | { readonly _tag: "Sending" }
  | { readonly _tag: "Failed"; readonly detail: string; readonly wanted: "Writing" | "Sending" }
  /** A page before this one was gone while somebody spoke. */
  | { readonly _tag: "Left" };

export interface Dictation {
  readonly id: string;
  readonly draft: string;
  readonly seconds: number;
  readonly phase: Phase;
}

/** Whether the microphone is on for it, or comes on. */
export const isHeard = ({ phase: { _tag: tag } }: Dictation) => tag === "Opening" || tag === "Listening";
/** Whether something becomes of it by itself. */
export const goesOn = (one: Dictation) => isHeard(one) || one.phase._tag === "Writing" || one.phase._tag === "Sending";

/** The field that a draft is written in, for as long as it is on the page. */
export interface SpokenField {
  /** Tells its draft from all others. The name in `place` does not: each new thread has one that is called the same. */
  readonly key: string;
  readonly place: DraftPlace;
  /** For whom somebody speaks there now. */
  readonly spoken: () => Spoken;
  /** Puts a text where the caret is. */
  readonly insert: (text: string) => void;
}

/** What was written as somebody sent what they said. It has left the field, which is for the next message then. */
export interface Taken {
  readonly draft: MessageDraft;
  /** Sends it with what was said, and answers whether it was. It tells the person itself why not. */
  readonly send: (said: Said, onEnd: (isSent: boolean) => void) => void;
}

/** What somebody said, as the server has it. */
export interface Said {
  readonly file: Attachment;
  readonly seconds: number;
}

/** What is asked of the server to write one down. */
interface Wish extends Spoken {
  readonly newId: string;
  readonly attachmentId: Attachment["id"];
  readonly model?: ModelId;
  readonly at: SpeechPlace;
}

interface DictationOptions {
  readonly voice: Effect.Effect<Voice>;
  readonly recordings: Effect.Effect<Recordings>;
  readonly upload: (file: PickedFile) => Effect.Effect<Attachment, UploadFailed>;
  readonly write: (wish: Wish) => Effect.Effect<{ readonly text: string }, NotWritten | Unheard>;
  readonly newId: () => string;
}

/** The connection was gone before an answer came, so nobody knows what became of it. */
export class Unheard extends Schema.TaggedError<Unheard>()("Unheard", {}) {
  override get message(): string {
    return "Loft's server isn't responding";
  }
}

/** In which somebody can take back that they deleted one. */
const REGRET = Duration.seconds(10);

/** Below what is written, for a field that is not on the page. */
const withText = (draft: MessageDraft, text: string): MessageDraft => {
  const lines = linesOf(text);
  const before = draft.document?.["content"];
  return { ...draft, document: { type: "doc", content: [...(Array.isArray(before) ? before : []), ...lines] } };
};

interface Held {
  recording: Recording;
  readonly place: DraftPlace;
  /** Closed once nobody needs it any more. */
  readonly scope: Scope.Closeable;
  stop?: Effect.Effect<void>;
  running?: Fiber.Fiber<unknown, unknown>;
  /** What it is to be a message with. */
  taken?: Taken;
  isDropped: boolean;
}

/**
 * What somebody speaks on a page, from the microphone to the text in their draft. It goes on when they look at something
 * else, and nothing of it is sent by itself.
 */
export function makeDictations({ voice, recordings, upload, write, newId }: DictationOptions) {
  const store = createStore<ReadonlyArray<Dictation>>(() => []);
  const held = new Map<string, Held>();
  const fields = new Map<string, SpokenField>();

  const show = (id: string, to: Partial<Pick<Dictation, "phase" | "seconds">>) => {
    store.setState((all) => all.map((one) => (one.id === id ? { ...one, ...to } : one)), true);
  };
  const hide = (id: string) => {
    store.setState((all) => all.filter((one) => one.id !== id), true);
  };
  const change = Effect.fnUntraced(function* (one: Held, to: Partial<Recording>) {
    one.recording = { ...one.recording, ...to };
    yield* (yield* recordings).keep(one.recording);
  });
  const forget = Effect.fnUntraced(function* (one: Held) {
    const { id } = one.recording;
    hide(id);
    held.delete(id);
    yield* (yield* recordings).forget(one.recording);
    yield* Scope.close(one.scope, Exit.void);
  });

  /** What was written goes back before what somebody has written since. */
  const giveBack = Effect.fnUntraced(function* (one: Held) {
    const { written, ...recording } = one.recording;
    delete one.taken;
    if (written !== undefined) {
      changeMessage(one.place, (since) => withWritten(written, since));
      one.recording = recording;
      yield* change(one, {});
    }
  });
  const showAgain = ({ recording: { id, draft, seconds } }: Held) => {
    store.setState((all) => [...all, { id, draft, seconds, phase: { _tag: "Left" } }], true);
  };

  const insert = ({ recording: { draft }, place }: Held, text: string) => {
    const field = fields.get(draft);
    if (field === undefined) {
      changeMessage(place, (current) => withText(current, text));
    } else {
      field.insert(text);
    }
  };

  const uploaded = Effect.fnUntraced(function* (one: Held) {
    const { mimeType, at } = one.recording;
    const parts = yield* (yield* recordings).bytesOf(one.recording);
    if (parts.length === 0) {
      return yield* new NotWritten({ reason: "Failed", detail: "The recording is no longer on this device" });
    }
    const ending = keptEnding(recordingTypeIn(mimeType) ?? "audio/webm");
    return yield* upload((yield* voice).fileOf(parts, { name: `speech.${ending}`, type: mimeType, at }));
  });
  const brought = Effect.fnUntraced(function* (one: Held) {
    const { attachmentId } = one.recording;
    if (attachmentId !== undefined) {
      return attachmentId;
    }
    const { id } = yield* uploaded(one);
    yield* change(one, { attachmentId: id });
    return id;
  });
  const asked = Effect.fnUntraced(function* (one: Held, spoken: Spoken, model: ModelId | undefined) {
    const attachmentId = yield* brought(one);
    return yield* write({
      ...spoken,
      newId: one.recording.newId,
      attachmentId,
      ...(model === undefined ? {} : { model }),
    });
  });

  /** Has it written down. What fails leaves the recording where it is. */
  const writing = (one: Held, spoken: Spoken, model?: ModelId) =>
    Effect.gen(function* () {
      show(one.recording.id, { phase: { _tag: "Writing" } });
      // Another model is another try: by the same ID, the server would answer with the one before.
      const isOther = model !== undefined && model !== one.recording.model;
      yield* change(one, { spoken, ...(isOther ? { model, newId: newId() } : {}) });
      const { text } = yield* asked(one, spoken, model).pipe(
        // The server had it for a day, or was another one.
        Effect.catchTag("NotWritten", (error) => {
          if (error.reason !== "Gone") {
            return Effect.fail(error);
          }
          const { attachmentId: _gone, ...recording } = one.recording;
          one.recording = { ...recording, newId: newId() };
          return asked(one, spoken, model);
        }),
      );
      insert(one, text);
      yield* forget(one);
    }).pipe(
      // Asked for by the same ID, it would only be told the same. Whether to pay for another try is for the person to say.
      Effect.tapErrorTag("NotWritten", () => {
        const { model: _refused, ...recording } = one.recording;
        one.recording = recording;
        return change(one, { newId: newId(), spoken: null });
      }),
      Effect.catchTag(["NotWritten", "Unheard", "UploadFailed"], ({ message }) =>
        Effect.sync(() => show(one.recording.id, { phase: { _tag: "Failed", detail: message, wanted: "Writing" } })),
      ),
    );

  /** Has it be a message. Until the server has that, it is kept here. */
  const sending = (one: Held, { send }: Taken) =>
    Effect.gen(function* () {
      const { id, seconds } = one.recording;
      show(id, { phase: { _tag: "Sending" } });
      yield* change(one, {});
      // A new one, as the server forgets what it has written down.
      const file = yield* uploaded(one);
      // The message is in its thread from here on, and the next page sends it if this one is gone.
      hide(id);
      yield* (yield* recordings).keep({ ...one.recording, at: 0 });
      const isSent = yield* Effect.callback<boolean>((resume) => {
        send({ file, seconds }, (is) => {
          resume(Effect.succeed(is));
        });
      });
      if (isSent) {
        yield* forget(one);
      } else {
        yield* giveBack(one);
        showAgain(one);
      }
    }).pipe(
      Effect.catchTag(["NotWritten", "UploadFailed"], ({ message }) =>
        Effect.andThen(
          giveBack(one),
          Effect.sync(() => show(one.recording.id, { phase: { _tag: "Failed", detail: message, wanted: "Sending" } })),
        ),
      ),
    );

  const run = (one: Held, work: Effect.Effect<unknown>) => {
    one.running = Effect.runFork(work);
  };
  /** Holds one for this page alone, until it is forgotten. Without that, another page has it. */
  const hold = Effect.fnUntraced(function* (recording: Recording, place: DraftPlace, phase: Phase) {
    const scope = yield* Scope.make();
    const isAlone = yield* Scope.provide((yield* voice).alone(`loft/recording/${recording.id}`), scope);
    if (!isAlone || held.has(recording.id)) {
      yield* Scope.close(scope, Exit.void);
      return undefined;
    }
    // Or its project would forget the draft, and the text would be lost that comes later.
    const letGo = place.store.hold();
    yield* Scope.addFinalizer(scope, Effect.sync(letGo));
    const one: Held = { recording, place, scope, isDropped: false };
    const { id, draft, seconds } = recording;
    held.set(id, one);
    store.setState((all) => [...all, { id, draft, seconds, phase }], true);
    return one;
  });

  const listening = Effect.fnUntraced(function* (field: SpokenField, tell: Telling) {
    const { listen } = yield* voice;
    const at = yield* Clock.currentTimeMillis;
    const recording: Recording = {
      id: newId(),
      draft: field.key,
      at,
      seconds: 0,
      parts: 0,
      mimeType: "",
      spoken: null,
      newId: newId(),
    };
    const one = yield* hold(recording, field.place, { _tag: "Opening" });
    if (one === undefined) {
      return;
    }
    // Before the microphone is on, there is nothing yet but to stop waiting for it.
    const own = Fiber.getCurrent();
    if (own !== undefined) {
      one.running = own;
    }
    const hasBegun = yield* Effect.scoped(
      Effect.gen(function* () {
        const { mimeType, parts, stop, loudness } = yield* listen;
        const since = yield* Clock.currentTimeMillis;
        one.stop = stop;
        yield* change(one, { mimeType, at: since });
        show(recording.id, { phase: { _tag: "Listening", since, loudness } });
        yield* Effect.forkScoped(Effect.andThen(Effect.sleep(Duration.seconds(LONGEST_RECORDING)), stop));
        yield* Stream.runForEach(parts, (bytes) =>
          Effect.gen(function* () {
            const nth = one.recording.parts;
            const seconds = ((yield* Clock.currentTimeMillis) - since) / 1000;
            yield* (yield* recordings).add(one.recording, nth, bytes);
            yield* change(one, { parts: nth + 1, seconds });
          }),
        );
        return true;
      }),
    ).pipe(
      Effect.catchTag("NoMicrophone", ({ message }) =>
        Effect.sync(() => {
          tell.problem(message);
          return false;
        }),
      ),
    );
    delete one.stop;
    if (one.isDropped) {
      return;
    }
    if (!hasBegun || one.recording.parts === 0) {
      yield* giveBack(one);
      yield* forget(one);
      return;
    }
    show(recording.id, { seconds: one.recording.seconds });
    yield* one.taken === undefined ? writing(one, (fields.get(field.key) ?? field).spoken()) : sending(one, one.taken);
  });

  /** After it was marked as one that is gone. */
  const keepAgain = (one: Held) => {
    Effect.runFork(change(one, {}));
  };
  const drop = (id: string, tell: Telling) => {
    const one = held.get(id);
    if (one === undefined || one.isDropped) {
      return;
    }
    one.isDropped = true;
    hide(id);
    Effect.runFork(
      Effect.gen(function* () {
        const { stop, running } = one;
        if (running !== undefined) {
          // What was said last comes only once it has stopped.
          yield* stop === undefined ? Fiber.interrupt(running) : Effect.andThen(stop, Fiber.await(running));
        }
        yield* giveBack(one);
        if (one.recording.parts === 0) {
          yield* forget(one);
          return;
        }
        // It is gone also if the page is.
        yield* (yield* recordings).keep({ ...one.recording, at: 0 });
        tell.done("Recording deleted", {
          name: "Undo",
          onAct: () => {
            if (held.has(id)) {
              one.isDropped = false;
              showAgain(one);
              keepAgain(one);
            }
          },
        });
        yield* Effect.sleep(REGRET);
        if (one.isDropped) {
          yield* forget(one);
        }
      }),
    );
  };

  const isOpening = ({ phase }: Dictation) => phase._tag === "Opening";

  return {
    store,
    /** Until what it answers is called, texts for its draft go into this field. */
    addField: (field: SpokenField) => {
      const { key } = field;
      fields.set(key, field);
      return () => {
        if (fields.get(key) === field) {
          fields.delete(key);
        }
      };
    },
    /** There is one microphone, so this does nothing while somebody speaks elsewhere on the page. */
    begin: (field: SpokenField, tell: Telling) => {
      if (!store.getState().some(isHeard)) {
        Effect.runFork(listening(field, tell));
      }
    },
    /** Has what was said until now written down. Before the microphone is on, it is not wanted any more. */
    end: (id: string) => {
      const one = held.get(id);
      if (one?.stop !== undefined) {
        Effect.runFork(one.stop);
      } else if (one?.running !== undefined && store.getState().some((it) => it.id === id && isOpening(it))) {
        one.isDropped = true;
        Effect.runFork(Effect.andThen(Fiber.interrupt(one.running), forget(one)));
      }
    },
    /** Has it be a message with what is written in its field by now, instead of a text there. */
    send: (id: string, take: () => Taken) => {
      const one = held.get(id);
      if (one === undefined || one.taken !== undefined) {
        return;
      }
      const taken = take();
      one.taken = taken;
      one.recording = { ...one.recording, written: taken.draft };
      if (one.stop === undefined) {
        run(one, sending(one, taken));
      } else {
        Effect.runFork(one.stop);
      }
    },
    drop,
    /** Has one written down that is there still, with another model if one is named. */
    again: (id: string, spoken: Spoken, model?: ModelId) => {
      const one = held.get(id);
      if (one !== undefined) {
        run(one, writing(one, one.recording.spoken ?? spoken, model ?? one.recording.model));
      }
    },
    /** Finds what pages before this one have left for a draft. Whoever waited for a text goes on waiting for it. */
    find: ({ key, place }: Pick<SpokenField, "key" | "place">) =>
      Effect.gen(function* () {
        for (const recording of yield* (yield* recordings).left(key)) {
          const { id, spoken, parts } = recording;
          const one =
            parts === 0 || held.has(id)
              ? undefined
              : yield* hold(recording, place, { _tag: spoken === null ? "Left" : "Writing" });
          if (one !== undefined) {
            yield* giveBack(one);
          }
          if (one !== undefined && spoken !== null) {
            run(one, writing(one, spoken, recording.model));
          }
        }
      }),
    /** Whether somebody speaks, or waits for what becomes of it. */
    isBusy: () => store.getState().some(goesOn),
  };
}
export type Dictations = ReturnType<typeof makeDictations>;
