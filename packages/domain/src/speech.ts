import * as Schema from "effect/Schema";

/** In bytes. No service takes a larger recording. */
export const LARGEST_RECORDING = 25 * 1024 * 1024;
/** In seconds. A model that hears takes about a quarter of that to write it down, and answers only then. */
export const LONGEST_RECORDING = 10 * 60;
/** In seconds, how long a model is waited for that writes down a recording of so many. */
export const patienceFor = (seconds: number): number => Math.min(15 + seconds / 2, 240);
/** In characters, of the draft that goes along so that names are spelled as they are there. */
export const MOST_AROUND = 300;

/** How recordings come, by the endings of their files. */
const TYPES = [
  ["webm", "audio/webm"],
  ["weba", "audio/webm"],
  ["ogg", "audio/ogg"],
  ["oga", "audio/ogg"],
  ["m4a", "audio/mp4"],
  ["mp4", "audio/mp4"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
] as const;
export type RecordingType = (typeof TYPES)[number][1];
export const RECORDING_ENDINGS: ReadonlyArray<string> = TYPES.map(([ending]) => ending);

/** What a file is as a recording, by its name; nothing for what is none. */
export const recordingTypeOf = (name: string): RecordingType | undefined => {
  const ending = name.split(".").at(-1)?.toLowerCase();
  return TYPES.find(([one]) => one === ending)?.[1];
};
/** Without a dot. Services go by it more than by the type. */
export const recordingEnding = (type: RecordingType): string => TYPES.find(([, one]) => one === type)?.[0] ?? "webm";
/** Of a file that is kept: by `webm` everybody takes it for a video, and by `weba` no service takes it. */
export const keptEnding = (type: RecordingType): string => (type === "audio/webm" ? "weba" : recordingEnding(type));
/** Of what a browser says that it records, such as `audio/webm;codecs=opus`. */
export const recordingTypeIn = (mimeType: string): RecordingType | undefined => {
  const plain = mimeType.split(";")[0]?.trim().toLowerCase();
  return TYPES.find(([, one]) => one === plain)?.[1];
};

/** Nobody wrote down what was said. The recording is still there. */
export class NotWritten extends Schema.TaggedError<NotWritten>()("NotWritten", {
  /** `NoModel` where the person has to choose one, and `Gone` where the recording has to be sent anew. */
  reason: Schema.Literals(["NoModel", "Gone", "Failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
