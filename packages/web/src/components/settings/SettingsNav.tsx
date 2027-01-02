import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { Button } from "@loft/ui/button";
import { Keys } from "@loft/ui/kbd";
import { cn } from "@loft/ui/utils";
import { LogOutIcon, SearchIcon, XIcon } from "lucide-react";
import { useId } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { useSignOut } from "@loft/client/auth/auth";
import { useShortcuts } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { useHasNewer } from "@loft/client/queries/updates";
import { NAV } from "#/components/settings/frame.ts";
import type { Group, Page } from "#/components/settings/pages.ts";
import { useRowsOfPhone } from "#/components/frame/appRows.ts";
import { Indicators } from "#/components/frame/PageIndicators.tsx";
import { RowLink } from "#/components/frame/RowLink.tsx";
import { useRowMenu } from "#/components/frame/rowMenu.ts";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { Bar, SETTINGS } from "#/components/phone/Bar.tsx";
import { Holding } from "#/components/phone/Holding.tsx";
import { KEEPS_SCROLL } from "@loft/ui/pages";
import { useArePluginsHere } from "#/plugins/plugins.ts";
import { useHasNewerApp } from "#/host/useHasNewerApp.ts";
import { useIsPhone } from "@loft/ui/useIsPhone";
import type { Hits } from "@loft/ui/useHits";

const ROW =
  "flex h-8 shrink-0 items-center gap-(--sidebar-control-gap) rounded-(--control-radius) px-(--sidebar-row-content-inset) text-sm font-medium outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:h-12 max-md:gap-3.5 max-md:text-base max-md:font-normal max-md:[&_svg]:size-5";

interface PageRowProps {
  readonly projectId?: ProjectId | undefined;
  readonly page: Page;
  readonly isCurrent: boolean;
}

const PageLink = ({
  page: { name, title, icon: Icon },
  isCurrent,
  projectId,
  needsYou = false,
  count,
}: PageRowProps & { readonly needsYou?: boolean; readonly count?: number | undefined }) => (
  <SettingsLink
    projectId={projectId}
    section={name}
    current={isCurrent}
    className={cn(
      ROW,
      isCurrent
        ? "text-sidebar-foreground md:bg-sidebar-row-selected"
        : "text-faint-foreground max-md:text-sidebar-foreground",
    )}
  >
    <Icon className="size-4 shrink-0" />
    <span className="truncate">{title}</span>
    {needsYou && <span role="img" aria-label="Needs you" className="ms-auto size-2 shrink-0 rounded-full bg-warning" />}
    {count !== undefined && (
      <span className="ms-auto text-xs font-normal text-sidebar-muted-foreground tabular-nums">{count}</span>
    )}
  </SettingsLink>
);

const PageRow = ({ page, isCurrent }: PageRowProps) => {
  const [hasNewerThings, hasNewerApp] = [useHasNewer(), useHasNewerApp()];
  const hasNewer = hasNewerThings || hasNewerApp;
  const Count = page.parts.find((part) => part.page.Count !== undefined)?.page.Count;
  if (Count !== undefined) {
    return <Count>{(count) => <PageLink page={page} isCurrent={isCurrent} count={count} />}</Count>;
  }
  return <PageLink page={page} isCurrent={isCurrent} needsYou={page.name === "updates" && hasNewer} />;
};

/** The pages of the app that have no room in the bar. */
function PagesOfPhone() {
  const { others, besides } = useRowsOfPhone();
  const { said, ofRow } = useRowMenu();
  return (
    <div className="flex flex-col gap-0.5">
      {others.map((row) => (
        <Holding key={row.id} title={row.title} entries={() => ofRow(row, besides(row))}>
          {() => (
            <RowLink row={row} className={cn(ROW, "text-sidebar-foreground")}>
              <row.icon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              <Indicators rows={[row]} />
            </RowLink>
          )}
        </Holding>
      ))}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

interface FoundPage extends Omit<Hits, "page"> {
  readonly shown: Page;
}

interface SettingsNavProps {
  readonly projectId?: ProjectId | undefined;
  /** Where one searches. */
  readonly field: RefObject<HTMLInputElement | null>;
  readonly groups: ReadonlyArray<Group>;
  /** The name of the page that is shown. */
  readonly current: string;
  readonly query: string;
  readonly onSearch: (words: string) => void;
  /** The pages with something that was found; nothing while nobody searches. */
  readonly found: ReadonlyArray<FoundPage> | undefined;
  /** Which of these Enter goes to. */
  readonly highlighted: SettingsPageId | undefined;
  readonly onHighlight: (page: SettingsPageId) => void;
  readonly onGo: (page: SettingsPageId) => void;
  /** Goes to the one that is highlighted once it is known. */
  readonly onEnter: () => void;
  /** Whether nothing covers the settings, so that a key may lead to the search. */
  readonly isUncovered: () => boolean;
  readonly className?: string;
  /** On top, on a phone. */
  readonly header: ReactNode;
  readonly inPreset: boolean;
}

/** The pages of the settings under a search over all of them. */
export function SettingsNav({
  projectId,
  field,
  groups,
  current,
  query,
  onSearch,
  found,
  highlighted,
  onHighlight,
  onGo,
  onEnter,
  isUncovered,
  className,
  header,
  inPreset,
}: SettingsNavProps) {
  const listId = useId();
  const signOut = useSignOut();
  const isPhone = useIsPhone();
  const arePluginsHere = useArePluginsHere();
  const { labelOf } = useShortcuts();
  useCommands(
    {
      "settings.search": () => {
        field.current?.focus();
        field.current?.select();
      },
    },
    { isInDialog: true, when: () => isUncovered() && field.current?.checkVisibility() === true },
  );
  // By hand, and not with `@loft/ui/SearchList`: it begins on the best page, which is seldom the first, and Enter may
  // come before anything is found.
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || query.trim() === "") {
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined && found !== undefined) {
      event.preventDefault();
      const index = found.findIndex(({ shown }) => shown.name === highlighted);
      const next = found.at((index + step) % found.length);
      if (next !== undefined) {
        onHighlight(next.shown.name);
      }
    }
    if (event.key === "Enter") {
      event.preventDefault();
      onEnter();
    }
  };
  return (
    <nav aria-label="Settings" className={cn(NAV, "text-sidebar-foreground select-none", className)}>
      {header}
      <div className="shrink-0 p-2 pb-0">
        <label
          data-planned=""
          className="flex h-8 closes-left:ms-8 cursor-text items-center gap-(--sidebar-control-gap) rounded-(--control-radius) px-(--sidebar-row-content-inset) text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover has-focus-visible:bg-sidebar-row-hover max-md:h-11 max-md:bg-sidebar-row-hover"
        >
          <SearchIcon aria-hidden className="size-4 shrink-0" />
          <input
            ref={field}
            type="text"
            role="combobox"
            aria-label="Search settings"
            aria-autocomplete="list"
            aria-expanded={found !== undefined}
            aria-controls={found === undefined ? undefined : listId}
            aria-activedescendant={highlighted === undefined ? undefined : `${listId}-${highlighted}`}
            placeholder="Search settings"
            autoComplete="off"
            value={query}
            className="h-full min-w-0 flex-1 bg-transparent text-sidebar-foreground outline-none placeholder:text-faint-foreground max-md:text-base"
            onChange={({ currentTarget }) => {
              onSearch(currentTarget.value);
            }}
            onKeyDown={press}
          />
          {query === "" ? (
            <span className="max-md:hidden">
              <Keys keys={[labelOf("settings.search")].filter((key) => key !== undefined)} />
            </span>
          ) : (
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label="Clear search"
              onClick={() => {
                onSearch("");
                field.current?.focus();
              }}
            >
              <XIcon className="size-3" />
            </Button>
          )}
        </label>
      </div>
      {found === undefined ? (
        <div
          {...{ [KEEPS_SCROLL]: "settings-list" }}
          data-coming={arePluginsHere ? undefined : ""}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain p-2 pt-3 max-md:pb-32"
        >
          {isPhone && projectId === undefined && !inPreset && <PagesOfPhone />}
          {groups.map(({ title: heading, pages }) => (
            <div
              key={heading ?? pages[0]?.name}
              role={heading === undefined ? undefined : "group"}
              aria-label={heading}
              className="flex flex-col gap-0.5"
            >
              {heading !== undefined && (
                <div
                  aria-hidden
                  className="px-(--sidebar-row-content-inset) pb-0.5 text-xs font-medium text-sidebar-muted-foreground max-md:text-sm"
                >
                  {heading}
                </div>
              )}
              {pages.map((page) =>
                projectId === undefined ? (
                  <PageRow key={page.name} page={page} isCurrent={page.name === current} />
                ) : (
                  <PageLink key={page.name} page={page} isCurrent={page.name === current} projectId={projectId} />
                ),
              )}
            </div>
          ))}
          {projectId === undefined && !inPreset && (
            <button
              type="button"
              disabled={signOut.isPending}
              className={cn(ROW, "mt-auto cursor-pointer text-faint-foreground")}
              onClick={() => {
                signOut.mutate(undefined, { failed: "Couldn't sign out" });
              }}
            >
              <LogOutIcon className="size-4 shrink-0" />
              Sign out
            </button>
          )}
        </div>
      ) : (
        <div
          id={listId}
          role="listbox"
          aria-label="Pages with results"
          className="flex min-h-0 gap-0.5 p-2 pt-3 max-md:overflow-x-auto max-md:overflow-y-hidden max-md:pt-2 max-md:bars-none md:flex-1 md:flex-col md:overflow-y-auto"
        >
          {found.map(({ count, shown: { name, title, icon: Icon } }) => (
            <button
              key={name}
              id={`${listId}-${name}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={name === highlighted}
              className={cn(
                ROW,
                "cursor-pointer text-start",
                name === highlighted ? "bg-sidebar-row-selected text-sidebar-foreground" : "text-faint-foreground",
              )}
              onClick={() => {
                onGo(name);
              }}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate md:flex-1">{title}</span>
              <span className="text-xs font-normal text-sidebar-muted-foreground tabular-nums">{count}</span>
            </button>
          ))}
        </div>
      )}
      {isPhone && projectId === undefined && found === undefined && <Bar at={SETTINGS} />}
    </nav>
  );
}
