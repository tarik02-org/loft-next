import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { Zone, ZoneId } from "@loft/domain/Zone";

/** What a person should know before words go where their zone does not reach; nothing if they stay in it. */
export function zoneLeft(
  zones: ReadonlyArray<Pick<Zone, "id" | "name">>,
  from: ZoneId,
  to: ZoneId,
): string | undefined {
  const nameOf = (zoneId: ZoneId) => zones.find(({ id }) => id === zoneId)?.name ?? "";
  return from === to ? undefined : `This moves it from the zone ${nameOf(from)} to ${nameOf(to)}.`;
}

/** Projects that a new thread is begun in: not one that is only the place of a thread, and is called as that is. */
export function placesForNew<Listed extends Pick<Project, "id" | "parentId" | "name">>(
  projects: ReadonlyArray<Listed>,
  threads: ReadonlyArray<Pick<Thread, "projectId" | "title">>,
): ReadonlyArray<Listed> {
  const parents = new Set(projects.map(({ parentId }) => parentId));
  const threadsOf = Map.groupBy(threads, ({ projectId }) => projectId);
  return projects.filter(({ id, name }) => {
    const [first, ...others] = threadsOf.get(id) ?? [];
    return parents.has(id) || others.length > 0 || first?.title !== name;
  });
}
