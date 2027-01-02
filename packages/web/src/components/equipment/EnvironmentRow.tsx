import type { OfThread } from "@loft/client/choosing/equipmentChoice";
import type { KnownEnvironment } from "@loft/client/equipment/environments";
import { machineState } from "@loft/client/equipment/machines";
import { folderName } from "@loft/client/files/folders";
import { ENV, refOf } from "@loft/domain/Equipment";
import { Button } from "@loft/ui/button";
import { SearchRow } from "@loft/ui/SearchList";
import { FolderIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ROW } from "#/components/equipment/pickerRow.ts";
import { Ticked } from "#/components/equipment/Ticked.tsx";

interface EnvironmentRowProps {
  readonly environment: KnownEnvironment;
  readonly isAttached: boolean;
  readonly ofThread: OfThread | undefined;
  readonly onToggle: () => void;
  /** At its end: the way to the folders there. */
  readonly children: ReactNode;
}

/** An environment that can be attached. A press does that, or takes it away, and the list stays. */
export function EnvironmentRow({ environment, isAttached, ofThread, onToggle, children }: EnvironmentRowProps) {
  const { id, name, machine, isTurnedOff, canBeAsked } = environment;
  const isOfThread = ofThread?.words.some((word) => word.isHere && word.ref === refOf(ENV, name)) === true;

  return (
    <div className="flex items-center gap-1">
      <SearchRow value={id} aria-checked={isAttached} className={ROW} onClick={onToggle}>
        <Ticked isOn={isAttached} />
        <span className="min-w-12 truncate">{name}</span>
        {/* Of one that is in this thread alone the button beside it says so. */}
        {isAttached && ofThread !== undefined && !isOfThread && (
          <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">In this project</span>
        )}
        {isTurnedOff && <span className="shrink-0 text-xs text-muted-foreground">Turned off</span>}
        {/* One that sleeps wakes by itself as it is needed. */}
        {machine !== undefined && !canBeAsked && machineState(machine).tone !== "asleep" && (
          <span className="shrink-0 text-xs text-muted-foreground">{machineState(machine).word}</span>
        )}
      </SearchRow>
      {isAttached && isOfThread && (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={`Add to the project: ${name}`}
          className="shrink-0 font-normal pointer-coarse:h-10"
          onClick={() => {
            ofThread.forProject.share(refOf(ENV, name));
          }}
        >
          Add to project
        </Button>
      )}
      {children}
    </div>
  );
}

interface FolderButtonProps {
  /** Of the environment. */
  readonly name: string;
  /** Where work begins there; nothing if nobody has said it. */
  readonly path: string | undefined;
  /** Whether it is only a sign while there is none: the names of sandboxes are long, and differ at their end. */
  readonly isShort: boolean;
  /** Whether one comes back to it. */
  readonly hasFocus: boolean;
  readonly onPress: () => void;
}

export const FolderButton = ({ name, path, isShort, hasFocus, onPress }: FolderButtonProps) => (
  <Button
    size="sm"
    variant="ghost-muted"
    autoFocus={hasFocus}
    aria-label={path === undefined ? `Choose a folder on ${name}` : `Folder on ${name}: ${folderName(path)}`}
    title={path ?? (isShort ? "Choose a folder" : undefined)}
    className="max-w-1/2 min-w-0 shrink-0 text-sm font-normal pointer-coarse:h-10"
    onClick={onPress}
  >
    <FolderIcon />
    {(path !== undefined || !isShort) && (
      <span className="truncate">{path === undefined ? "Choose a folder" : folderName(path)}</span>
    )}
  </Button>
);
