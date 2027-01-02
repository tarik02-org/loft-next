import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AgentStore } from "../../../src/agents/AgentStore.ts";

/** Nobody has set up an agent. */
export const NoAgents = Layer.mock(AgentStore, {
  list: Effect.succeed([]),
  get: () => Effect.undefined,
  over: () => Effect.succeed({ line: [], isOwn: false, isWithinPlaces: true, takes: [], first: undefined }),
});
