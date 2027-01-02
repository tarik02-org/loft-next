import type { Agent, AgentChange } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { useState } from "react";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

export const useAddAgent = () =>
  useChange((name: string) => loft["agents.create"]({ name, uses: ["thread", "subagent"], settings: {} }), {
    reads: [KEYS.agents],
  });

const changed = ({ projectId, zones, ...agent }: Agent, { scope, description, ...change }: AgentChange): Agent => {
  const { description: before, ...others } = agent;
  const next = description === undefined ? before : (description ?? undefined);
  return {
    ...others,
    ...change,
    ...(next === undefined ? {} : { description: next }),
    ...(scope ?? { ...(projectId === undefined ? {} : { projectId }), ...(zones === undefined ? {} : { zones }) }),
  };
};

/** What an agent is, each change of which is kept at once, and shown while it is saved. */
export function useAgentChange(agent: Agent) {
  const save = useChange((change: AgentChange) => loft["agents.update"]({ agentId: agent.id, ...change }), {
    reads: [KEYS.agents],
    scope: `agent ${agent.id}`,
  });
  const [onTheirWay, setOnTheirWay] = useState<ReadonlyArray<AgentChange>>([]);
  // That of the library is only of the last one, and one before that may fail after it was begun.
  const [error, setError] = useState<Error>();

  const change = (next: AgentChange) => {
    setError(undefined);
    setOnTheirWay((those) => [...those, next]);
    // Only what was changed now: with what is on its way it would be said again over what somebody else has said since.
    return save
      .mutateAsync(next)
      .catch((reason: Error) => {
        setError(reason);
        throw reason;
      })
      .finally(() => {
        setOnTheirWay((those) => those.filter((one) => one !== next));
      });
  };

  return { shown: onTheirWay.reduce(changed, agent), change, error };
}

export const useRemoveAgent = () =>
  useChange((agentId: AgentId) => loft["agents.remove"]({ agentId }), { reads: [KEYS.agents] });
