import { Approvers } from "@loft/plugin/server/Approvers";
import type { Approval } from "@loft/plugin/server/Approvers";
import { Models } from "@loft/plugin/server/Models";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { DESCRIPTION, ID, NAME, TASK } from "../Approver.ts";
import { approvalForOthers, DecisionForOthers, INSTRUCTIONS_FOR_OTHERS, textForOthers } from "./others.ts";
import { approvalOf, Decision, instructionsFor, textFor } from "./wording.ts";

const ASK = { _tag: "Ask" } as const satisfies Approval;

/** In the zone of the server, as Loft knows of none that the person is in. */
const now = Effect.map(DateTime.now, DateTime.setZone(DateTime.zoneMakeLocal()));

/** Has the small model look whether the person has asked for something already. */
export const approverPlugin = ServerPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Approvers.addMade(
    Effect.map(Models, (models) => ({
      title: "Small model",
      decide: Effect.fn("Approver.decide")(function* (one) {
        const of = { threadId: one.threadId };
        if (
          !one.steps.some(({ _tag }) => _tag === "Said" || _tag === "Standing") ||
          (yield* models.small(of, TASK)) === undefined
        ) {
          return ASK;
        }
        const asking = { of, task: TASK, instructions: instructionsFor(one), text: textFor(one, yield* now) };
        return yield* models.askFor(Decision, asking).pipe(
          Effect.map(({ answer }) => approvalOf(answer, one)),
          Effect.catchTag("ModelFailed", (error) =>
            Effect.as(Effect.logInfo("The small model did not say whether something is allowed", { error }), ASK),
          ),
        );
      }),
      decideForOthers: Effect.fn("Approver.decideForOthers")(function* (one) {
        const of = { threadId: one.threadId };
        if ((yield* models.small(of, TASK)) === undefined) {
          return ASK;
        }
        const asking = { of, task: TASK, instructions: INSTRUCTIONS_FOR_OTHERS, text: textForOthers(one, yield* now) };
        return yield* models.askFor(DecisionForOthers, asking).pipe(
          Effect.map(({ answer }) => approvalForOthers(answer)),
          Effect.catchTag("ModelFailed", (error) =>
            Effect.as(
              Effect.logInfo("The small model did not say whether somebody may have something done", { error }),
              ASK,
            ),
          ),
        );
      }),
    })),
  ),
});

export default approverPlugin;
