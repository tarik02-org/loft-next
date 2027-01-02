import { useNow } from "@loft/ui/useNow";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { cn } from "@loft/ui/utils";
import { FolderKanbanIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { useWhereFound } from "@loft/client/finding/useWhereFound";
import type { WhereOptions } from "@loft/client/finding/useWhereFound";
import type { Where } from "@loft/client/projects/projectChoices";

/** The same as somebody else may have kept it. */
type Chosen = { readonly kind: Where["kind"]; readonly id: string };

const keyOf = ({ kind, id }: Chosen) => `${kind} ${id}`;

const LABEL = "Find a thread or a project";
const ICONS = { thread: MessageSquareIcon, project: FolderKanbanIcon };

interface WhereListProps extends WhereOptions {
  /** Nothing is chosen at first without it. */
  readonly value: Chosen | undefined;
  /** What the field says; without it that it finds both. */
  readonly label?: string;
  readonly onPick: (where: Where) => void;
  /** For the found ones. */
  readonly className?: string;
}

/** Threads and projects to choose one from, the last ones used first, with a search. */
export function WhereList({ value, label = LABEL, onPick, className, ...options }: WhereListProps) {
  const [query, setQuery] = useState("");
  const { parts, isNothing } = useWhereFound(options, { query, settled: useSettledDown(query), now: useNow() });
  return (
    <SearchList
      items={parts.flatMap(({ rows }) => rows.map(({ where }) => keyOf(where)))}
      words={query}
      onWords={setQuery}
    >
      <SearchField
        autoFocus
        aria-label={label}
        placeholder={label}
        className="h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder"
      />
      <SearchRows aria-label="Threads and projects" className={cn("max-h-72 overflow-y-auto p-1", className)}>
        {parts.map(({ kind, heading, rows }) => {
          const RowIcon = ICONS[kind];
          return (
            <div key={heading} role="group" aria-label={heading}>
              <p aria-hidden className="px-2 py-1.5 text-xs text-muted-foreground">
                {heading}
              </p>
              {rows.map(({ where, name, within }) => {
                const isChosen = value !== undefined && keyOf(where) === keyOf(value);
                return (
                  <SearchRow
                    key={where.id}
                    value={keyOf(where)}
                    aria-selected={isChosen}
                    className={cn(
                      "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-sm outline-none data-highlighted:bg-accent",
                      isChosen && "font-medium",
                    )}
                    onClick={() => {
                      onPick(where);
                    }}
                  >
                    <RowIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {within !== "" && (
                      <span className="max-w-1/2 truncate text-xs text-muted-foreground">{within}</span>
                    )}
                  </SearchRow>
                );
              })}
            </div>
          );
        })}
        {isNothing && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
      </SearchRows>
    </SearchList>
  );
}
