import type { ProjectId } from "@loft/domain/Project";
import type { RepositoryId, Since } from "@loft/domain/Repository";
import { asking } from "@loft/plugin/client/ask";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";

import type { Changes, Counted } from "../Changes.ts";
import { useCoding } from "./coding.ts";
import type { Coding } from "./coding.ts";

const CHANGES = "coding/changes";
export const PATCH = [CHANGES, "patch"] as const;

export interface WantedChanges {
  readonly since: Since;
  readonly counted: Counted;
}

/** The checkouts that a project shows. Nothing tells of another one, so it is asked now and then. */
export function useCheckouts(projectId: ProjectId, shown = true) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [CHANGES, "checkouts", projectId],
    queryFn: asking(() => client.checkouts({ projectId })),
    enabled: shown,
    refetchInterval: 10_000,
  });
}

/** How much is changed there, in numbers. */
export function linesOf({ files }: Changes) {
  const sum = (side: "added" | "removed") => files.reduce((total, file) => total + (file[side] ?? 0), 0);
  return { files: files.length, added: sum("added"), removed: sum("removed") };
}

/** Git is asked in the environment, so only while somebody looks. */
const changesQuery = (
  { client }: Coding,
  checkoutId: RepositoryId,
  wanted: WantedChanges,
  shown: boolean,
  refetchInterval: number,
) =>
  queryOptions({
    queryKey: [CHANGES, checkoutId, wanted],
    queryFn: asking(() => client.changes({ checkoutId, ...wanted })),
    enabled: shown,
    refetchInterval,
    retry: false,
  });

export const useChanges = (checkoutId: RepositoryId, wanted: WantedChanges, shown: boolean, everyMilliseconds = 4000) =>
  useQuery(changesQuery(useCoding(), checkoutId, wanted, shown, everyMilliseconds));

const UNCOMMITTED: WantedChanges = { since: "commit", counted: "all" };

interface Known {
  readonly data: Changes | undefined;
  readonly isFetching: boolean;
}
/** Only what is drawn of several answers: these are the same things again as long as they say the same. */
const known = (results: ReadonlyArray<Known>): ReadonlyArray<Known> =>
  results.map(({ data, isFetching }) => ({ data, isFetching }));

/** What is not committed in these, as the tab with the changes asks for it. */
export function useChangesIn(checkoutIds: ReadonlyArray<RepositoryId>, shown: boolean) {
  const coding = useCoding();
  return useQueries({
    queries: checkoutIds.map((id) => changesQuery(coding, id, UNCOMMITTED, shown, 8000)),
    combine: known,
  });
}
