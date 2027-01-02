import { showHidden } from "@loft/domain/hiddenText";
import type { ProjectId } from "@loft/domain/Project";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { ComposerPicker, ControlRowsContext } from "@loft/ui/ComposerControl";
import { DiffStat } from "@loft/ui/DiffStat";
import { MenuSearchInput } from "@loft/ui/menu";
import { ListOutline } from "@loft/ui/Outline";
import { STEP, stepAlong } from "@loft/ui/stepAlong";
import { Tip } from "@loft/ui/Tip";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";
import { ChevronDownIcon, GitBranchIcon } from "lucide-react";
import { useContext, useEffect, useState } from "react";

import type { Checkout } from "../Changes.ts";
import { linesOf, useChangesIn } from "../client/changes.ts";
import { CHANGES_TAB } from "../client/tabs.ts";
import { wantedCheckout } from "../client/wantedCheckout.ts";

/** As many as are in sight without scrolling. With more, the list has a search. */
const AT_A_LOOK = 10;

/** So long the list waits for Git, which says what comes first. Nothing moves once it is there. */
const PATIENCE_MILLISECONDS = 3000;

interface RepositoryPickerProps {
  readonly projectId: ProjectId;
  readonly all: ReadonlyArray<Checkout>;
}

/** Under the message field of a thread that works in several repositories: each leads to its changes. */
export function RepositoryPicker({ projectId, all }: RepositoryPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const isPhone = useIsPhone();
  const closeRows = useContext(ControlRowsContext);
  const tabs = useTabs();
  const start = useStart();
  const words = `${all.length} repositories`;

  return (
    <ComposerPicker
      open={isOpen}
      onOpenChange={setIsOpen}
      control={{ "aria-label": words, className: "max-w-56", rowName: "Changes" }}
      trigger={
        <>
          <GitBranchIcon aria-hidden className="size-3" />
          <span className="truncate">{words}</span>
          <ChevronDownIcon className="size-3.5" />
        </>
      }
      tip={{ says: "Changes in the repositories" }}
      popup={{ className: "w-96 max-w-[calc(100vw-2rem)]", onKeyDown: stepAlong }}
      sheet={isPhone && { label: "Repositories", isWhole: all.length > AT_A_LOOK }}
    >
      {isPhone && <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold">Repositories</h2>}
      <RepositoryRows
        all={all}
        onChoose={({ one: { id }, lines }) => {
          setIsOpen(false);
          closeRows?.();
          wantedCheckout.want(projectId, { id, ...(lines === undefined ? {} : { since: "commit" }) });
          start(tabs.open(CHANGES_TAB.at({})));
        }}
      />
    </ComposerPicker>
  );
}

/** What tells one from others of the same name: its environment, or the folder that it is in. */
function whereOf(one: Checkout, all: ReadonlyArray<Checkout>): string | undefined {
  const alike = all.filter(({ id, path }) => id !== one.id && PosixPath.name(path) === PosixPath.name(one.path));
  return alike.length === 0
    ? undefined
    : alike.some(({ environmentId }) => environmentId === one.environmentId)
      ? PosixPath.parent(one.path)
      : one.environment;
}

interface RepositoryRow {
  readonly one: Checkout;
  readonly where: string | undefined;
  readonly branch: string;
  /** What is not committed there; nothing if all is, or nobody knows yet. */
  readonly lines: ReturnType<typeof linesOf> | undefined;
}

interface RepositoryRowsProps {
  readonly all: ReadonlyArray<Checkout>;
  readonly onChoose: (row: RepositoryRow) => void;
}

function RepositoryRows({ all, onChoose }: RepositoryRowsProps) {
  const [query, setQuery] = useState("");
  const changes = useChangesIn(
    all.map(({ id }) => id),
    true,
  );
  const rows = all.map((one, index): RepositoryRow => {
    const data = changes[index]?.data;
    const branch = data?.branch ?? undefined;
    return {
      one,
      where: whereOf(one, all),
      branch: branch === undefined ? "" : showHidden(branch),
      lines: data === undefined || data.files.length === 0 ? undefined : linesOf(data),
    };
  });

  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsLate(true);
    }, PATIENCE_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  const isComing = changes.some(({ isFetching }) => isFetching);
  const [order, setOrder] = useState<ReadonlyArray<Checkout["id"]>>();
  if (order === undefined && (!isComing || isLate)) {
    const rank = ({ one, lines }: RepositoryRow) => (lines === undefined ? 2 : 0) + (one.isMain ? 0 : 1);
    setOrder(rows.toSorted((a, b) => rank(a) - rank(b)).map(({ one }) => one.id));
  }
  if (order === undefined) {
    return <ListOutline rows={all.length} className="[--row-height:--spacing(11)]" />;
  }

  const placeOf = (id: Checkout["id"]) => (order.includes(id) ? order.indexOf(id) : order.length);
  const isSearched = all.length > AT_A_LOOK;
  const words = SearchWords.of(isSearched ? query : "");
  const found = rows
    .filter(({ one: { path, environment }, where = "", branch }) =>
      SearchWords.areIn(`${PosixPath.name(path)} ${where} ${environment} ${branch}`, words),
    )
    .toSorted((a, b) => placeOf(a.one.id) - placeOf(b.one.id));
  const [nearest] = found;

  return (
    <div className="flex max-h-[inherit] flex-col max-md:min-h-0 max-md:flex-1">
      {isSearched && (
        <MenuSearchInput
          {...STEP}
          autoFocus={!bringsKeyboard()}
          aria-label="Search repositories"
          placeholder="Search"
          value={query}
          onChange={({ currentTarget }) => {
            setQuery(currentTarget.value);
          }}
          onKeyDown={({ key, nativeEvent }) => {
            if (key === "Enter" && !nativeEvent.isComposing && nearest !== undefined) {
              onChoose(nearest);
            }
          }}
        />
      )}
      <div
        role="group"
        aria-label="Repositories"
        className="max-h-120 min-h-0 overflow-y-auto p-1 max-md:max-h-none max-md:px-2"
      >
        {found.map((row) => {
          const { one, where, branch, lines } = row;
          return (
            <Tip key={one.id} isBesideList side="right" says={`${one.path}\n${one.environment}`}>
              <button
                {...STEP}
                type="button"
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm outline-none hover:bg-accent focus-visible:bg-accent max-md:min-h-14 max-md:gap-3 max-md:px-3 max-md:text-base"
                onClick={() => {
                  onChoose(row);
                }}
              >
                <span className="grid min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate">{PosixPath.name(one.path)}</span>
                    {where !== undefined && <span className="truncate text-xs text-muted-foreground">{where}</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground max-md:text-sm">{branch}</span>
                </span>
                {lines !== undefined && (
                  <DiffStat className="shrink-0 text-xs" added={lines.added} removed={lines.removed} inline />
                )}
              </button>
            </Tip>
          );
        })}
        {nearest === undefined && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
      </div>
    </div>
  );
}
