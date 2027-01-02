import type { ProjectId } from "@loft/domain/Project";
import { showHidden } from "@loft/domain/hiddenText";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { carry } from "@loft/plugin/kit/carried";
import { ComposerControl, ControlRowsContext } from "@loft/ui/ComposerControl";
import { DiffStat } from "@loft/ui/DiffStat";
import { GlanceRow, GlanceRows, useIsBlockInSight } from "@loft/ui/glance";
import * as PosixPath from "@loft/utils/PosixPath";
import { GitBranchIcon } from "lucide-react";
import { useContext } from "react";

import type { Checkout } from "../Changes.ts";
import { linesOf, useChanges, useCheckouts } from "../client/changes.ts";
import { carriedCheckout } from "../client/changesShown.ts";
import { CHANGES_TAB } from "../client/tabs.ts";
import { RepositoryPicker } from "./RepositoryPicker.tsx";

/** Slower than in the tab with the changes: here it is only a sign that there are some. */
const ASK_AGAIN_MILLISECONDS = 20_000;

/** What is not committed there, in numbers. */
function useUncommitted(id: Checkout["id"], shown: boolean) {
  const { data } = useChanges(id, { since: "commit", counted: "all" }, shown, ASK_AGAIN_MILLISECONDS);
  if (data === undefined) {
    return undefined;
  }
  const { branch, isCut } = data;
  return { branch, isCut, ...linesOf(data) };
}

interface OfProject {
  readonly projectId: ProjectId;
}

/** Under the message field of a thread that works in repositories: which, and what has changed there on a click. */
export function ChangesControl({ projectId }: OfProject) {
  const tabs = useTabs();
  const start = useStart();
  const all = useCheckouts(projectId).data ?? [];
  const isRow = useContext(ControlRowsContext) !== undefined;
  const [first] = all;
  if (all.length > 1) {
    return <RepositoryPicker projectId={projectId} all={all} />;
  }
  return (
    first !== undefined && (
      <ComposerControl
        size="xs"
        title="Changes in the repositories"
        className="max-w-56"
        rowName="Changes"
        leaves
        onClick={() => {
          start(tabs.open(CHANGES_TAB.at({})));
        }}
      >
        <GitBranchIcon className="size-3" />
        {isRow ? (
          <Uncommitted checkout={first} />
        ) : (
          <span className="truncate" data-yields="">
            Changes
          </span>
        )}
      </ComposerControl>
    )
  );
}

function Uncommitted({ checkout: { id } }: { readonly checkout: Checkout }) {
  const changed = useUncommitted(id, true);
  return (
    changed !== undefined && (
      <>
        <span className="truncate">{changed.branch !== null && showHidden(changed.branch)}</span>
        {changed.files > 0 && <DiffStat className="shrink-0" added={changed.added} removed={changed.removed} inline />}
      </>
    )
  );
}

/** Beside the thread, at a glance: the checkouts that the project works in, with what has changed there. */
export const CheckoutRows = ({ projectId }: OfProject) => (
  <GlanceRows
    rows={(useCheckouts(projectId).data ?? []).map((one) => (
      <CheckoutRow key={one.id} projectId={projectId} checkout={one} />
    ))}
    of="repositories"
  />
);

function CheckoutRow({ projectId, checkout }: OfProject & { readonly checkout: Checkout }) {
  const { id, path } = checkout;
  const tabs = useTabs();
  const start = useStart();
  const changed = useUncommitted(id, useIsBlockInSight());
  const branch = changed?.branch ?? undefined;
  return (
    <GlanceRow
      icon={<GitBranchIcon aria-hidden />}
      tip={[path, ...(branch === undefined ? [] : [`Branch ${showHidden(branch)}`])].join("\n")}
      detail={
        changed === undefined || changed.files === 0 ? undefined : (
          <>
            {changed.files}
            {changed.isCut && "+"} {changed.files === 1 ? "file" : "files"}
            <DiffStat added={changed.added} removed={changed.removed} inline />
          </>
        )
      }
      onCarry={(transfer) => {
        carry(transfer, [carriedCheckout(projectId, checkout)]);
      }}
      onClick={() => {
        start(tabs.open(CHANGES_TAB.at({})));
      }}
    >
      {branch === undefined ? PosixPath.name(path) : showHidden(branch)}
    </GlanceRow>
  );
}
