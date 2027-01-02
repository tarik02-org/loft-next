import { agentsFor } from "@loft/domain/Agent";
import type { Agent, AgentOfThread } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Settings from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";

import { threadInList } from "#/projects/indexes.ts";
import { useAgents, useOfThreads } from "#/queries/lists.ts";

/** Who does the work of a thread, and what changes that. */
export interface AgentChoice {
  /** Those that can be chosen there. */
  readonly offered: ReadonlyArray<Agent>;
  readonly chosen: Pick<AgentOfThread, "id" | "name" | "isRemoved"> | undefined;
  /** Without it, it can't be changed: a subagent keeps the one that it was given the work as. */
  readonly onChange: ((id: AgentId | null) => void) | undefined;
}

/** Those that can be chosen for a thread in a place. */
export const useOfferedAgents = (
  zoneId: ZoneId,
  { projectIds }: Pick<Settings.Resolved, "projectIds">,
): ReadonlyArray<Agent> => agentsFor(useAgents(), "thread", { zoneId, projectIds });

/** As the agent of a thread is now. The thread itself is not read anew as somebody changes its agent. */
const asNow = (agents: ReadonlyArray<Agent>, { id, name, level }: AgentOfThread) => {
  const now = agents.find((one) => one.id === id);
  return now === undefined
    ? { id, name, level, isRemoved: true as const }
    : { id, name: now.name, level: now.settings.level };
};

/** The one of a thread, and how far those go that hold it: its own, and those of whoever gave it the work. */
export function useAgentOfThread({ agent, parent }: Pick<Thread.Thread, "agent" | "parent">) {
  const agents = useAgents();
  const above = useOfThreads((threads) => {
    const all: Array<AgentOfThread> = [];
    for (
      let next = threadInList(threads, parent?.threadId);
      next;
      next = threadInList(threads, next.parent?.threadId)
    ) {
      all.push(...(next.agent === undefined ? [] : [next.agent]));
    }
    return all;
  });
  const own = agent && asNow(agents, agent);
  const line = [...(own === undefined ? [] : [own]), ...above.map((one) => asNow(agents, one))];
  return {
    // What it was called then, for who was given work as that.
    own: own && parent !== null ? { ...own, name: agent.name } : own,
    levels: line.flatMap(({ id, name, level }): ReadonlyArray<Settings.Said<LevelId>> =>
      level === undefined ? [] : [{ source: { kind: "agent", id, name }, value: level }],
    ),
  };
}
