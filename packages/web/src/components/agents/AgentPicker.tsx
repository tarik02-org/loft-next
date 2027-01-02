import type { AgentChoice } from "@loft/client/choosing/agentNow";
import { useCommands } from "@loft/client/commands/offers";
import { meant } from "@loft/client/commands/slash";
import type { AgentId } from "@loft/domain/AgentId";
import { ComposerControl, ComposerPicker, ControlRowsContext } from "@loft/ui/ComposerControl";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Sheet } from "@loft/ui/Sheet";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, ChevronDownIcon, CircleDashedIcon, Settings2Icon, UserRoundIcon } from "lucide-react";
import { useContext, useState } from "react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { useConversation } from "#/dock/panel.ts";

const NOBODY = "No agent";
/** The row for that. */
const NOBODY_ROW = "nobody";

/** What it is opened with; nothing while it is closed. */
type Opened = string | undefined;

interface AgentPickerProps extends AgentChoice {
  /**
   * On a phone it stands in two places: `control` is the button, folded away with what else the thread works with, and
   * `command` is for `/agent`, where that is not folded away.
   */
  readonly part?: "control" | "command";
}

/** Who does the work of a thread, beside the model. Nothing as long as there is nobody to choose. */
export function AgentPicker({ part, offered, chosen, onChange }: AgentPickerProps) {
  const [opened, setOpened] = useState<Opened>();
  const closeRows = useContext(ControlRowsContext);
  const isRow = closeRows !== undefined;
  const isPhone = useIsPhone();
  const { isInSight } = useConversation();
  const canChoose = onChange !== undefined && (offered.length > 0 || chosen !== undefined);
  useCommands(
    {
      "agent.choose":
        canChoose && part !== "control"
          ? (called) => {
              const one = called === undefined ? undefined : meant(offered, called.text, ({ name }) => [name]);
              if (one === undefined) {
                setOpened(opened === undefined ? (called?.text ?? "") : undefined);
              } else {
                onChange(one.id);
              }
            }
          : undefined,
    },
    { when: isInSight, isInDialog: opened !== undefined },
  );

  if (!canChoose && chosen === undefined) {
    return null;
  }
  const name = chosen?.name ?? NOBODY;
  const said = (
    <>
      <UserRoundIcon aria-hidden className="size-3" />
      <span className={cn("truncate", chosen !== undefined && !isRow && "text-foreground/80")}>{name}</span>
    </>
  );
  const control = {
    "aria-label": `Agent: ${chosen?.name ?? "none"}`,
    className: "max-w-40 min-w-0 shrink",
    rowName: "Agent",
  };
  if (!canChoose) {
    return part === "command" ? null : (
      <ComposerControl size="xs" {...control} disabled>
        {said}
      </ComposerControl>
    );
  }

  const list = (
    <AgentList
      begins={opened ?? ""}
      offered={offered}
      chosen={chosen}
      onPick={(id) => {
        setOpened(undefined);
        if (id !== (chosen?.id ?? null)) {
          onChange(id);
        }
      }}
      onLeave={() => {
        setOpened(undefined);
        closeRows?.();
      }}
    />
  );
  const setOpen = (isOpen: boolean) => {
    setOpened(isOpen ? "" : undefined);
  };
  return part === "command" ? (
    <Sheet open={opened !== undefined} label="Agent" onOpenChange={setOpen}>
      {list}
    </Sheet>
  ) : (
    <ComposerPicker
      open={opened !== undefined}
      onOpenChange={setOpen}
      control={control}
      trigger={
        <>
          {said}
          <ChevronDownIcon className="size-3.5" />
        </>
      }
      tip={{ whenCut: true, says: name }}
      sheet={isPhone && { label: "Agent" }}
      popup={{ width: "md", align: "end" }}
    >
      {list}
    </ComposerPicker>
  );
}

interface AgentListProps extends Pick<AgentChoice, "offered" | "chosen"> {
  readonly begins: string;
  readonly onPick: (id: AgentId | null) => void;
  /** Somebody goes to where agents are set up. */
  readonly onLeave: () => void;
}

function AgentList({ begins, offered, chosen, onPick, onLeave }: AgentListProps) {
  const [query, setQuery] = useState(begins);
  const words = SearchWords.of(query);
  const found = offered.filter(({ name, description }) => SearchWords.areIn(`${name}\n${description ?? ""}`, words));
  const rows = [
    ...(words.length === 0 ? [{ id: null, name: NOBODY, description: "Works as set up where the thread is" }] : []),
    ...found,
  ];
  return (
    <div className="flex max-h-[inherit] min-h-0 flex-col">
      <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold md:hidden">Agent</h2>
      <SearchList items={rows.map(({ id }) => id ?? NOBODY_ROW)} words={query} onWords={setQuery} loops>
        <SearchField
          autoFocus={!bringsKeyboard()}
          aria-label="Search agents"
          placeholder="Search agents"
          className="h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder max-md:h-12 max-md:px-5 max-md:text-base"
        />
        <SearchRows aria-label="Agents" className="max-h-80 min-h-0 overflow-y-auto p-1 max-md:max-h-none max-md:px-2">
          {rows.map(({ id, name, description }) => {
            const isChosen = id === (chosen?.id ?? null);
            const Icon = id === null ? CircleDashedIcon : UserRoundIcon;
            return (
              <SearchRow
                key={id ?? NOBODY_ROW}
                value={id ?? NOBODY_ROW}
                aria-selected={isChosen}
                className="flex min-h-8 w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none data-highlighted:bg-accent max-md:min-h-12 max-md:gap-3 max-md:px-3 max-md:text-base"
                onClick={() => {
                  onPick(id);
                }}
              >
                <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate">{name}</span>
                  {description !== undefined && (
                    <span className="line-clamp-2 text-xs text-muted-foreground max-md:text-sm">{description}</span>
                  )}
                </span>
                {isChosen && <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />}
              </SearchRow>
            );
          })}
          {rows.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
        </SearchRows>
      </SearchList>
      {chosen?.isRemoved && (
        <p className="shrink-0 border-t px-3 py-2 text-xs text-pretty text-muted-foreground max-md:px-5 max-md:text-sm">
          {chosen.name} was deleted. This thread goes on with it until you choose something else.
        </p>
      )}
      <div className="shrink-0 border-t p-1">
        <SettingsLink
          section="agents"
          className="flex h-8 items-center gap-2 rounded-sm px-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent max-md:h-12 max-md:gap-3 max-md:px-4 max-md:text-base"
          onClick={onLeave}
        >
          <Settings2Icon aria-hidden className="size-4" />
          Manage agents
        </SettingsLink>
      </div>
    </div>
  );
}
