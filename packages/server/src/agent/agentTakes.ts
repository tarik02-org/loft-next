import { ENV, kindOf, levelOf } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import { levelNamed, sayingOf } from "@loft/domain/Level";
import type { ProjectId } from "@loft/domain/Project";
import { chainOf, wordOf } from "@loft/domain/Permission";
import { levelIn as usualLevelIn } from "@loft/domain/Settings";
import type { WorkingAgent } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Access } from "../access/Access.ts";
import type { AccessCall } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { Projects } from "../projects/Projects.ts";
import { actionOf, takeable } from "./threadEquipment.ts";

/**
 * What an agent has On that is only on demand where it is to work, and that whoever gives it the work could have added
 * there without a question. An environment always asks.
 */
export const makeAgentTakes = Effect.fn("makeAgentTakes")(function* () {
  const access = yield* Access;
  const catalog = yield* Catalog;
  const equipment = yield* Equipment;
  const projects = yield* Projects;

  return Effect.fn("agentTakes")(function* (
    call: AccessCall,
    { equipment: said }: Pick<WorkingAgent["settings"], "equipment">,
    projectId: ProjectId,
    /** Of whom it is to be a subagent. */
    parent?: ThreadId,
  ) {
    if (said === undefined) {
      return [];
    }
    const ofAgent = [{ source: undefined, value: said }];
    const placed = yield* Effect.orDie(equipment.of(projectId, parent));
    const sayings = yield* Effect.orDie(projects.saidIn(projectId));
    const { settings } = yield* Effect.orDie(projects.equipped(projectId));
    const level = levelNamed(yield* catalog.levels, usualLevelIn(settings));
    // A subagent works at the level of the thread, which counts below.
    const isLetThere = (instance: Instance) =>
      parent !== undefined || (wordOf(chainOf(actionOf(instance)), [[sayingOf(level)]])?.word ?? "allow") === "allow";
    const wanted = placed.filter(
      (one) =>
        one.standing === "demand" &&
        kindOf(one.instance.ref) !== ENV &&
        levelOf(ofAgent, one.instance.ref, { usual: null, group: one.instance.group?.key }).level === "on" &&
        takeable(one, sayings)?.isAsked === false &&
        isLetThere(one.instance),
    );
    const allowed = yield* Effect.filter(wanted, ({ instance }) =>
      Effect.map(
        access.evaluate(call, {
          _tag: "Action",
          action: { ...actionOf(instance), detail: instance.about, usual: "allow" },
        }),
        ({ word }) => word === "allow",
      ),
    );
    return allowed.map(({ instance }) => instance.ref);
  });
});
