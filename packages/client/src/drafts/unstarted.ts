import { StartThread } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { placeOf } from "@loft/plugin/client/drafts";
import { orTell } from "@loft/plugin/client/tell";
import type { ListedStore } from "@loft/plugin/client/view";
import { onEnded, onFailed } from "@loft/utils/ending";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { here } from "#/connection/place.ts";
import { setStarting, startingHere } from "#/drafts/starting.ts";
import { MESSAGE, THREAD, threadDraft } from "#/drafts/threadDrafts.ts";
import { writeOn } from "#/drafts/writeBack.ts";
import { MessageDraft, withWritten } from "#/message/drafts.ts";
import { firstWords } from "#/message/firstWords.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import { hasValue } from "#/queries/threads.ts";

// Threads that the server was asked to start and has not answered for. Their messages have left the field, so they are on
// this device until then: whoever loads the page anew meanwhile would have nothing of them.

const PREFIX = "loft/unstarted/";
const Unstarted = Schema.Struct({
  /** Of the draft. */
  id: Schema.String,
  /** By which the server starts it once, however often it is asked. */
  newId: Schema.String,
  wanted: StartThread,
  /** What the field had. */
  left: MessageDraft,
});
type Unstarted = typeof Unstarted.Type;
const UnstartedText = Schema.fromJsonString(Unstarted);
const decode = Schema.decodeUnknownOption(UnstartedText);
const encode = Schema.encodeSync(UnstartedText);

const device = Effect.map(here, (place) => place.device);
const keys = Effect.map(device, (kept) => kept.keys().filter((key) => key.startsWith(PREFIX)));
const forget = (newId: string) =>
  Effect.map(device, ({ remove }) => {
    remove(PREFIX + newId);
  });

/** Keeps one while it is started. One with a secret is not kept. */
export const whileUnstarted =
  (unstarted: Unstarted) =>
  <A, E, R>(starting: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    hasValue(unstarted.wanted.message)
      ? starting
      : Effect.flatMap(device, ({ set }) =>
          // Where there is no room, it lives as long as the page.
          Effect.ignore(Effect.try(() => set(PREFIX + unstarted.newId, encode(unstarted)))),
        ).pipe(Effect.andThen(starting), onEnded(forget(unstarted.newId)));

/** Starts those that pages before this one had no answer for. The message of one that is not started is in its draft again. */
export const startLeft = (
  store: ListedStore,
  start: (thread: StartThread & { readonly newId: string }) => Effect.Effect<Thread, Reason>,
) =>
  Effect.gen(function* () {
    const { get } = yield* device;
    const left = (yield* keys)
      .flatMap((key) => Option.toArray(decode(get(key))))
      .filter(({ id }) => !startingHere.getState().has(id));
    yield* Effect.forEach(left, startAgain(store, start), { concurrency: "unbounded", discard: true });
  });

const startAgain =
  (store: ListedStore, start: Parameters<typeof startLeft>[1]) =>
  ({ id, newId, wanted, left }: Unstarted) => {
    const own = () => {
      const at = "projectId" in wanted.place ? wanted.place.projectId : wanted.place.parentId;
      return { store: threadDraft(store, id, { at, isBeside: false }), name: MESSAGE };
    };
    return Effect.gen(function* () {
      setStarting(id, { title: firstWords(left), isStarted: false });
      const thread = yield* start({ ...wanted, newId });
      yield* Effect.callback<void>((resume) => {
        writeOn(own(), thread, () => {
          resume(Effect.void);
        });
      });
      store.set(placeOf(THREAD, id), undefined);
    }).pipe(
      onFailed(() => {
        changeMessage(own(), (since) => withWritten(left, since));
      }),
      Effect.ensuring(
        Effect.sync(() => {
          setStarting(id, undefined);
        }),
      ),
      onEnded(forget(newId)),
      orTell("Couldn't start the thread"),
    );
  };

/** For when somebody signs out. */
export const forgetUnstarted: Effect.Effect<void> = Effect.gen(function* () {
  const { remove } = yield* device;
  (yield* keys).forEach(remove);
});
