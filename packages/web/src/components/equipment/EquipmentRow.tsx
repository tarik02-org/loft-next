import { detailOf, shortName } from "@loft/client/choosing/equipmentChoice";
import type { Group, OfThread } from "@loft/client/choosing/equipmentChoice";
import { LEVELS } from "@loft/client/equipment/equipment";
import { SKILL, kindOf } from "@loft/domain/Equipment";
import { levelIn, saidToPeople } from "@loft/domain/Instance";
import type { Placed } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { Button } from "@loft/ui/button";
import { MENTION_ICONS } from "@loft/ui/MentionChip";
import { SearchRow } from "@loft/ui/SearchList";
import { sourceName } from "@loft/ui/settingsLayout";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import type { Ref } from "react";

import { ROW } from "#/components/equipment/pickerRow.ts";
import { Ticked } from "#/components/equipment/Ticked.tsx";

/** Which place says how usual something is; nothing if none does. */
const saidIn = (settings: Settings.Resolved, { instance }: Placed): string => {
  const { level, source } = levelIn(settings, instance);
  return source === undefined ? "" : `${LEVELS[level]}, from ${sourceName(source)}`;
};

interface EquipmentRowProps {
  readonly one: Placed;
  readonly group: Group;
  readonly ofThread: OfThread | undefined;
  readonly settings: Settings.Resolved;
  readonly isBusy: boolean;
  readonly ref: Ref<HTMLDivElement> | undefined;
  readonly onToggle: (one: Placed) => void;
}

/** A server, a skill or an account that can be brought in, or is there. */
export function EquipmentRow({ one, group, ofThread, settings, isBusy, ref, onToggle }: EquipmentRowProps) {
  const { instance, standing } = one;
  const { problem } = instance;
  const Icon = kindOf(instance.ref) === SKILL ? MENTION_ICONS.skill : MENTION_ICONS.equipment;
  const isHere = standing === "here";
  const isOfThread = group === "In this thread";

  return (
    <div className="group/row flex items-center gap-1">
      <Tip
        isBesideList
        side="right"
        says={[
          `${isHere ? "Remove" : "Add"}: ${shortName(instance)}`,
          saidToPeople(instance),
          saidIn(settings, one),
          problem ?? "",
        ]
          .filter((line) => line !== "")
          .join("\n")}
      >
        <SearchRow
          ref={ref}
          value={instance.ref}
          aria-checked={isHere}
          disabled={isBusy}
          className={ROW}
          onClick={() => {
            onToggle(one);
          }}
        >
          <Ticked isOn={isHere} />
          <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
          <span className="min-w-0 flex-1 truncate">{shortName(instance)}</span>
          <span
            className={cn(
              "max-w-36 shrink-0 truncate text-xs text-muted-foreground",
              problem !== null && "text-warning-foreground",
              // What comes under the pointer takes its place, so that the name stays whole.
              ofThread !== undefined && !isOfThread && "group-hover/row:hidden",
            )}
          >
            {problem === null ? detailOf(one) : "Not working"}
          </span>
        </SearchRow>
      </Tip>
      {ofThread !== undefined && <ForProjectButton one={one} isOfThread={isOfThread} isBusy={isBusy} {...ofThread} />}
    </div>
  );
}

interface ForProjectButtonProps extends OfThread {
  readonly one: Placed;
  /** Whether only the thread has it. */
  readonly isOfThread: boolean;
  readonly isBusy: boolean;
}

/** Beside a row, which is for the thread: the same for all threads of the project, on purpose. */
function ForProjectButton({
  one: { instance, standing },
  isOfThread,
  words,
  isBusy,
  forProject,
}: ForProjectButtonProps) {
  const { ref } = instance;
  // What only the thread sent away, the others still have.
  if (standing === "away" && words.some((word) => word.ref === ref)) {
    return null;
  }
  const isHere = standing === "here";
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={isBusy}
      aria-label={`${isHere && !isOfThread ? "Remove from" : "Add to"} the project: ${shortName(instance)}`}
      className={cn(
        "shrink-0 font-normal",
        // Of the others it is seldom wanted, and would be a wall of the same words.
        !isOfThread && "not-group-hover/row:not-focus-visible:sr-only pointer-coarse:not-sr-only",
      )}
      onClick={() => {
        if (isOfThread) {
          forProject.share(ref);
        } else {
          forProject.say(ref, !isHere);
        }
      }}
    >
      {isHere && !isOfThread ? "Remove from project" : "Add to project"}
    </Button>
  );
}
