import { ask } from "@loft/database/Store";
import { agentsFor } from "@loft/domain/Agent";
import type { AgentUse } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";

import { AgentStore } from "../agents/AgentStore.ts";
import { Catalog } from "../catalog/Catalog.ts";
import type { Equipped } from "../projects/Projects.ts";

/** Agents that can be given work in a project. */
export const agentsIn = Effect.fnUntraced(function* ({ own, settings }: Pick<Equipped, "own" | "settings">) {
  if (!(yield* (yield* Catalog).defaults).hasAgents) {
    return [];
  }
  const all = yield* ask((yield* AgentStore).list);
  return agentsFor(all, "subagent", { zoneId: own.zoneId, projectIds: settings.projectIds });
});

/** An agent as it is now, if it can be chosen in a place for that. */
export const makeChosenAgent = Effect.fn("makeChosenAgent")(function* () {
  const agents = yield* AgentStore;
  return Effect.fnUntraced(function* (
    id: AgentId,
    use: AgentUse,
    { own, settings }: Pick<Equipped, "own" | "settings">,
  ) {
    const agent = yield* ask(agents.get(id));
    const { projectIds } = settings;
    const [found] = agent === undefined ? [] : agentsFor([agent], use, { zoneId: own.zoneId, projectIds });
    return (
      found ??
      (yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail:
          agent === undefined
            ? "This agent was removed. Choose another one."
            : `The agent ${agent.name} can't be chosen for this here. Choose another one.`,
      }))
    );
  });
});
