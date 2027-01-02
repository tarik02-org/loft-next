import { Autocomplete } from "@base-ui/react/autocomplete";
import type { ReactNode } from "react";

interface SearchListProps {
  /** What the rows are, as they stand there, each by a name of its own: their `value`. */
  readonly items: ReadonlyArray<string>;
  readonly words: string;
  readonly onWords: (words: string) => void;
  /** Whether the first row comes after the last one. */
  readonly loops?: boolean;
  /** Without it none is until somebody goes to one, for a field that says something without them. */
  readonly highlightsFirst?: boolean;
  /** Hears which row Enter would choose, by its `value`. */
  readonly onHighlighted?: (item: string | undefined) => void;
  readonly children: ReactNode;
}

/**
 * Rows under a field that finds them, which are there as long as the field is. One of them is always the one that Enter
 * chooses, the first at first. Who uses it finds the rows and draws them.
 */
export const SearchList = ({
  items,
  words,
  onWords,
  loops = false,
  highlightsFirst = true,
  onHighlighted,
  children,
}: SearchListProps) => (
  <Autocomplete.Root
    // Without `open`, the first Enter would open it.
    inline
    open
    items={items}
    mode="none"
    autoHighlight={highlightsFirst && "always"}
    keepHighlight={highlightsFirst}
    loopFocus={loops}
    value={words}
    onValueChange={onWords}
    onItemHighlighted={onHighlighted}
  >
    {children}
  </Autocomplete.Root>
);

/** The field above the rows, which keeps the focus. */
export const SearchField = ({ onKeyDown, ...props }: Autocomplete.Input.Props) => (
  <Autocomplete.Input
    {...props}
    onKeyDown={(event) => {
      onKeyDown?.(event);
      // They are for the text: a space would choose a row while there is none, and the others go to the ends of the rows.
      if ([" ", "Home", "End"].includes(event.key)) {
        event.preventBaseUIHandler();
      }
      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        // Where nothing was found it would send a form around it.
        event.preventDefault();
      }
    }}
  />
);

/** Around the rows, and what is scrolled. */
export const SearchRows = ({ onKeyDown, ...props }: Autocomplete.List.Props) => (
  <Autocomplete.List
    {...props}
    onKeyDown={(event) => {
      onKeyDown?.(event);
      // On a button beside a row it would choose the highlighted row instead.
      if (event.key === "Enter" && event.target instanceof HTMLButtonElement) {
        event.preventBaseUIHandler();
      }
    }}
  />
);

/**
 * It chooses with `onClick`, also by Enter. The one that Enter chooses has `data-highlighted`. The field tells screen
 * readers which one that is by its ID, so a tooltip around the row may not give it another one.
 */
export const SearchRow = ({ id: _id, ...props }: Autocomplete.Item.Props & { readonly id?: string }) => (
  <Autocomplete.Item {...props} />
);
export const SearchGroup = Autocomplete.Group;
export const SearchGroupLabel = Autocomplete.GroupLabel;

/** How a row looks that has a mark, a name and something said of it. */
export const SEARCH_ROW =
  "group flex min-h-8 max-md:min-h-12 max-md:text-base w-full cursor-pointer items-center gap-2 rounded-sm px-2 text-start text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground";

/** Something that is said among the rows, or in their place. */
export const SearchLine = ({ children }: { readonly children: ReactNode }) => (
  <p className="px-2 py-3 text-center text-xs text-muted-foreground">{children}</p>
);
