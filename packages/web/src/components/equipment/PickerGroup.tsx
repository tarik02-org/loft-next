import { SearchGroup, SearchGroupLabel } from "@loft/ui/SearchList";
import { cn } from "@loft/ui/utils";
import type { ReactNode } from "react";

interface PickerGroupProps {
  /** None where it says no more than the list. */
  readonly title?: string | undefined;
  /** Whether a line parts it from what is above it. */
  readonly isApart?: boolean;
  readonly children: ReactNode;
}

/** Rows of the list that belong together, below their title. */
export const PickerGroup = ({ title, isApart = false, children }: PickerGroupProps) => (
  <SearchGroup className={cn(isApart && "mt-1 border-t pt-1")}>
    {title !== undefined && (
      <SearchGroupLabel className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground max-md:px-3 max-md:pt-3 max-md:text-sm">
        {title}
      </SearchGroupLabel>
    )}
    {children}
  </SearchGroup>
);
