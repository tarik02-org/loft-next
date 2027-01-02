import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import { once } from "@loft/database/once";
import { AgentRpcs } from "@loft/domain/AgentRpcs";
import type { AgentId } from "@loft/domain/AgentId";
import { NotFound } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { Threads } from "../threads/Threads.ts";
import { AgentStore } from "./AgentStore.ts";

const wasThere = (id: AgentId) => (isThere: boolean) =>
  isThere ? Effect.void : Effect.fail(new NotFound({ entity: "Agent", id }));

export const agentRpcs = AgentRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* AgentStore;
    const threads = yield* Threads;
    const transaction = flow(yield* makeAtomically(), orDieAway);
    const there = (id: AgentId) => Effect.flatMap(ask(store.get(id)), mustBeThere("agent"));
    return AgentRpcs.of({
      "agents.list": () => ask(store.list),
      "agents.create": ({ newId, ...agent }) =>
        once(
          newId,
          (id) => Effect.map(ask(store.list), (all) => all.find((one) => one.id === id)),
          Effect.flatMap(store.add(agent, newId), there),
        ),
      "agents.update": ({ agentId, ...change }) => Effect.flatMap(store.change(agentId, change), wasThere(agentId)),
      "agents.configure": ({ agentId, settings }) =>
        transaction(
          Effect.gen(function* () {
            yield* Effect.flatMap(store.configure(agentId, settings), wasThere(agentId));
            yield* threads.holdLevels({ _tag: "Agent", id: agentId });
          }),
        ),
      "agents.remove": ({ agentId }) => ask(store.remove(agentId)),
    });
  }),
);
