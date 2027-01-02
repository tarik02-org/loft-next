import { throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { hideEvident } from "@loft/domain/evidentSecret";
import { MOST_AROUND } from "@loft/domain/speech";
import type { Chosen } from "@loft/domain/Profile";
import type { ThreadId } from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";

import { AgentRunner } from "../agent/AgentRunner.ts";
import { Attachments } from "../files/Attachments.ts";
import { SpokenStore } from "../history/SpokenStore.ts";
import type { SpokenMessage, SpokenState } from "../history/SpokenStore.ts";
import { Threads } from "../threads/Threads.ts";
import { recordingOf } from "../speech/recordingOf.ts";
import { Speech } from "../speech/Speech.ts";
import { VoiceMessages } from "./VoiceMessages.ts";

export const makeVoiceMessages = Effect.fn("makeVoiceMessages")(function* () {
  const attachments = yield* Attachments;
  const runner = yield* AgentRunner;
  const speech = yield* Speech;
  const spoken = yield* SpokenStore;
  const threads = yield* Threads;
  const going = yield* FiberMap.make<string>();

  /** Calls the agent of one that it has something new for. */
  const wakeIf = (id: ThreadId) => (isNews: boolean) => (isNews ? runner.wake(id) : Effect.void);

  const ended = Effect.fnUntraced(function* (
    { threadId, message }: SpokenMessage,
    { model }: Extract<SpokenState, { _tag: "Writing" }>,
  ) {
    const recording = yield* recordingOf(message.recording.attachmentId).pipe(
      Effect.provideService(Attachments, attachments),
    );
    const { text } = yield* speech.write({
      recording,
      seconds: message.recording.seconds,
      at: { _tag: "Thread", threadId },
      before: Excerpt.clipEnd(hideEvident(message.text), MOST_AROUND),
      ...(model === undefined ? {} : { model }),
    });
    return { _tag: "Written", text } as const;
  });

  /** What fails is said in the thread, and the recording stays with its message for another try. */
  const writing = Effect.fn("VoiceMessages.writing")(function* (
    one: SpokenMessage,
    state: Extract<SpokenState, { _tag: "Writing" }>,
  ) {
    const { id, threadId } = one;
    const end: Exclude<SpokenState, { _tag: "Writing" }> = yield* ended(one, state).pipe(
      Effect.catchTag("NotWritten", ({ detail }) => Effect.succeed({ _tag: "Failed", detail } as const)),
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logError("A voice message was not written down", { threadId, defect }), {
          _tag: "Failed",
          detail: "Loft itself broke here",
        } as const),
      ),
    );
    yield* throughOutages(threads.wrote(threadId, id, end, state.model)).pipe(
      Effect.flatMap(wakeIf(threadId)),
      // The person took it back meanwhile.
      Effect.catchTag("NotFound", () => Effect.void),
    );
  });

  const write = Effect.fn("VoiceMessages.write")(function* (threadId: ThreadId) {
    yield* Effect.flatMap(threads.handOverSpoken(threadId), wakeIf(threadId));
    for (const one of yield* ask(spoken.of(threadId))) {
      if (one.state._tag === "Writing") {
        yield* FiberMap.run(going, one.id, writing(one, one.state), { onlyIfMissing: true });
      }
    }
  });

  // Those that a server before this one had begun with.
  yield* throughOutages(ask(spoken.threads)).pipe(
    Effect.flatMap((ids) => Effect.forEach(ids, write, { discard: true })),
    Effect.forkScoped,
  );

  const again = Effect.fn("VoiceMessages.again")(function* (threadId: ThreadId, messageId: string, model?: Chosen) {
    yield* threads.writeAgain(threadId, messageId, model);
    yield* write(threadId);
  });

  return VoiceMessages.of({ write, again });
});

export const VoiceMessagesLive = Layer.effect(VoiceMessages, makeVoiceMessages());
