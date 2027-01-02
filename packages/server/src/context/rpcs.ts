import { ContextRpcs } from "@loft/domain/ContextRpcs";
import * as Effect from "effect/Effect";

import { pendingInstructionsOf } from "../agent/instructionsSince.ts";
import type { ThreadInbox } from "../history/ThreadInbox.ts";
import type { Projects } from "../projects/Projects.ts";
import type { Threads } from "../threads/Threads.ts";
import { Contexts } from "./Contexts.ts";

export const contextRpcs = ContextRpcs.toLayer(
  Effect.gen(function* () {
    const contexts = yield* Contexts;
    const services = yield* Effect.context<Contexts | Projects | ThreadInbox | Threads>();

    return ContextRpcs.of({
      "context.thread": ({ threadId }) => contexts.thread(threadId),
      "context.pendingInstructions": ({ threadId }) => Effect.provideContext(pendingInstructionsOf(threadId), services),
      "context.follow": ({ threadId }) => contexts.follow(threadId),
      "context.part": (name) => contexts.text(name),
      "context.pieces": ({ threadId, withSummedUp }) => contexts.pieces(threadId, { withSummedUp }),
      "context.piece": (name) => contexts.piece(name),
    });
  }),
);
