import { takeApart } from "@loft/domain/messageTags";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { SessionSettings } from "../Engine.ts";
import type { Entry } from "./simpleTranscript.ts";

const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));
const CALL = /^! (?<name>[\w-]+) (?<input>\{.*\})$/s;
/** Before a call that waits for the one above it. */
const THEN = "\nthen ";

export type Step =
  | { readonly _tag: "Answer"; readonly text: string }
  | ({ readonly _tag: "Call" } & Omit<Thread.ToolCall, "callId">)
  | { readonly _tag: "Refuse"; readonly why: string };
const said = (text: string): Step => ({ _tag: "Answer", text });

const isAsked = ({ kind }: Entry) => kind === "message" || kind === "seed";
/** How many calls have ended since the last message. */
export const roundsOf = (entries: ReadonlyArray<Entry>): number =>
  entries.slice(entries.findLastIndex(isAsked) + 1).filter(({ kind }) => kind === "result").length;

/**
 * What a stand-in for a model does next: `! tool {json}` calls a tool, `?` says what the session knows, `end?` how the last
 * result ended, `images?` how many it sees, `effort?` how hard it is to think, `refuse?` fails, anything else is answered
 * with itself.
 */
export const nextStep = (
  entries: ReadonlyArray<Entry>,
  effort: SessionSettings["effort"] | undefined,
  /** Whether it has `status`: then its answers are given with that. */
  finishes: boolean,
): Step => {
  const answer = (text: string): Step =>
    finishes ? { _tag: "Call", name: STATUS_TOOL, arguments: { state: "done", answer: text } } : said(text);
  const last = entries.at(-1);
  // The next step comes after the results of those before.
  const next = (entries.findLast(isAsked)?.text ?? "").split(THEN)[roundsOf(entries)];
  if (last?.kind === "result" && (next === undefined || last.isError)) {
    return last.isError ? said("The call failed.") : answer("Done.");
  }
  const text = next ?? "";
  switch (text) {
    case "?":
      return answer(`I know: ${entries.flatMap((entry) => (isAsked(entry) ? [entry.text] : [])).join(" | ")}`);
    case "end?":
      return answer(`It ended with: ${(entries.findLast(({ kind }) => kind === "result")?.text ?? "").slice(-40)}`);
    case "images?":
      return answer(`I see: ${entries.reduce((sum, entry) => sum + ("images" in entry ? entry.images : 0), 0)}`);
    case "effort?":
      return answer(`I think: ${effort ?? "as usual"}`);
    case "refuse?":
      return { _tag: "Refuse", why: "Not today" };
    default: {
      const { name = "", input: given } = CALL.exec(takeApart(text).words)?.groups ?? {};
      const input = Option.getOrUndefined(decodeInput(given));
      return input === undefined ? answer(`You said: ${text}`) : { _tag: "Call", name, arguments: input };
    }
  }
};
