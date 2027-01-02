import { parseFragmentId } from "@loft/domain/Reference";
import type { ZoneId } from "@loft/domain/Zone";

import { useProjects, useThreadAtHand, useZones } from "#/queries/lists.ts";
import { zoneLeft } from "#/timeline/forwarding.ts";

/** What a person should know before a message in a zone quotes a place; nothing while it is not known where that is. */
export function useZoneLeft(place: string, to: ZoneId): string | undefined {
  const thread = useThreadAtHand(parseFragmentId(place)?.threadId);
  const from = useProjects().find(({ id }) => id === thread?.projectId)?.zoneId;
  const zones = useZones();
  return from === undefined ? undefined : zoneLeft(zones, from, to);
}
