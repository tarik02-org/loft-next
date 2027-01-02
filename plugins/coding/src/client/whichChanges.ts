import type { ChangesOf } from "@loft/domain/LineComment";
import type { ProjectId } from "@loft/domain/Project";
import { RepositoryId, Since } from "@loft/domain/Repository";
import { LINES } from "@loft/plugin/client/lineComments";
import type { WantedLines } from "@loft/plugin/client/lineComments";
import { useView } from "@loft/plugin/client/view";
import { useWanted } from "@loft/plugin/client/wanted";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent } from "react";

import { useCheckouts } from "./changes.ts";

const Chosen = Schema.NullOr(RepositoryId);
export const SCOPES: Readonly<Record<Since, string>> = { branch: "Changes", commit: "Uncommitted" };
export const isSince = Schema.is(Since);

/** Which changes of a project somebody looks at: of what repository, and since when. */
export function useWhichChanges(projectId: ProjectId, shown: boolean, wantedLines: WantedLines) {
  const checkouts = useCheckouts(projectId, shown);
  const [chosen, setChosen] = useView("repository", Chosen, null);
  const [since, setSince] = useView("since", Since, "commit");
  const all = checkouts.data ?? [];
  const wanted = useWanted(wantedLines, LINES)?.of;
  const goTo = useEffectEvent((of: ChangesOf | undefined, known: typeof checkouts.data) => {
    if (of?._tag === "Repository" && known?.some(({ id }) => id === of.id) === true) {
      setChosen(of.id);
      setSince(of.since);
    }
  });
  useEffect(() => {
    goTo(wanted, checkouts.data);
  }, [wanted, checkouts.data]);
  return { checkouts, all, current: all.find(({ id }) => id === chosen) ?? all[0], since, setChosen, setSince };
}
