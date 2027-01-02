import { MenuItem } from "@loft/ui/menu";
import { SearchIcon } from "lucide-react";

interface FindRowProps {
  /** Nothing where there is nothing to look through yet. */
  readonly onFind: (() => void) | undefined;
}

/** Opens the find bar from a menu, for who has no keys. */
export const FindRow = ({ onFind }: FindRowProps) => (
  <MenuItem disabled={onFind === undefined} onClick={onFind}>
    <SearchIcon />
    Find
  </MenuItem>
);
