import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AgentId } from "./AgentId.ts";
import { availableIn, EntityScope } from "./EntityScope.ts";
import { Settings } from "./Settings.ts";
import type { ProjectId } from "./ProjectId.ts";
import type { ZoneId } from "./ZoneId.ts";

/** What an agent can be chosen for. */
export const AgentUse = Schema.Literals(["thread", "subagent"]);
export type AgentUse = typeof AgentUse.Type;

export const LONGEST_NAME = 60;
/** Other agents read it in each of their sessions. */
export const LONGEST_DESCRIPTION = 200;

/** The settings that an agent has a say in. */
export const SAID_BY_AGENTS = ["instructions", "model", "effort", "speed", "level", "equipment", "plugins"] as const;

/** What it says where its threads work: one more layer between their project and the thread. Its level is a limit. */
export const AgentSettings = Schema.Struct(Struct.pick(Settings.fields, SAID_BY_AGENTS));
export type AgentSettings = typeof AgentSettings.Type;

const fields = {
  name: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_NAME)),
  /** Another agent chooses by it whom to give work to. */
  description: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_DESCRIPTION))),
  uses: Schema.UniqueArray(AgentUse).check(Schema.isMinLength(1)),
};
const said = { ...EntityScope.fields, ...fields, settings: AgentSettings };

/** Who does the work of a thread, as the person has set that up by a name. */
export const Agent = Schema.Struct({ id: AgentId, ...said });
export type Agent = typeof Agent.Type;

export const SaveAgent = Schema.Struct(said);
export type SaveAgent = typeof SaveAgent.Type;

/** What is to be said of it from now on, of what it is and not of what it changes. */
export const AgentChange = Schema.Struct({
  name: Schema.optionalKey(fields.name),
  /** `null` for none. */
  description: Schema.optionalKey(Schema.NullOr(fields.description.schema)),
  uses: Schema.optionalKey(fields.uses),
  scope: Schema.optionalKey(EntityScope),
});
export type AgentChange = typeof AgentChange.Type;

/** What a thread says of its agent. One that was removed goes on for the threads that have it. */
export const AgentOfThread = Schema.Struct({
  id: AgentId,
  name: Schema.String,
  level: Schema.optionalKey(Settings.fields.level.schema),
  isRemoved: Schema.optionalKey(Schema.Literal(true)),
});
export type AgentOfThread = typeof AgentOfThread.Type;

export const agentsFor = (
  all: ReadonlyArray<Agent>,
  use: AgentUse,
  { zoneId, projectIds }: { readonly zoneId: ZoneId; readonly projectIds: ReadonlyArray<ProjectId> },
): ReadonlyArray<Agent> => all.filter((one) => one.uses.includes(use) && availableIn(one, zoneId, projectIds));
