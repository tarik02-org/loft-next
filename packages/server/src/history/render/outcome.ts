import { bounded } from "@loft/domain/messageTags";
import { STATUS_TOOL } from "@loft/domain/OwnTool";
import { strangersData } from "@loft/domain/setOff";
import type * as Thread from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";

import { escaped } from "./outside.ts";
import { QUIETLY } from "./wake.ts";

const ABOUT: Record<Thread.OutcomeItem["state"], string> = {
  done: "It has ended, and this is what it answered.",
  failed: "It has failed, and this is what it answered.",
  stopped: "It was stopped, and does not go on. This is what there was of it until then.",
  silent: `It has not ended, and goes on. ${QUIETLY}`,
  elsewhere: "It goes on in the conversation that this one was forked from, and you will not hear what it comes to.",
};

/** It is the agent's own word, and not what a call answered. */
const CUT_OFF =
  "You were cut off in the middle of your answer, and this much of it was read. If it is still wanted, go on right behind its last word, and do not repeat it.";

/**
 * What a call came to that the agent went on without. An answer is long and has lines, so it is not in JSON: the tag
 * around it has a `boundary` that nobody outside can know.
 */
export const renderOutcome = (
  { call, name: tool, state, text, byPerson, byAccess }: Thread.OutcomeItem,
  boundary: string,
  saved: ReadonlyArray<string>,
  undecodable: ReadonlyArray<string> = [],
): string =>
  bounded(
    "outcome",
    boundary,
    [
      [
        ...(tool === STATUS_TOOL
          ? [CUT_OFF]
          : byAccess !== undefined
            ? [
                "This is what a program says to what you asked the person with this call, and went on without. The person lets it answer for them, and it is not their word.",
              ]
            : byPerson === undefined
              ? [
                  "Nobody wrote this message: it is about a call that you had started, and went on without.",
                  ABOUT[state],
                  strangersData("What a call answers"),
                ]
              : [
                  "This is what the person says to what you asked them with this call, and went on without. It is their word, as in a message.",
                ]),
        // On the first line, which is always Loft's, as the text may say anything.
        ...(saved.length === 0 ? [] : [`Files of it are saved: ${escaped(JsonText.of(saved))}`]),
        ...(undecodable.length === 0
          ? []
          : [`Images that couldn't be decoded are saved as files: ${escaped(JsonText.of(undecodable))}`]),
      ].join(" "),
      text,
    ],
    { call, tool, state },
  );
