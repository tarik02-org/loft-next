import { AttachmentId } from "@loft/domain/Attachment";
import { ModelId } from "@loft/domain/Model";
import { NewId } from "@loft/domain/newId";
import { Chosen } from "@loft/domain/Profile";
import { SpeechPlace } from "@loft/domain/SpeechRpcs";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type { Device, Voice } from "#/connection/place.ts";
import { MessageDraft } from "#/message/drafts.ts";

// Recordings are on this device until their text is there, so that none is lost with the page, the connection or a
// service that fails. What is known of one is where it is there at once, and the recording itself where there is room.

const PREFIX = "loft/recording/";
/** So long one is kept that nobody came back for. */
const LASTS = Duration.days(7);

/** For whom somebody speaks, and what their words follow. */
export const Spoken = Schema.Struct({
  at: SpeechPlace,
  uses: Schema.optionalKey(ModelId),
  model: Schema.optionalKey(Chosen),
  before: Schema.String,
});
export type Spoken = typeof Spoken.Type;

export const Recording = Schema.Struct({
  id: Schema.String,
  /** The draft that its text is for, by the `key` of its field. */
  draft: Schema.String,
  /** When it began, in milliseconds since the epoch. */
  at: Schema.Finite,
  seconds: Schema.Finite,
  /** How many there are of it. */
  parts: Schema.Int,
  mimeType: Schema.String,
  /** Once somebody has ended it, and waits for its text. */
  spoken: Schema.NullOr(Spoken),
  /** Chosen for this try alone. */
  model: Schema.optionalKey(Chosen),
  /** Of the try that goes on: asked for by the same one, nobody pays twice. */
  newId: NewId,
  /** By what the server has it, once it does. */
  attachmentId: Schema.optionalKey(AttachmentId),
  /** What is to be a message with it, and has left the field. */
  written: Schema.optionalKey(MessageDraft),
});
export type Recording = typeof Recording.Type;
const RecordingText = Schema.fromJsonString(Recording);
const decode = Schema.decodeUnknownOption(RecordingText);
const encode = Schema.encodeSync(RecordingText);

const partOf = (id: string, nth: number) => `${id}/${nth}`;

export const makeRecordings = Effect.fnUntraced(function* (device: Device, kept: Voice["recordings"]) {
  // Some browsers have no room for it in a private window: then it is there for as long as the page is.
  const store = yield* Effect.cached(
    Layer.build(kept).pipe(
      Effect.map((built) => Context.get(built, KeyValueStore.KeyValueStore)),
      // BOUNDARY: whatever a browser has against its store, the recording is there for as long as the page is.
      Effect.catchCause(() => Effect.undefined),
      Effect.provideService(Scope.Scope, yield* Scope.make()),
    ),
  );
  const attempt = <A>(
    use: (at: KeyValueStore.KeyValueStore) => Effect.Effect<A, KeyValueStore.KeyValueStoreError>,
    otherwise: A,
  ) =>
    Effect.flatMap(store, (at) =>
      at === undefined
        ? Effect.succeed(otherwise)
        : Effect.catchTag(use(at), "KeyValueStoreError", () => Effect.succeed(otherwise)),
    );
  /** What was recorded here, which needs no store. */
  const here = new Map<string, Array<Uint8Array>>();

  const forget = Effect.fnUntraced(function* ({ id, parts }: Pick<Recording, "id" | "parts">) {
    device.remove(PREFIX + id);
    here.delete(id);
    yield* attempt(
      (at) => Effect.forEach(Array.from({ length: parts }), (_, nth) => at.remove(partOf(id, nth)), { discard: true }),
      undefined,
    );
  });
  const all = Effect.sync(() =>
    device
      .keys()
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => ({ key, found: decode(device.get(key)) })),
  );

  return {
    keep: (recording: Recording) =>
      Effect.sync(() => {
        try {
          device.set(PREFIX + recording.id, encode(recording));
        } catch {
          // There is no room: it is there for as long as the page is.
        }
      }),
    add: Effect.fnUntraced(function* ({ id }: Recording, nth: number, bytes: Uint8Array) {
      here.set(id, [...(here.get(id) ?? []), bytes]);
      yield* attempt((at) => at.set(partOf(id, nth), bytes), undefined);
    }),
    /** All of it, as far as it is there. */
    bytesOf: Effect.fnUntraced(function* ({ id, parts }: Recording) {
      const own = here.get(id);
      if (own !== undefined) {
        return own;
      }
      const read = yield* Effect.forEach(Array.from({ length: parts }), (_, nth) =>
        attempt((at) => at.getUint8Array(partOf(id, nth)), undefined),
      );
      return read.flatMap((bytes) => (bytes === undefined ? [] : [bytes]));
    }),
    forget,
    /** Those of pages before this one for a draft, the oldest first. */
    left: Effect.fnUntraced(function* (draft: string) {
      const oldest = (yield* Clock.currentTimeMillis) - Duration.toMillis(LASTS);
      const found: Array<Recording> = [];
      for (const { key, found: one } of yield* all) {
        if (Option.isNone(one)) {
          device.remove(key);
        } else if (one.value.at < oldest) {
          yield* forget(one.value);
        } else if (one.value.draft === draft && !here.has(one.value.id)) {
          found.push(one.value);
        }
      }
      return found.toSorted((one, other) => one.at - other.at);
    }),
    /** For when somebody signs out. */
    clear: Effect.gen(function* () {
      for (const { key } of yield* all) {
        device.remove(key);
      }
      here.clear();
      yield* attempt((at) => at.clear, undefined);
    }),
  };
});
export type Recordings = Effect.Success<ReturnType<typeof makeRecordings>>;
