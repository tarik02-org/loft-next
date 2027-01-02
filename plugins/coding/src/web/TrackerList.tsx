import { ViewScope, useView } from "@loft/plugin/client/view";
import { useFindField } from "@loft/plugin/kit/find";
import { Choice } from "@loft/ui/Choice";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuSearchInput, MenuTrigger } from "@loft/ui/menu";
import { Spinner } from "@loft/ui/spinner";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { SEARCH_PAUSE_MILLISECONDS, useProjects, useSearch } from "../client/coding.ts";
import { ItemList } from "../contract/Forge.ts";
import type { AccountId } from "../contract/Forge.ts";
import { Items } from "./Items.tsx";
import type { ItemsListProps } from "./Items.tsx";
import { StateChoice } from "./listParts.tsx";

const Whose = Schema.Literals(["mine", "all"]);
const WHOSE = [
  { id: "mine", name: "Assigned to me" },
  { id: "all", name: "All" },
] as const;

interface TrackerListProps extends Omit<ItemsListProps, "items" | "error" | "onRefused"> {
  readonly accountId: AccountId;
  readonly shown: boolean;
  /** Chooses another one. */
  readonly picker: ReactNode;
}

/** The issues of a host that has no repositories. */
export function TrackerList({ accountId, shown, picker, ...props }: TrackerListProps) {
  const [whose, setWhose] = useView("whose", Whose, "mine");
  const [state, setState] = useView("state", ItemList, "open");
  const [project, setProject] = useView("project", Schema.String, EVERY);
  const [text, setText] = useView("search", Schema.String, "");
  const wanted = useSettledDown(text.trim(), SEARCH_PAUSE_MILLISECONDS);
  const field = useRef<HTMLInputElement>(null);
  useFindField(field);
  const { data, error, isFetching } = useSearch(
    accountId,
    {
      state,
      isMine: whose === "mine",
      ...(project === EVERY ? {} : { project }),
      ...(wanted === "" ? {} : { text: wanted }),
    },
    shown,
  );
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-2">
        {picker}
        <Choice label="Whose" options={WHOSE} value={whose} onChange={setWhose} />
        <span className="ml-auto">
          <StateChoice value={state} onChange={setState} />
        </span>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-2">
        <ProjectPicker accountId={accountId} value={project} onChange={setProject} />
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          {isFetching && text !== "" ? (
            <Spinner size="sm" tone="muted" />
          ) : (
            <SearchIcon className="size-3.5 shrink-0" />
          )}
          <Input
            ref={field}
            type="search"
            unstyled
            size="sm"
            className="min-w-0 flex-1 text-xs text-foreground"
            aria-label="Search issues"
            placeholder="Text or a key such as ABC-12"
            value={text}
            onChange={({ target }) => {
              setText(target.value);
            }}
          />
        </label>
      </div>
      {/* Each list is where it was. */}
      <ViewScope name={wanted === "" ? `${whose} ${state} ${project}` : "found"}>
        <Items items={error === null ? data : undefined} error={error} {...props} />
      </ViewScope>
    </>
  );
}

/** Keys of projects are never empty. */
const EVERY = "";

interface ProjectPickerProps {
  readonly accountId: AccountId;
  readonly value: string;
  readonly onChange: (project: string) => void;
}

function ProjectPicker({ accountId, value, onChange }: ProjectPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState("");
  const { data, error } = useProjects(accountId, isOpen);
  const words = SearchWords.of(text);
  const fitting = data?.filter(({ key, name }) => SearchWords.areIn(`${key} ${name}`, words));
  return (
    <Menu
      open={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        setText("");
      }}
    >
      <MenuTrigger render={<Button size="xs" variant="ghost" />} className="max-w-40 shrink-0" aria-label="Project">
        <span className="truncate">{value === EVERY ? "All projects" : value}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 w-72">
        <MenuSearchInput
          autoFocus
          aria-label="Search projects"
          placeholder="Search projects"
          value={text}
          busy={data === undefined && error === null}
          onChange={({ target }) => {
            setText(target.value);
          }}
        />
        {error !== null && <p className="px-2 py-1.5 text-xs text-error-foreground">{error.message}</p>}
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {words.length === 0 && (
            <MenuRadioItem value={EVERY} closeOnClick>
              All projects
            </MenuRadioItem>
          )}
          {fitting?.map(({ key, name }) => (
            <MenuRadioItem key={key} value={key} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-muted-foreground">{key}</span>
                <span className="truncate">{name}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {fitting?.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No results</p>}
      </MenuPopup>
    </Menu>
  );
}
