import type { Stored } from "@loft/database/Store";
import type { Agent, AgentChange, SaveAgent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import type { Rejected } from "@loft/domain/error";
import type { AgentsOver } from "@loft/domain/Settings";
import type { AgentSettingsChange } from "@loft/domain/SettingsChange";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Agents that a person has set up. Nothing that an agent reaches may write here. */
export class AgentStore extends Context.Service<
  AgentStore,
  {
    /** By their names, without those that were removed or cannot be read. */
    readonly list: Stored<ReadonlyArray<Agent>>;
    /** Nothing where it was removed. */
    readonly get: (id: AgentId) => Stored<Agent | undefined>;
    /** Those that hold a thread now, also where they were removed: what these said goes on. */
    readonly over: (id: ThreadId) => Stored<AgentsOver>;
    readonly add: (input: SaveAgent, newId?: string) => Effect.Effect<AgentId, Rejected>;
    /** Answers whether it is there. */
    readonly change: (id: AgentId, change: AgentChange) => Effect.Effect<boolean, Rejected>;
    /** The same for its settings. */
    readonly configure: (id: AgentId, change: AgentSettingsChange) => Stored<boolean>;
    readonly remove: (id: AgentId) => Stored<void>;
  }
>()("@loft/server/agents/AgentStore") {}
