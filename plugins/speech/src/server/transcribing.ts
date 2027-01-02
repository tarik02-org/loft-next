import { recordingEnding } from "@loft/domain/speech";
import { NotMade } from "@loft/plugin/server/Generators";
import type { MadeTranscript, WantedTranscript } from "@loft/plugin/server/Generators";
import { makePaidOnce, signedIn } from "@loft/plugin/server/paidOnce";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const readText = Schema.decodeUnknownEffect(Schema.Struct({ text: Schema.String }));
// Read apart from the text: that is paid for, and is not to be lost for what is said beside it.
const readUsage = Schema.decodeUnknownOption(
  Schema.Struct({ usage: Schema.Struct({ input_tokens: Schema.Finite, output_tokens: Schema.Finite }) }),
);

/** Newer models of OpenAI take names apart from the text before. All others would refuse a field that they don't know. */
const takesKeywords = (model: string) => /(?:^|\/)gpt-transcribe/.test(model);

const requestFor = ({ provider, model, recording, names, instructions, hint, before }: WantedTranscript) => {
  const form = new FormData();
  form.append("model", model.id);
  form.append(
    "file",
    new Blob([new Uint8Array(recording.bytes)], { type: recording.mimeType }),
    `speech.${recordingEnding(recording.mimeType)}`,
  );
  const hasKeywords = takesKeywords(model.id);
  if (hasKeywords) {
    names.forEach((name) => {
      form.append("keywords[]", name);
    });
  }
  // The end counts most to them, and that is what was written last.
  const prompt = [instructions, hasKeywords || names.length === 0 ? "" : `${names.join(", ")}.`, hint, before]
    .filter((part) => part !== "")
    .join(" ");
  if (prompt !== "") {
    form.append("prompt", prompt);
  }
  return HttpClientRequest.post(UrlPath.make`${UrlPath.raw(model.baseUrl)}/audio/transcriptions`).pipe(
    signedIn(provider),
    HttpClientRequest.bodyFormData(form),
  );
};

/** Asks a service for transcripts as OpenAI's Audio API has it, which many others have too. */
export const makeTranscribing = Effect.fn("makeTranscribing")(function* () {
  const paidOnce = yield* makePaidOnce();

  return Effect.fn("speech.transcribe")(function* (
    wanted: WantedTranscript,
  ): Effect.fn.Return<MadeTranscript, NotMade> {
    const { name } = wanted.provider;
    const answer = yield* paidOnce(name, requestFor(wanted), "text");
    const { text } = yield* Effect.catchTag(
      readText(answer),
      "SchemaError",
      () => new NotMade({ detail: `What ${name} answered has no text in it`, kind: "transient" }),
    );
    const usage = Option.getOrUndefined(readUsage(answer))?.usage;
    return {
      text: text.trim(),
      ...(usage === undefined ? {} : { used: { input: usage.input_tokens, output: usage.output_tokens } }),
    };
  });
});
