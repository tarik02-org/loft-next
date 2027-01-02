import { SAY_TOOL } from "@loft/domain/OwnTool";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * With which an agent speaks in the middle of its work. What it writes between calls may come as a thought, which nobody
 * is shown. There is nothing to do here: `recording.ts` keeps the words as what the agent says, with the call itself.
 */
export const sayTool = Tool.own({
  name: SAY_TOOL,
  description:
    "Says something to the person at once, while you go on working. What you write between calls may not reach them. Your answer at the end of a turn does anyway: never say the same here.",
  input: Schema.Struct({
    text: Schema.NonEmptyString.annotate({ description: "Markdown, best a sentence or two" }),
  }),
  resumable: true,
  run: () => Effect.succeed({ text: "It is said. Go on." }),
});
