import { OpenThreads } from "@loft/client/thread/OpenThreads";
import { useFork } from "@loft/plugin/client/effects";
import { useService } from "@loft/plugin/host/services";
import { byId } from "@loft/domain/projectTree";
import { MAX_WORDS } from "@loft/domain/Search";
import type { Thread } from "@loft/domain/Thread";
import type { Offer } from "@loft/plugin/client/Command";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import { DialogTitle } from "@loft/ui/dialog";
import { Modal } from "@loft/ui/dialogs";
import { Keys } from "@loft/ui/kbd";
import { ListOutline } from "@loft/ui/Outline";
import { Spinner } from "@loft/ui/spinner";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, FolderKanbanIcon, SearchIcon } from "lucide-react";
import { Fragment, useDeferredValue, useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

import { useShortcuts } from "@loft/client/commands/context";
import { groupsOf } from "@loft/client/commands/groups";
import { shownKeys } from "@loft/client/commands/keys";
import type { Listed } from "@loft/client/commands/offers";
import { useGroups, useProjects, useZones } from "@loft/client/queries/lists";
import { lookAhead } from "#/dock/lookAhead.ts";
import { SearchResults } from "#/components/search/SearchResults.tsx";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { SettingsEntries } from "#/components/settings/SettingsEntries.tsx";
import { projectWork, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { titled, useAllFound, useSearching } from "@loft/client/finding/searching";
import type { Result, SearchFilters } from "@loft/client/search/search";
import type { SettingsEntry } from "#/components/search/settingsEntry.ts";
import { keyOfResult, keyOfThread } from "@loft/client/search/targets";
import type { Target } from "@loft/client/search/targets";
import { SETTLED_OR_NOT, WHO } from "@loft/client/search/words";
import { fullName } from "@loft/client/projects/threadList";
import { takeTyped } from "@loft/ui/standIn";
import { useSettledDown } from "@loft/ui/useSettledDown";

interface FilterProps<Value> {
  readonly label: string;
  readonly value: Value | null;
  readonly options: ReadonlyArray<{ readonly value: Value | null; readonly label: string }>;
  readonly onChange: (value: Value | null) => void;
}

function Filter<Value>({ label, value, options, onChange }: FilterProps<Value>) {
  const chosen = options.find((option) => option.value === value);
  return (
    <MenuButton
      render={
        <Button
          size="xs"
          variant={value === null ? "ghost-muted" : "secondary"}
          aria-label={`${label}: ${chosen?.label ?? ""}`}
        />
      }
      entries={options.map((option) => ({
        label: option.label,
        ...(option.value === value ? { icon: CheckIcon } : {}),
        onSelect: () => {
          onChange(option.value);
        },
      }))}
    >
      <span className="max-w-40 truncate">{chosen?.label}</span>
      <ChevronDownIcon className="size-3.5" />
    </MenuButton>
  );
}

function Filters({
  value,
  onChange,
}: {
  readonly value: SearchFilters;
  readonly onChange: (value: SearchFilters) => void;
}) {
  const groups = useGroups();
  const projects = useProjects();
  const zones = useZones();
  const known = byId(projects);
  const { who, projectId, zoneId, settled } = value;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:bars-none">
      <Filter
        label="Said by"
        value={who}
        options={WHO}
        onChange={(next) => {
          onChange({ ...value, who: next });
        }}
      />
      <Filter
        label="Threads"
        value={settled}
        options={SETTLED_OR_NOT}
        onChange={(next) => {
          onChange({ ...value, settled: next });
        }}
      />
      {groups.length > 0 && (
        <Filter
          label="Project"
          value={projectId}
          options={[
            { value: null, label: "All projects" },
            ...groups.map(({ id }) => ({ value: id, label: fullName(known, id) })),
          ]}
          onChange={(next) => {
            onChange({ ...value, projectId: next });
          }}
        />
      )}
      {zones.length > 1 && (
        <Filter
          label="Zone"
          value={zoneId}
          options={[{ value: null, label: "All zones" }, ...zones.map(({ id, name }) => ({ value: id, label: name }))]}
          onChange={(next) => {
            onChange({ ...value, zoneId: next });
          }}
        />
      )}
    </div>
  );
}

export interface SearchDialogProps {
  /** Those that could be done when it was opened. */
  readonly commands: ReadonlyArray<Listed>;
  /** Whether it begins with these alone. */
  readonly isForCommands: boolean;
  readonly onClose: () => void;
}

/** Finds threads, what was said in them, projects, what can be done now, and all that is in the settings. */
export const SearchDialog = (props: SearchDialogProps) => (
  <SettingsEntries>{(entries) => <Search entries={entries} {...props} />}</SettingsEntries>
);

interface SearchProps extends SearchDialogProps {
  readonly entries: ReadonlyArray<SettingsEntry>;
}

interface RowProps {
  readonly id: string;
  readonly isChosen: boolean;
  readonly icon?: ReactNode;
  readonly title: string;
  /** Where it is, or its keys. */
  readonly end: ReactNode;
  readonly onPoint: () => void;
  readonly onOpen: () => void;
}

/** All but threads and what was said in them. */
const Row = ({ id, isChosen, icon, title, end, onPoint, onOpen }: RowProps) => (
  <button
    id={id}
    type="button"
    role="option"
    tabIndex={-1}
    aria-selected={isChosen}
    className={cn(
      "flex min-h-9 w-full cursor-pointer max-sm:min-h-12 max-sm:text-base items-center gap-2.5 rounded-md px-2.5 py-1 text-start text-sm",
      isChosen && "bg-accent",
    )}
    onPointerMove={onPoint}
    onClick={onOpen}
  >
    {icon}
    <span className="min-w-0 flex-1 truncate">{title}</span>
    <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">{end}</span>
  </button>
);

const Heading = ({ children }: { readonly children: string }) => (
  <p role="presentation" className="px-2.5 pt-3 pb-1 text-start text-xs font-medium text-muted-foreground first:pt-1">
    {children}
  </p>
);

const HEADINGS = { Project: "Threads", Thread: "Threads", Command: "Commands", Setting: "Settings" } as const;

/** Without words, it has the last threads. */
function Search({ entries, commands, isForCommands, onClose }: SearchProps) {
  const { changed, platform, kept: keptKeys, partsOf } = useShortcuts();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const now = useNow();
  const isPhone = useIsPhone();
  const listId = useId();
  const searching = useSearching(isForCommands);
  const { words, isToDo, isSearching, filters, setHighlighted } = searching;
  /** Not before the dialog is gone: it gives the focus back as it closes, and what is done may move it. */
  const toRun = useRef<Offer>(undefined);
  useEffect(
    () => () => {
      toRun.current?.run();
    },
    [],
  );
  const openThread = (thread: Thread) => {
    void navigate({ to: "/threads/$threadId", params: { threadId: thread.id } });
  };
  const onChoose = (target: Target<SettingsEntry>) => {
    switch (target._tag) {
      case "Project":
        void navigate(projectWork(target.found.project.id));
        break;
      case "Thread":
        openThread(target.thread);
        break;
      case "Command":
        toRun.current = target.listed.offer;
        break;
      case "Said":
        openThread(target.result.thread);
        break;
      case "Setting": {
        const { page, row, run } = target.entry;
        if (run === undefined) {
          openSettings(page, row);
        } else {
          run();
        }
        break;
      }
    }
    onClose();
  };
  const asked = useDeferredValue(useSettledDown(searching.toAsk));
  const { found, kinds, targets, chosen, choose, step, enter, isFetching, isWaiting, error, isCut } = useAllFound({
    searching,
    asked,
    commands,
    entries,
    now,
    onChoose,
  });
  const threadId =
    chosen?._tag === "Thread" ? chosen.thread.id : chosen?._tag === "Said" ? chosen.result.thread.id : undefined;
  const threads = useService(OpenThreads);
  useFork(() => (threadId === undefined ? undefined : lookAhead(threads, threadId)), [threads, threadId]);
  const places = new Map(targets.map(({ key }, nth) => [key, nth]));
  const idOf = (key: string) => `${listId}-${places.get(key)}`;
  const openResult = (result: Result) => {
    choose({ _tag: "Said", key: keyOfResult(result), result });
  };
  /** What stands before one, what it is called and what is at its end. */
  const lookOf = (target: Target<SettingsEntry>): Pick<RowProps, "icon" | "title" | "end"> | undefined => {
    switch (target._tag) {
      case "Project":
        return {
          icon: <FolderKanbanIcon aria-label="Project" className="size-4 shrink-0 text-icon-muted" />,
          title: target.found.project.name,
          end: target.found.within,
        };
      case "Command": {
        const [key] = shownKeys(target.listed.command, changed, keptKeys, platform);
        return {
          title: target.listed.command.title,
          end: key !== undefined && <Keys keys={partsOf(key)} className="max-sm:hidden" />,
        };
      }
      case "Setting": {
        const { icon: Icon, title, place } = target.entry;
        return { icon: <Icon className="size-4 shrink-0 text-icon-muted" />, title, end: place };
      }
      case "Thread":
      case "Said":
        return undefined;
    }
  };
  /** Of commands, only these where they are given. */
  const rowsOf = (tag: Target<SettingsEntry>["_tag"], commandIds?: ReadonlySet<string>) =>
    targets.map((target) => {
      const isWanted =
        target._tag === tag && (target._tag !== "Command" || commandIds?.has(target.listed.command.id) !== false);
      const look = isWanted ? lookOf(target) : undefined;
      return (
        look && (
          <Row
            key={target.key}
            id={idOf(target.key)}
            isChosen={target === chosen}
            {...look}
            onPoint={() => {
              setHighlighted(target.key);
            }}
            onOpen={() => {
              choose(target);
            }}
          />
        )
      );
    });
  return (
    <Modal
      className="max-sm:h-[calc(var(--phone-height,100dvh)-max(--spacing(12),var(--safe-top,0px)))] sm:max-w-2xl"
      onClose={onClose}
    >
      <DialogTitle className="sr-only">Search</DialogTitle>
      <label
        ref={SPOTS.searchField.ref}
        className="flex h-12 shrink-0 cursor-text max-sm:h-14 items-center gap-2.5 border-b ps-4 pe-12 closes-left:ps-12 closes-left:pe-4"
      >
        {isFetching ? (
          <Spinner aria-hidden size="md" tone="muted" className="shrink-0" />
        ) : (
          <SearchIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        )}
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={chosen && idOf(chosen.key)}
          aria-label="Search threads"
          placeholder={isPhone ? "Search" : "Search what was said, commands, threads, projects and settings"}
          maxLength={MAX_WORDS}
          value={words}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder"
          onFocus={({ currentTarget }) => {
            const typed = takeTyped();
            if (typed !== "") {
              searching.type(isToDo ? words + typed : typed);
            } else if (!isToDo) {
              // The last words are there again, and typing replaces them.
              currentTarget.select();
            }
          }}
          onChange={(event) => {
            searching.type(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            const by = ({ ArrowDown: 1, ArrowUp: -1 } as const)[event.key];
            if (by !== undefined) {
              event.preventDefault();
              const next = step(by);
              if (next !== undefined) {
                document.getElementById(idOf(next.key))?.scrollIntoView({ block: "nearest" });
              }
            }
            if (event.key !== "Enter" || event.nativeEvent.isComposing || chosen === undefined) {
              return;
            }
            event.preventDefault();
            enter();
          }}
        />
      </label>
      {/* As large with the filters as without them. */}
      <div className="flex h-105 max-h-[65vh] flex-col max-sm:h-auto max-sm:max-h-none max-sm:min-h-0 max-sm:flex-1">
        {!isToDo && <Filters value={filters} onChange={searching.filter} />}
        <div
          id={listId}
          role="listbox"
          aria-label="Results"
          className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-2"
        >
          {isToDo
            ? groupsOf(found.commands.map(({ command }) => command)).map(({ title, commands: own }) => (
                <Fragment key={title}>
                  <Heading>{title}</Heading>
                  {rowsOf("Command", new Set(own.map(({ id }) => id)))}
                </Fragment>
              ))
            : kinds.map((together) => {
                const [first] = together;
                const isThere = targets.some(({ _tag }) => together.some((kind) => kind === _tag));
                return first === undefined || !isThere ? null : (
                  <Fragment key={HEADINGS[first]}>
                    <Heading>{HEADINGS[first]}</Heading>
                    {together.map((kind) =>
                      kind === "Thread" ? (
                        <SearchResults
                          key={kind}
                          idOf={idOf}
                          results={found.threads.map(titled)}
                          keyOf={({ thread }) => keyOfThread(thread)}
                          words={SearchWords.of(words)}
                          highlighted={chosen?.key}
                          onHighlight={setHighlighted}
                          onOpen={openResult}
                        />
                      ) : (
                        <Fragment key={kind}>{rowsOf(kind)}</Fragment>
                      ),
                    )}
                  </Fragment>
                );
              })}
          {isSearching && (found.results.length > 0 || isWaiting) && <Heading>Said</Heading>}
          <SearchResults
            idOf={idOf}
            results={found.results}
            words={isSearching ? SearchWords.of(words) : []}
            highlighted={chosen?.key}
            onHighlight={setHighlighted}
            onOpen={openResult}
          />
          {isWaiting && <ListOutline />}
          {targets.length === 0 && !isWaiting && error === null && (
            <p className="py-10 text-center text-sm text-muted-foreground">No results</p>
          )}
          {error !== null && isSearching && (
            <p className="py-10 text-center text-sm text-error-foreground">{error.message}</p>
          )}
          {isCut && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">There is more. Other or more words find less.</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
