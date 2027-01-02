import { useLevelNow } from "@loft/client/choosing/levelNow";
import type { LevelChoice } from "@loft/client/choosing/levelNow";
import { useModelNow } from "@loft/client/choosing/modelNow";
import { useModelOptions } from "@loft/client/choosing/modelOptions";
import { NO_PROFILES, rowOf, USUALLY, usePicking } from "@loft/client/choosing/picking";
import type { Opened } from "@loft/client/choosing/picking";
import { useModelCommands } from "@loft/client/choosing/useModelCommands";
import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { EFFORTS, SPEEDS } from "@loft/client/models/efforts";
import type { ModelChoice } from "@loft/client/models/modelChoice";
import { factsOf } from "@loft/client/models/modelFacts";
import type { Fact } from "@loft/client/models/modelFacts";
import { useEngineNames } from "@loft/client/queries/engineNames";
import { speedFor } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type { Profile } from "@loft/domain/Profile";
import { resolve } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import { workFor } from "@loft/domain/howModelsWork";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { MakerMark } from "@loft/ui/MakerMark";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Sheet } from "@loft/ui/Sheet";
import { Tip } from "@loft/ui/Tip";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, ChevronsUpDownIcon, SearchIcon, SlidersHorizontalIcon } from "lucide-react";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { InThisTurn } from "#/components/levels/InThisTurn.tsx";
import { LevelPicker } from "#/components/levels/LevelPicker.tsx";
import { LimitSign, LimitsOfModels, withLimits } from "#/components/models/LimitsOfModels.tsx";
import { EngineMark, ProviderMark, SpeedMark } from "#/components/models/marks.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { ModelSheet } from "#/components/phone/ModelSheet.tsx";
import { useConversation } from "#/dock/panel.ts";

import { ModelRail, useModelRows, optionRows } from "./catalog.tsx";
import type { MarkedOption, ModelListProps } from "./catalog.tsx";

const ROW =
  "group flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm outline-none hover:bg-foreground/[0.09] data-highlighted:bg-foreground/[0.09]";
const COLUMN_ROW =
  "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-sm text-foreground outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09]";

/** What a click says of itself that Enter made. */
const BY_KEY = 0;

/** In letters: the name of a provider that is longer may be cut, but not to less than about that. */
const SHORT_NAME = 10;

/** So many have room beside a list of the usual height. */
const MANY_VENDORS = 6;
/** So many beside a longer one. */
const MOST_IN_SIGHT = 9;

/** Where no place says anything. */
const NOTHING_SAID = resolve([]);

interface ModelPickerProps {
  readonly models: ReadonlyArray<Model>;
  /** None where only a model can be chosen. */
  readonly profiles?: ReadonlyArray<Profile>;
  readonly value: ModelChoice | undefined;
  /** What says which engine runs a model where nobody chooses. */
  readonly settings?: Resolved | undefined;
  readonly label?: string;
  /** Shown while nothing is chosen. */
  readonly placeholder?: string;
  readonly side?: "top" | "bottom";
  /** Whether the effort is chosen here too. */
  readonly efforts?: boolean;
  readonly speeds?: boolean;
  /** Whether the engine and the provider are chosen here too, where there are several for a model. */
  readonly agents?: boolean;
  /** Whether it is chosen here too how much of the window is used. Without it, only where agents are. */
  readonly contexts?: boolean;
  /** Whether it is for a subagent, for which other things are usual. */
  readonly isSubagent?: boolean;
  readonly className?: string;
  /** Whether it is that of a message: under its field, at the right end, and with a key. */
  readonly isOfMessage?: boolean;
  /** Whether there is a conversation, which another engine would go on with. */
  readonly canHandOver?: boolean;
  /** What it runs in place of, for a while. */
  readonly insteadOf?: string | undefined;
  /** What the choice brings about, below all that there is to choose. */
  readonly footer?: ReactNode;
  /** How far the agent goes, where that is chosen here too. */
  readonly level?: LevelChoice;
  readonly onChange: (choice: ModelChoice) => void;
}

export function ModelPicker({
  models,
  profiles = NO_PROFILES,
  value,
  settings = NOTHING_SAID,
  label = "Model",
  placeholder = "Choose a model",
  side = "top",
  efforts = true,
  agents = true,
  speeds = agents,
  contexts = agents,
  isSubagent = false,
  className,
  isOfMessage = false,
  canHandOver = false,
  insteadOf,
  footer,
  level,
  onChange,
}: ModelPickerProps) {
  const [opened, setOpened] = useState<Opened>();
  const open = opened !== undefined;
  const setOpen = (isOpen: boolean) => {
    setOpened(isOpen ? USUALLY : undefined);
  };
  const isPhone = useIsPhone();
  const { isInSight } = useConversation();
  const { labelOf } = useShortcuts();
  const now = useModelNow({
    models,
    profiles,
    value,
    settings,
    efforts,
    agents,
    speeds,
    contexts,
    isSubagent,
    insteadOf,
    level,
    onChange,
  });
  const { picked, profile, current, agent, effort, speed, name, contextShown, words, levelNow } = now;
  const { isEffortShown, showsAgent, showsProvider } = now;
  useModelCommands({ isOff: !isOfMessage, now, level, canHandOver, opened, setOpened, isInSight });
  const look = {
    size: isOfMessage ? ("xs" as const) : ("sm" as const),
    "data-model": "",
    "aria-label": words.length === 0 ? label : `${label}: ${words.join(", ")}`,
    title: isOfMessage ? withKeys(words.join(", ") || label, labelOf("model.choose")) : undefined,
    className: cn("max-w-72 min-w-0 shrink", className),
  };
  // On a phone what stands further right gives way first, so that one still sees which model it is.
  const [gives, givesFirst] = isPhone
    ? ["min-w-0 shrink-[1000000] truncate", "min-w-0 shrink-[1000000000000] truncate"]
    : ["shrink-0", "shrink-0"];
  const shown = (
    <>
      {profile !== undefined ? (
        <SlidersHorizontalIcon aria-hidden className="mx-0! size-4 shrink-0" />
      ) : (
        current !== undefined && <MakerMark vendor={current.vendor} className="mx-0!" />
      )}
      {showsAgent && agent !== undefined && <EngineMark engine={agent} />}
      {showsProvider && current !== undefined && <ProviderMark isRinged provider={current.provider} />}
      <span className={cn("truncate", isOfMessage && "text-foreground/80")}>{name ?? placeholder}</span>
      {profile !== undefined && current !== undefined && (
        <span className={cn("truncate text-muted-foreground", isOfMessage && "@max-[24rem]/composer:hidden")}>
          {current.name}
        </span>
      )}
      {insteadOf !== undefined && (
        <span className="order-1 truncate text-warning-foreground @max-[24rem]/composer:hidden">for {insteadOf}</span>
      )}
      {contextShown !== undefined && (
        <span className={cn("order-1 text-muted-foreground", givesFirst)}>{contextShown}</span>
      )}
      {isEffortShown && effort !== undefined && (
        <span
          className={cn(
            "text-muted-foreground",
            gives,
            // On a phone the marks take its room, and not that of the model's name.
            (showsAgent || showsProvider) && isOfMessage && "@max-[24rem]/composer:hidden",
          )}
        >
          {EFFORTS[effort]}
        </span>
      )}
      {speed !== "normal" && <SpeedMark speed={speed} />}
      {level !== undefined && <LevelIcon level={levelNow.shown.id} className="order-1" />}
      <ChevronDownIcon className="order-2 size-3.5" />
    </>
  );

  const List = isPhone ? ModelSheet : ModelList;
  const list = { picked, opened: opened ?? USUALLY, level, footer, onClose: () => setOpen(false) };
  const content = <LimitsOfModels>{(limitOf) => <List {...list} limitOf={limitOf} />}</LimitsOfModels>;

  if (isPhone) {
    return (
      <>
        <ComposerControl
          {...look}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setOpen(true);
          }}
        >
          {shown}
        </ComposerControl>
        <Sheet isWhole open={open} label="Models" onOpenChange={setOpen}>
          {content}
        </Sheet>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger ref={isOfMessage ? SPOTS.model.ref : undefined} render={<ComposerControl {...look} />}>
        {shown}
      </PopoverTrigger>
      <PopoverPopup padding="none" align={isOfMessage ? "end" : "start"} side={side}>
        {content}
        {footer}
      </PopoverPopup>
    </Popover>
  );
}

function ModelList({ picked, opened, level: ofThread, limitOf, footer, onClose }: ModelListProps) {
  const { settings, current, agent, profile, efforts, profiles } = picked;
  const staysOpen = footer !== undefined;
  const engineName = useEngineNames();
  const picking = usePicking({ ...picked, begins: opened.words });
  const options = useModelOptions(picked, picking);
  const { through, running, isAgentAsked, vendors } = picking;
  const { query, setQuery, older, setOlder, visit, isProfiles, folds, shown } = picking;
  const rows = useModelRows({ picking, current, limitOf });
  const visible = new Set(shown);

  const profileFacts = (one: Profile, model: Model | undefined): ReadonlyArray<Fact> => {
    const speed = speedFor(model, one.speed);
    const level = model && workFor(settings, model, one.engine, { effort: one.effort }).effort;
    return [
      { label: "Model", value: model?.name ?? one.model },
      ...(level === undefined ? [] : [{ label: "Reasoning", value: EFFORTS[level] }]),
      ...(speed === "normal" ? [] : [{ label: "Speed", value: SPEEDS[speed] }]),
      { label: "Harness", value: engineName(one.engine) },
      ...(model === undefined ? [] : withLimits(factsOf(model), limitOf, model)),
    ];
  };

  const fieldId = useId();
  /** The row that is unfolded, one at a time. */
  const [unfolded, setUnfolded] = useState<string | undefined>(opened.at);
  const unfolding = (row: string) => ({
    isOpen: unfolded === row,
    onToggle: () => {
      setUnfolded(unfolded === row ? undefined : row);
    },
  });

  return (
    <div
      className={cn(
        "flex max-h-(--available-height) max-w-(--available-width) overflow-hidden rounded-[inherit]",
        // With room for more makers.
        vendors.length > MANY_VENDORS ? "h-112" : "h-100",
      )}
    >
      <div className="flex min-h-0">
        <div
          className={cn(
            "flex w-11 shrink-0 flex-col bars-none gap-1 overflow-y-auto bg-muted/30 p-1",
            // Without a scroll bar, this says that there are more.
            vendors.length > MOST_IN_SIGHT &&
              "pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)]",
          )}
          role="toolbar"
          aria-label="Vendors"
        >
          <ModelRail picking={picking} hasProfiles={profiles.length > 0} />
        </div>

        <div className="flex w-96 min-w-0 flex-col border-l border-border/70 bg-muted/40">
          <SearchList
            // Another tab begins on its first row.
            key={visit}
            items={shown.map(rowOf)}
            words={query}
            onWords={setQuery}
          >
            <label htmlFor={fieldId} className="block shrink-0 cursor-text px-3 pt-2.5">
              <span className="relative block border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
                <SearchIcon aria-hidden className="absolute top-1.5 left-0 size-4 text-faint-foreground" />
                <SearchField
                  id={fieldId}
                  autoFocus={visit === 0}
                  aria-label="Search models"
                  placeholder="Search models…"
                  className="h-6.5 w-full bg-transparent pl-5 text-sm outline-none placeholder:text-placeholder"
                />
              </span>
            </label>
            <SearchRows aria-label="Models" className="min-h-0 flex-1 overflow-y-auto p-1">
              {rows.map((choice) => {
                const { item, isChosen, mark, pick } = choice;
                const id = rowOf(item);
                const isProfile = choice._tag === "Profile";
                const facts = isProfile
                  ? profileFacts(choice.item, choice.route)
                  : [
                      ...(choice.harness === undefined ? [] : [{ label: "Harness", value: choice.harness }]),
                      ...withLimits(factsOf(choice.route), limitOf, choice.route),
                    ];
                const row = (
                  <Tip key={id} isBesideList side="left" says={<Facts facts={facts} />}>
                    <SearchRow
                      value={id}
                      aria-selected={isChosen}
                      className={ROW}
                      onClick={({ detail }) => {
                        pick();
                        // With the pointer, one goes on to how much the model is to think.
                        if (detail === BY_KEY || (isProfile && (!staysOpen || item.engine === agent))) {
                          onClose();
                        }
                      }}
                    >
                      {mark}
                      <span className={cn("min-w-0 truncate", isProfile && "shrink-0")}>{choice.name}</span>
                      {isProfile && choice.speed}
                      {isChosen && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
                      {isProfile ? (
                        <span className="ms-auto min-w-0 truncate text-xs text-faint-foreground">{choice.about}</span>
                      ) : (
                        <>
                          {choice.provider !== undefined && (
                            <>
                              <ProviderMark provider={choice.provider} className="size-3 opacity-80" />
                              <span
                                className={cn(
                                  "truncate text-xs text-faint-foreground",
                                  choice.provider.length > SHORT_NAME ? "min-w-18 shrink-9999" : "shrink-0",
                                )}
                              >
                                {choice.provider}
                              </span>
                            </>
                          )}
                          <LimitSign limit={choice.limit} />
                          {choice.star}
                        </>
                      )}
                    </SearchRow>
                  </Tip>
                );

                // Older ones are among the others, each folded where it belongs.
                return isProfile ? (
                  row
                ) : (
                  <Fold key={id} open={visible.has(item)}>
                    {row}
                  </Fold>
                );
              })}
              {folds && !isProfiles && (
                <button
                  type="button"
                  aria-expanded={older}
                  className={cn(ROW, "text-muted-foreground hover:text-foreground")}
                  onClick={() => {
                    setOlder(!older);
                  }}
                >
                  {older ? "Show less" : "Show more"}
                </button>
              )}
              {shown.length === 0 && <p className="p-2 text-center text-sm text-muted-foreground">No results</p>}
            </SearchRows>
          </SearchList>
        </div>
      </div>

      {(efforts || (running !== undefined && (isAgentAsked || through.length > 1))) && (
        <div className="flex w-60 shrink-0 flex-col overflow-y-auto border-l border-border/70 bg-muted/40 p-1">
          {efforts && (
            <>
              <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Reasoning</p>
              {profile !== undefined && <Said>Set by the profile. Choosing another one leaves the profile.</Said>}
              {current === undefined && <Said>Choose a model first</Said>}
              {options.effort !== undefined && (
                <>
                  {options.effort.said !== undefined && <Said>{options.effort.said}</Said>}
                  <OneIn {...options.effort} onChosen={onClose} />
                </>
              )}
            </>
          )}
          <div className="mt-1 flex flex-col border-t border-border/70 pt-1 empty:hidden">
            {optionRows(options, (key, option) => (
              <Row {...option} {...unfolding(key)} onChosen={key === "agent" && staysOpen ? undefined : onClose} />
            ))}
            {ofThread !== undefined && (
              <LevelRow {...ofThread} isOpenAtFirst={opened.at === "level"} onLeave={onClose} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const Said = ({ children }: { readonly children: ReactNode }) => (
  <p className="px-2 pb-1 text-xs text-pretty text-muted-foreground">{children}</p>
);

interface OneInProps<Id extends string> extends MarkedOption<Id> {
  readonly onChosen: (() => void) | undefined;
}

interface RowProps<Id extends string> extends OneInProps<Id> {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}

/** How far the agent goes. What there is needs more words than fit in the column, so it has a list of its own. */
function LevelRow(choice: LevelChoice & { readonly isOpenAtFirst: boolean; readonly onLeave: () => void }) {
  const { others } = useLevelNow(choice);
  return (
    <>
      <LevelPicker
        {...choice}
        className={COLUMN_ROW}
        end={(now) => (
          <>
            <span className="ms-auto flex min-w-0 items-center gap-1 text-xs text-muted-foreground">{now}</span>
            <ChevronsUpDownIcon aria-hidden className="size-3 shrink-0" />
          </>
        )}
      />
      {others !== undefined && <InThisTurn others={others} className="px-2 pb-1" onLeave={choice.onLeave} />}
    </>
  );
}

/** Something else that is chosen for the model: one line with what it is, which unfolds to what it could be. */
const Row = <Id extends string>({ isOpen, onToggle, mark, noteTitle, ...option }: RowProps<Id>) => (
  <>
    <button type="button" aria-expanded={isOpen} className={COLUMN_ROW} onClick={onToggle}>
      <span className="flex-1">{option.label}</span>
      <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
        {isOpen && noteTitle !== undefined ? (
          noteTitle
        ) : (
          <>
            {mark}
            <span className="truncate">{option.now}</span>
          </>
        )}
      </span>
      <FoldChevron isOpen={isOpen} className="size-3 shrink-0" />
    </button>
    {option.said !== undefined && <Said>{option.said}</Said>}
    {isOpen && (
      <div className="ps-2">
        <OneIn {...option} />
      </div>
    )}
  </>
);

/** One of a few, in the column beside the models. */
const OneIn = <Id extends string>({ label, options, value, usual, markOf, onChoose, onChosen }: OneInProps<Id>) => (
  <div role="radiogroup" aria-label={label} className="flex shrink-0 flex-col">
    {options.map(({ id, name, note }) => (
      <button
        key={id}
        type="button"
        role="radio"
        aria-checked={id === value}
        className={COLUMN_ROW}
        onClick={() => {
          onChoose(id);
          onChosen?.();
        }}
      >
        {markOf?.(id)}
        <span className={note === undefined ? "min-w-0 flex-1 truncate" : "shrink-0"}>{name}</span>
        {note !== undefined && <span className="ms-auto text-end text-2xs text-warning-foreground">{note}</span>}
        {id === value ? (
          <CheckIcon aria-hidden className="size-3.5 shrink-0" />
        ) : (
          id === usual && <span className="text-xs text-faint-foreground">Default</span>
        )}
      </button>
    ))}
  </div>
);

const Facts = ({ facts }: { readonly facts: ReadonlyArray<Fact> }) => (
  <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 py-0.5 tabular-nums">
    {facts.map(({ label, value }) => (
      <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);
