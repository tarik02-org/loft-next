import * as Effect from "effect/Effect";
import { Button } from "@loft/ui/button";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import type * as Thread from "@loft/domain/Thread";
import { ChevronLeftIcon, ChevronRightIcon, ForwardIcon, GitForkIcon, PencilIcon, Undo2Icon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useContext } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";
import type { MessageChanges } from "@loft/client/drafts/useVersions";
import { useReferring } from "#/components/timeline/useReferring.ts";

/** For a message that no agent has: it goes into the message field again. */
export const TAKE_BACK = { label: "Take back", icon: Undo2Icon } as const;

export function Action({
  label,
  icon: Icon,
  onClick,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onClick: (pressed: { readonly currentTarget: Element }) => void;
}) {
  return (
    <Button size="xs" variant="ghost-muted" aria-label={label} title={label} onClick={onClick}>
      <Icon className="size-3" />
    </Button>
  );
}

interface Place {
  /** Where the message or the answer is. */
  readonly position: number;
  readonly isOwn: boolean;
}

interface ForwardActionProps {
  readonly position: number;
  /** What came with it, by which it is called. */
  readonly names: ReadonlyArray<string>;
}

/** For a message that has only files, as these have menus of their own. */
export function ForwardAction({ position, names }: ForwardActionProps) {
  const refer = useReferring();
  const { forward } = refer([
    { source: { place: { _tag: "Text", position }, path: "/text" }, text: Effect.succeed(names.join(", ")) },
  ]);
  return forward !== false && <Action label={forward.label} icon={ForwardIcon} onClick={forward.onSelect} />;
}

export function MessageActions({ position, isOwn }: Place) {
  const { changes } = useContext(TimelineContext);
  if (changes === undefined) {
    return null;
  }
  return (
    <>
      {!isOwn && (
        <Action
          label="Fork from this answer"
          icon={GitForkIcon}
          onClick={() => {
            changes.fork(position);
          }}
        />
      )}
      {isOwn && (
        <Action
          label="Edit from here"
          icon={PencilIcon}
          onClick={() => {
            changes.edit(position);
          }}
        />
      )}
    </>
  );
}

export const forkEntry = (changes: MessageChanges, position: number): MenuEntry => ({
  label: "Fork from here",
  icon: GitForkIcon,
  onSelect: () => {
    changes.fork(position);
  },
});

export const changeEntries = (
  changes: MessageChanges | undefined,
  { position, isOwn }: Place,
): ReadonlyArray<MenuEntry> =>
  changes === undefined
    ? []
    : [
        "separator",
        isOwn && {
          label: "Edit from here",
          icon: PencilIcon,
          onSelect: () => {
            changes.edit(position);
          },
        },
        forkEntry(changes, position),
      ];

/** From a version without anything, where there is only one other. */
export function BackToSummary({ versions }: { readonly versions: Thread.Versions }) {
  const { changes } = useContext(TimelineContext);
  const [summary] = versions.branchIds;
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => {
        if (summary !== undefined) {
          changes?.choose(summary);
        }
      }}
    >
      Back to the summary
    </Button>
  );
}

/** Which version is shown, always in sight: nothing else says that there are others. */
export function VersionSwitch({ versions }: { readonly versions: Thread.Versions }) {
  const { changes } = useContext(TimelineContext);
  const { shown, branchIds } = versions;
  const step = (by: 1 | -1) => {
    const branchId = branchIds[shown + by];
    return branchId === undefined
      ? undefined
      : () => {
          changes?.choose(branchId);
        };
  };
  const [previous, next] = [step(-1), step(1)];
  return (
    <div role="group" aria-label="Versions" className="flex items-center text-xs text-muted-foreground tabular-nums">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Previous version"
        disabled={previous === undefined}
        onClick={previous}
      >
        <ChevronLeftIcon className="size-3.5" />
      </Button>
      <span aria-label={`Version ${shown + 1} of ${branchIds.length}`}>
        {shown + 1}/{branchIds.length}
      </span>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Next version"
        disabled={next === undefined}
        onClick={next}
      >
        <ChevronRightIcon className="size-3.5" />
      </Button>
    </div>
  );
}
