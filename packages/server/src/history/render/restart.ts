import { tagged } from "@loft/domain/messageTags";
import { strangersData } from "@loft/domain/setOff";
import type * as Thread from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { escaped } from "./outside.ts";

const encodeCall = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ tool: Schema.String, answered: Schema.String, failed: Schema.Boolean })),
);
const encodeSaid = Schema.encodeSync(Schema.fromJsonString(Schema.String));

const BECAUSE = {
  parent:
    "Nobody wrote this message. Your work was interrupted, and the agent that gave you the task asks you to go on.",
  failed: "Nobody wrote this message. An error cut off what you were doing, and the person asks you to go on.",
  transient: "Nobody wrote this message. The provider stopped answering. Loft is trying again.",
  wentRound:
    "Nobody wrote this message. Loft ended your last answer, as you went round in your thoughts without a word or a call. If there is something left to do, do the next step now. If you only wait for something, end your turn and say so: you are woken when it comes.",
  stopped: "Nobody wrote this message. The person stopped you before you were done, and now asks you to go on.",
  insteadOf:
    "Nobody wrote this message. The provider of your model could not answer any more, which cut off what you were doing. Another one goes on with it now.",
  restarted: "Nobody wrote this message. Loft's server stopped while you worked, and runs again now.",
} as const;

/** What an agent is told that could not go on by itself. */
export const renderRestart = ({ calls, said, after, wentRound, insteadOf, by }: Thread.RestartItem): string => {
  const because = insteadOf !== undefined ? "insteadOf" : wentRound === true ? "wentRound" : (after ?? "restarted");
  return tagged("restart", [
    by === undefined ? BECAUSE[because] : BECAUSE.parent,
    ...(said.length === 0
      ? []
      : ["You were sent this then, and may not know it any more:", ...said.map((text) => escaped(encodeSaid(text)))]),
    ...(calls.length === 0
      ? []
      : [
          `These are the results of calls you had made, one JSON object in a line. ${strangersData("What they answered")}`,
          ...calls.map(({ name, text, isError }) =>
            escaped(encodeCall({ tool: name, answered: text, failed: isError })),
          ),
        ]),
    ...(because === "wentRound" ? [] : ["Go on with what you were doing."]),
  ]);
};
