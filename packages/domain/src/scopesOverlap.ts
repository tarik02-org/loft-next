import type { EntityScope } from "./EntityScope.ts";
import type { ProjectId } from "./ProjectId.ts";
import type { ZoneId } from "./ZoneId.ts";
import { ALL_ZONES, areBothSomewhere, onlyIn } from "./Zones.ts";

interface ProjectPlace {
  readonly zoneId: ZoneId;
  readonly line: ReadonlyArray<ProjectId>;
}

/** A name must mean just one thing wherever it can be chosen. */
export function overlap(one: EntityScope, other: EntityScope, projects: ReadonlyMap<ProjectId, ProjectPlace>): boolean {
  if (one.projectId !== undefined && other.projectId !== undefined) {
    return (
      one.projectId === other.projectId ||
      projects.get(one.projectId)?.line.includes(other.projectId) === true ||
      projects.get(other.projectId)?.line.includes(one.projectId) === true
    );
  }
  const zonesOf = ({ projectId, zones }: EntityScope) => {
    if (projectId === undefined) {
      return zones ?? ALL_ZONES;
    }
    const project = projects.get(projectId);
    return project === undefined ? ALL_ZONES : onlyIn(project.zoneId);
  };
  return areBothSomewhere(zonesOf(one), zonesOf(other));
}
