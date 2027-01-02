import { aboutLevel } from "@loft/client/settings/levelWords";
import type { LevelId } from "@loft/domain/LevelId";
import { LevelIcon } from "@loft/ui/LevelIcon";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTextButton,
  MenuTextLink,
  MenuTrigger,
} from "@loft/ui/menu";
import type { ReactNode } from "react";

import { useLevelNow } from "@loft/client/choosing/levelNow";
import type { LevelChoice } from "@loft/client/choosing/levelNow";
import { InThisTurn } from "#/components/levels/InThisTurn.tsx";

interface LevelPickerProps extends LevelChoice {
  /** Of the line that it is, among others for the model. */
  readonly className: string;
  /** What stands at the end of that: what is chosen, and that there is more. */
  readonly end: (now: ReactNode) => ReactNode;
  readonly isOpenAtFirst?: boolean;
  /** Somebody goes to the settings from it: what it is in closes. */
  readonly onLeave: () => void;
}

/** How far the agent of a thread goes: a line that opens the list. */
export function LevelPicker({
  className,
  end,
  own,
  above,
  ofAgents,
  turn,
  isOpenAtFirst = false,
  onLeave,
  onChange,
}: LevelPickerProps) {
  const { visible, chosen, asAbove, from, heldBy, others } = useLevelNow({ own, above, ofAgents, turn });
  return (
    <Menu defaultOpen={isOpenAtFirst}>
      <MenuTrigger
        render={
          <button type="button" aria-label={`Permissions: ${others?.words ?? chosen.name}`} className={className} />
        }
      >
        <span className="shrink-0">Permissions</span>
        {end(
          <>
            <LevelIcon level={chosen.id} />
            <span className="min-w-0 truncate">{chosen.name}</span>
          </>,
        )}
      </MenuTrigger>
      <MenuPopup align="end" side="top" className="w-80">
        {visible.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">All levels are hidden.</p>}
        <MenuRadioGroup
          value={chosen.id}
          onValueChange={(id: LevelId) => {
            onChange(id);
          }}
        >
          {visible.map((level) => (
            <MenuRadioItem disabled={above?.source.enforced} key={level.id} value={level.id} closeOnClick>
              <span className="flex gap-2">
                <LevelIcon level={level.id} className="mt-1" />
                <span className="grid min-w-0">
                  <span>{level.name}</span>
                  <span className="text-xs text-muted-foreground">{aboutLevel(level)}</span>
                </span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {heldBy !== "" && <p className="px-2 py-1 text-xs text-pretty text-muted-foreground">{heldBy}</p>}
        {others !== undefined && (
          <InThisTurn
            others={others}
            className="px-2 py-1"
            link={(link) => <MenuTextLink render={link} />}
            button={(button) => <MenuTextButton key="limit" render={button} />}
            onLeave={onLeave}
          />
        )}
        {(own !== undefined || from !== undefined) && <MenuSeparator />}
        {own !== undefined && !above?.source.enforced && (
          <MenuItem
            onClick={() => {
              onChange(null);
            }}
          >
            {asAbove}
          </MenuItem>
        )}
        {from !== undefined && (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {from}
            {above?.source.enforced && " · Enforced"}
          </p>
        )}
      </MenuPopup>
    </Menu>
  );
}
