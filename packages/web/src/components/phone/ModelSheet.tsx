import { useModelOptions } from "@loft/client/choosing/modelOptions";
import { FAVORITES, PROFILES, rowOf, usePicking } from "@loft/client/choosing/picking";
import type { Picked } from "@loft/client/choosing/picking";
import { useLastModels } from "@loft/client/choosing/useModelChoice";
import { forbiddenBy } from "@loft/client/models/forbidden";
import { rateLabel } from "@loft/client/models/modelFacts";
import { useModels } from "@loft/client/queries/lists";
import { priceAt } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { shortTokens } from "@loft/domain/usageWords";
import { MakerMark } from "@loft/ui/MakerMark";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, SearchIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { LevelPicker } from "#/components/levels/LevelPicker.tsx";
import type { ModelListProps } from "#/components/models/catalog.tsx";
import { LAST, ModelRail, useModelRows, optionRows } from "#/components/models/catalog.tsx";
import { OPTION, OptionRow, OptionValue } from "#/components/phone/OptionRow.tsx";

function lastUsed(models: ReadonlyArray<Model>, last: ReadonlyArray<string>) {
  const byRow = new Map(models.map((model) => [rowOf(model), model]));
  return last.flatMap((id) => byRow.get(id) ?? []);
}

export function ModelSheet({ footer, level, opened, limitOf, onClose, picked }: ModelListProps) {
  const { profiles, settings, models: offered, current, profile } = picked;
  const picking = usePicking({ ...picked, begins: opened.words });
  const { group, query, setQuery, searching } = picking;
  const all = useModels();
  const last = useLastModels();
  const [isFinding, setIsFinding] = useState(opened.words !== "");
  const field = useRef<HTMLInputElement>(null);

  const isLast = !searching && group === LAST;
  const models = isLast ? lastUsed(picking.models, last) : picking.inGroup;
  const rows = useModelRows({ picking, current, limitOf, models, isPhone: true });
  const words = SearchWords.of(query);
  const missing = searching
    ? forbiddenBy(settings, all, offered).filter(({ model }) => SearchWords.areIn(`${model.name} ${model.id}`, words))
    : [];

  const leave = () => {
    setQuery("");
    setIsFinding(false);
    field.current?.blur();
  };

  /** Whose it is, where one could wonder, and what it takes, where it is one of many. */
  const about = ({ facts }: Model, provider: string | undefined, selected: boolean) => {
    const { window } = facts;
    const price = priceAt(facts, selected ? (picked.byHand.speed ?? "normal") : "normal");
    const isAmongMany = searching || (group !== FAVORITES && group !== LAST);
    return [
      ...(provider === undefined ? [] : [provider]),
      ...(isAmongMany && window !== null ? [shortTokens(window)] : []),
      ...(isAmongMany && price !== null ? [rateLabel(price)] : []),
    ].join(" · ");
  };

  const heading =
    group === FAVORITES
      ? picking.hasFavorites
        ? "Favorites"
        : "Models"
      : group === LAST
        ? "Last used"
        : group === PROFILES
          ? "Profiles"
          : group;

  return (
    <>
      <div className="flex min-h-0 flex-1">
        {!isFinding && (
          <div
            role="toolbar"
            aria-label="Makers"
            aria-orientation="vertical"
            className="flex w-14 shrink-0 flex-col gap-1 overflow-y-auto border-e border-edge px-1.5 pb-6 bars-none mask-b-from-[calc(100%-1.5rem)]"
          >
            <ModelRail isPhone picking={picking} hasProfiles={profiles.length > 0} hasLast={last.length > 0} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col px-1.5">
          {!searching && <h2 className="px-2.5 pt-1 pb-1.5 text-sm font-medium text-muted-foreground">{heading}</h2>}
          <ul
            aria-label="Models"
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-4",
              // The best of what is found is next to where it is written.
              searching && "flex flex-col-reverse pb-0",
            )}
          >
            {rows.map((row) => (
              <SheetRow
                key={rowOf(row.item)}
                {...row}
                about={row._tag === "Profile" ? row.about : about(row.route, row.provider, row.isChosen)}
                onPick={() => {
                  row.pick();
                  leave();
                }}
              />
            ))}
            {missing.map(({ model, by }) => (
              <SheetRow
                key={rowOf(model)}
                mark={<MakerMark vendor={model.vendor} className="size-5 opacity-50" />}
                name={model.name}
                about={`Not allowed here by ${by}`}
                isMissing
                isChosen={false}
              />
            ))}
            {rows.length + missing.length === 0 && (
              <li className="p-4 text-center text-muted-foreground">No results</li>
            )}
          </ul>
          {!isFinding && (
            <section aria-label="Options" className="max-h-2/3 shrink-0 overflow-y-auto overscroll-y-contain pe-1">
              <h2 className="truncate px-1 pt-2 pb-1.5 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">Options</span>
                {(profile ?? current) !== undefined && ` · ${(profile ?? current)?.name ?? ""}`}
              </h2>
              <div className="divide-y divide-edge border border-edge bg-card empty:hidden *:data-footer:empty:hidden">
                <div data-footer="" className="[&_.text-xs]:text-sm [&>div]:border-t-0">
                  {footer}
                </div>
                <Options picked={picked} picking={picking} isAtAgent={opened.at === "agent"} />
                {level !== undefined && (
                  <LevelPicker
                    {...level}
                    className={OPTION}
                    end={(now) => <OptionValue>{now}</OptionValue>}
                    isOpenAtFirst={opened.at === "level"}
                    onLeave={onClose}
                  />
                )}
              </div>
            </section>
          )}
        </div>
      </div>
      <SheetSearch ref={field} query={query} onQuery={setQuery} isFinding={isFinding} onFinding={setIsFinding} />
    </>
  );
}

interface SheetSearchProps {
  readonly ref?: RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  /** Whether somebody is at it, and the list has all of the room. */
  readonly isFinding: boolean;
  readonly onFinding: (isFinding: boolean) => void;
}

/** Where models are searched, under the thumb. */
export function SheetSearch({ ref, query, onQuery, isFinding, onFinding }: SheetSearchProps) {
  const own = useRef<HTMLInputElement>(null);
  const field = ref ?? own;
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 pt-2">
      <label className="flex h-12 min-w-0 flex-1 cursor-text items-center gap-2.5 rounded-(--control-radius) bg-secondary px-3 has-focus-visible:ring-2 has-focus-visible:ring-ring">
        <SearchIcon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
        <input
          ref={field}
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          aria-label="Search models"
          placeholder="Search"
          value={query}
          className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-placeholder"
          onFocus={() => {
            onFinding(true);
          }}
          onChange={({ currentTarget }) => {
            onQuery(currentTarget.value);
          }}
        />
        {query !== "" && (
          <Button
            size="icon"
            variant="ghost-muted"
            aria-label="Clear search"
            onClick={() => {
              onQuery("");
              field.current?.focus();
            }}
          >
            <XIcon />
          </Button>
        )}
      </label>
      {isFinding && (
        <Button
          variant="ghost"
          className="h-12 text-base text-link"
          onClick={() => {
            onQuery("");
            onFinding(false);
            field.current?.blur();
          }}
        >
          Cancel
        </Button>
      )}
    </div>
  );
}

/** What the model there is works with. */
interface OptionsProps {
  readonly picked: Picked;
  readonly picking: ReturnType<typeof usePicking>;
  /** Whether the agents are open at first. */
  readonly isAtAgent: boolean;
}

function Options({ picking, isAtAgent, picked }: OptionsProps) {
  const options = useModelOptions(picked, picking);
  const { effort } = options;

  if (picked.profile !== undefined) {
    return null;
  }
  return (
    <>
      {effort !== undefined && effort.options.length > 1 && <OptionRow {...effort} />}
      {optionRows(options, (key, option) => (
        <OptionRow
          {...option}
          mark={key === "agent" && option.value !== undefined ? option.markOf?.(option.value) : option.mark}
          isOpenAtFirst={key === "agent" && isAtAgent}
        />
      ))}
    </>
  );
}

interface SheetRowProps {
  readonly mark: ReactNode;
  readonly name: ReactNode;
  readonly speed?: ReactNode;
  readonly about: string;
  /** How much of its limit is used, where that is nearly all. */
  readonly used?: string | undefined;
  readonly isOlder?: boolean;
  /** Whether it cannot be chosen. */
  readonly isMissing?: boolean;
  readonly isChosen: boolean;
  readonly star?: ReactNode;
  readonly onPick?: () => void;
}

export const SheetRow = ({
  mark,
  name,
  speed,
  about,
  used,
  isOlder,
  isMissing,
  isChosen,
  star,
  onPick,
}: SheetRowProps) => (
  <li className={cn("flex shrink-0 items-center rounded-(--control-radius)", isChosen && "bg-chosen")}>
    <button
      type="button"
      disabled={isMissing}
      aria-current={isChosen ? true : undefined}
      className="flex min-h-13 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-(--control-radius) py-1 ps-2.5 pe-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:active:bg-accent disabled:cursor-default"
      onClick={onPick}
    >
      {mark}
      <span className="min-w-0 flex-1">
        <span className={cn("flex items-center gap-2 text-base", isMissing && "text-faint-foreground")}>
          <span className="min-w-0 truncate">{name}</span>
          {speed}
          {isOlder && (
            <span className="shrink-0 rounded-(--control-radius) bg-secondary px-1.5 text-xs leading-5 text-muted-foreground">
              Older
            </span>
          )}
          {used !== undefined && <span className="shrink-0 text-sm text-warning-foreground tabular-nums">{used}</span>}
        </span>
        {about !== "" && (
          <span
            className={cn(
              "block truncate text-sm tabular-nums",
              isMissing ? "text-warning-foreground" : "text-faint-foreground",
            )}
          >
            {about}
          </span>
        )}
      </span>
      {isChosen && <CheckIcon aria-hidden className="size-5 shrink-0 text-link" />}
    </button>
    {star}
  </li>
);
