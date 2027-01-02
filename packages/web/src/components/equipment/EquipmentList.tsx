import { groupsOf } from "@loft/client/choosing/equipmentChoice";
import type { OfThread } from "@loft/client/choosing/equipmentChoice";
import type { KnownEnvironment } from "@loft/client/equipment/environments";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Placed } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { MENTION_ICONS } from "@loft/ui/MentionChip";
import { MenuSearchInput } from "@loft/ui/menu";
import { SearchField, SearchList, SearchRows } from "@loft/ui/SearchList";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import * as SearchWords from "@loft/utils/SearchWords";
import { Settings2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { EnvironmentRow } from "#/components/equipment/EnvironmentRow.tsx";
import { EquipmentRow } from "#/components/equipment/EquipmentRow.tsx";
import { foundNew, NewRows } from "#/components/equipment/NewRows.tsx";
import type { FreshEnvironments } from "#/components/equipment/NewRows.tsx";
import { PickerGroup } from "#/components/equipment/PickerGroup.tsx";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

export interface ShownEquipment {
  readonly all: ReadonlyArray<Placed>;
  readonly settings: Settings.Resolved;
  readonly isBusy: boolean;
  readonly onToggle: (one: Placed) => void;
}

interface ShownEnvironments {
  readonly offered: ReadonlyArray<KnownEnvironment>;
  readonly attached: ReadonlyArray<EnvironmentId>;
  /** Those that were attached as the list was opened. */
  readonly first: ReadonlyArray<EnvironmentId>;
  readonly onToggle: (id: EnvironmentId) => void;
  /** Goes into the folders of one with a key, as into a submenu. */
  readonly onInto: (id: EnvironmentId) => void;
  /** At the end of a row: the way to the folders there. */
  readonly folderOf: (environment: KnownEnvironment) => ReactNode;
}

interface EquipmentListProps {
  readonly label: string;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly environments: ShownEnvironments;
  readonly fresh: FreshEnvironments;
  readonly equipment: ShownEquipment | undefined;
  readonly ofThread: OfThread | undefined;
  /** The environment whose folders one comes back from. */
  readonly from: EnvironmentId | undefined;
  readonly beginsAtEquipment: boolean;
  /** Called as somebody goes to the settings. */
  readonly onLeave: () => void;
}

const NONE: ReadonlyArray<Placed> = [];
const LINK =
  "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-sm text-muted-foreground max-md:h-12 max-md:px-3 outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent";

/** All there is to choose from, found by one search: first the environments, and below them the rest. */
export function EquipmentList({
  label,
  query,
  onQuery,
  environments,
  fresh,
  equipment,
  ofThread,
  from,
  beginsAtEquipment,
  onLeave,
}: EquipmentListProps) {
  const field = useRef<HTMLInputElement>(null);
  /** The first row that is no environment, where the command for those begins. */
  const begin = useRef<HTMLDivElement>(null);
  /** The row that Enter would choose. */
  const highlighted = useRef<string>(undefined);

  const words = SearchWords.of(query);
  const found = environments.offered.filter(({ name }) => SearchWords.areIn(name, words));
  const isFirst = ({ id, machine }: KnownEnvironment) => machine === undefined || environments.first.includes(id);
  const near = found.filter(isFirst);
  const sandboxes = found.filter((one) => !isFirst(one));
  const news = foundNew(fresh, words);
  const groups = groupsOf(equipment?.all ?? NONE, query, ofThread);
  const rest = groups.flatMap(([, own]) => own.map(({ instance }) => instance.ref));
  const rows = [...[...near, ...sandboxes].map(({ id }) => id), ...news.rows, ...rest];

  /** The row that Enter chooses at first, if it is another one than the first. */
  const [beginsAt] = useState(() => {
    const row = from ?? (beginsAtEquipment ? rest[0] : undefined);
    return row !== undefined && rows.indexOf(row) > 0 ? row : undefined;
  });
  const [phase, setPhase] = useState<"drawn" | "ready" | "begun">(beginsAt === undefined ? "begun" : "drawn");
  const [top] = rows;
  // Base UI highlights the first row, and lets nobody name another one. But it stays at one that somebody went to as the
  // rows change: so that row is the second one for a single step down.
  const items =
    phase === "begun" || beginsAt === undefined || top === undefined
      ? rows
      : [top, beginsAt, ...rows.filter((row) => row !== top && row !== beginsAt)];

  useEffect(() => {
    if (phase === "ready") {
      field.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    } else if (phase === "begun") {
      begin.current?.closest("[role=group]")?.scrollIntoView({ block: "start" });
    }
  }, [phase]);

  const drawRow = (environment: KnownEnvironment) => (
    <EnvironmentRow
      key={environment.id}
      environment={environment}
      isAttached={environments.attached.includes(environment.id)}
      ofThread={ofThread}
      onToggle={() => {
        environments.onToggle(environment.id);
      }}
    >
      {environments.folderOf(environment)}
    </EnvironmentRow>
  );

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { selectionStart, value } = event.currentTarget;
    const isPlain = !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey);
    const into = environments.offered.find(({ id }) => id === highlighted.current);
    if (event.key === "ArrowRight" && isPlain && selectionStart === value.length && into !== undefined) {
      event.preventDefault();
      environments.onInto(into.id);
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      className="flex max-h-[inherit] flex-col max-md:min-h-0 max-md:flex-1"
      // Before the list does, which goes on to the next row and keeps the event.
      onKeyDownCapture={({ key, target }) => {
        // From a button beside a row, such as the one to its folders.
        if ((key === "ArrowDown" || key === "ArrowUp") && target !== field.current) {
          field.current?.focus();
        }
      }}
    >
      <SearchList
        items={items}
        words={query}
        onWords={onQuery}
        loops
        onHighlighted={(row) => {
          highlighted.current = row;
          if (phase !== "begun") {
            setPhase(row === beginsAt ? "begun" : "ready");
          }
        }}
      >
        <MenuSearchInput
          ref={field}
          render={<SearchField />}
          // On a phone it would bring the keyboard over what there is.
          autoFocus={from === undefined && !bringsKeyboard()}
          busy={equipment?.isBusy === true}
          aria-label={`Search ${label.toLowerCase()}`}
          placeholder="Add or remove"
          onKeyDown={onKeyDown}
        />
        <SearchRows
          aria-label={label}
          // Around the hidden buttons of its rows, or those below its edge would make the popup scroll too.
          className="relative max-h-128 min-h-0 overflow-y-auto p-1 max-md:max-h-none max-md:flex-1 max-md:px-2"
        >
          {near.length > 0 && (
            <PickerGroup title={equipment === undefined ? undefined : "Environments"}>{near.map(drawRow)}</PickerGroup>
          )}
          {sandboxes.length > 0 && <PickerGroup title="Sandboxes">{sandboxes.map(drawRow)}</PickerGroup>}
          <NewRows {...fresh} {...news} />
          {equipment !== undefined &&
            groups.map(([group, own], index) => (
              <PickerGroup key={group} title={group} isApart={index === 0 && found.length + news.rows.length > 0}>
                {own.map((one) => (
                  <EquipmentRow
                    key={one.instance.ref}
                    ref={one.instance.ref === beginsAt ? begin : undefined}
                    one={one}
                    group={group}
                    ofThread={ofThread}
                    {...equipment}
                  />
                ))}
              </PickerGroup>
            ))}
          {rows.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
        </SearchRows>
      </SearchList>
      {equipment !== undefined && (
        <div className="flex shrink-0 items-center gap-1 border-t p-1">
          <SettingsLink section="environments" className={LINK} onClick={onLeave}>
            <MENTION_ICONS.environment aria-hidden className="size-4 shrink-0" />
            <span className="truncate">Manage environments</span>
          </SettingsLink>
          <SettingsLink section="general" className={LINK} onClick={onLeave}>
            <Settings2Icon aria-hidden className="size-4 shrink-0" />
            <span className="truncate">Equipment settings</span>
          </SettingsLink>
        </div>
      )}
    </div>
  );
}
