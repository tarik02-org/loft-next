import * as SettingsModel from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { ChevronRightIcon, LockKeyholeIcon, Undo2Icon } from "lucide-react";
import { createContext, useContext } from "react";
import type { ComponentType, ReactNode, Ref } from "react";

import { Button } from "#/base/button.tsx";
import { Input } from "#/base/input.tsx";
import { Popover, PopoverPopup, PopoverTrigger } from "#/base/popover.tsx";
import { STEPS } from "#/base/stepAlong.ts";
import { cn } from "#/base/utils.ts";
import { CompactContext } from "#/list/compact.ts";
import { GroupHead } from "#/list/GroupHead.tsx";
import { ListRow } from "#/list/ListRow.tsx";
import { ShownMark } from "#/settings/ShownThing.tsx";
import {
  ChangedContext,
  ONLY_FOUND,
  PageAroundContext,
  Said,
  SearchedContext,
  findingOf,
  useSearchedSection,
  writtenIn,
} from "#/settings/settingsSearch.tsx";

// All that pages of the settings are made of.

/** The rest of an explanation, for who wants it. */
const LearnMore = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <Popover>
    <PopoverTrigger className="cursor-pointer rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {label}
    </PopoverTrigger>
    <PopoverPopup side="bottom" align="start" className="max-w-80">
      <div className="grid gap-2 text-xs leading-relaxed text-pretty">{children}</div>
    </PopoverPopup>
  </Popover>
);

const NOTHING_SAID: ReadonlyArray<string> = [];

/** Native fields and custom switches must both be out of reach, without hiding their values. */
export function Override({
  from,
  children,
}: {
  readonly from: SettingsModel.Source | undefined;
  readonly children: ReactNode;
}) {
  return from?.enforced ? (
    <fieldset disabled inert className="min-w-0 opacity-70">
      {children}
    </fieldset>
  ) : (
    children
  );
}

interface SettingsSectionProps extends Omit<SettingsPart, "id" | "description"> {
  readonly ref?: Ref<HTMLElement> | undefined;
  /** A list on a page of its own: without a frame, its rows as `ListRow` has them, and the arrows go between them. */
  readonly compact?: boolean;
  /** How many there are, for a list. */
  readonly count?: number | undefined;
  /** `null` for what the page itself is about: its title is on top already, unless the page has more such parts. */
  readonly id: string | null;
  readonly description?: ReactNode;
  /** What it holds, for the search, where that is not to be read on the page: what is written in a field. */
  readonly says?: ReadonlyArray<string> | undefined;
  /** What is behind "Learn more", or what `moreLabel` says instead. */
  readonly more?: ReactNode;
  readonly moreLabel?: string;
  /** The one thing to do with all of it, such as adding to it. */
  readonly action?: ReactNode;
  /** Between the heading and the rows. */
  readonly filter?: ReactNode;
  /** When the section itself is one setting, whether this place says something. */
  readonly isChanged?: boolean;
  /** For content that has a frame of its own. */
  readonly plain?: boolean;
  readonly children: ReactNode;
}

export function SettingsSection({
  ref,
  id,
  title,
  description,
  words = "",
  says = NOTHING_SAID,
  more,
  moreLabel = "Learn more",
  action,
  filter,
  isChanged,
  compact: isList = false,
  count,
  plain = false,
  children,
}: SettingsSectionProps) {
  const { finding, inside, onlyChanged } = useSearchedSection({ id, title, description, words, says, isChanged });
  const isNamed = useContext(PageAroundContext).isPart || id !== null;
  const isPartly = finding === "left out";
  const compact = isList && inside === undefined;

  if (onlyChanged && isPartly && (plain || isChanged !== undefined)) {
    return null;
  }

  const hasAction = action !== undefined && action !== false;
  const hasDescription = description !== undefined || more !== undefined;

  if (compact) {
    return (
      <CompactContext value>
        <section ref={ref} {...STEPS} aria-label={title} data-setting={id ?? undefined} className="relative">
          <ShownMark id={id} />
          <div className="flex items-end justify-between gap-x-6">
            <div className="min-w-0">
              {isNamed ? <GroupHead count={count}>{title}</GroupHead> : <h2 className="sr-only">{title}</h2>}
              {hasDescription && (
                <div className="px-2 pb-1.5 text-sm text-pretty text-muted-foreground md:text-xs">
                  {description} {more !== undefined && <LearnMore label={moreLabel}>{more}</LearnMore>}
                </div>
              )}
            </div>
            {hasAction && <div className="flex shrink-0 items-center gap-1.5 pe-2 pb-1">{action}</div>}
          </div>
          {filter}
          {children}
        </section>
      </CompactContext>
    );
  }

  return (
    <SearchedContext value={inside}>
      <CompactContext value={false}>
        <section
          ref={ref}
          aria-label={title}
          data-setting={id ?? undefined}
          data-found={finding === "found" ? "" : undefined}
          className={cn(
            "relative space-y-2.5 rounded-xl max-md:space-y-1",
            finding !== undefined && "[contain-intrinsic-size:auto_12rem] [content-visibility:auto]",
            isPartly && "not-has-[[data-found]]:hidden",
          )}
        >
          <ShownMark id={id} />
          <div
            className={cn(
              "flex items-start justify-between gap-x-6 px-3 max-sm:has-[[data-preset-source]]:flex-wrap sm:px-4",
              // What only a screen reader is told takes no room.
              !isNamed && !hasDescription && !hasAction ? "sr-only" : "min-h-7",
            )}
          >
            <div data-find="" className="min-w-0 space-y-0.5">
              <h2
                className={
                  isNamed
                    ? "flex min-h-7 items-center text-base font-semibold text-foreground max-md:text-sm max-md:font-medium max-md:text-faint-foreground"
                    : "sr-only"
                }
              >
                {title}
              </h2>
              {hasDescription && (
                <div
                  className={cn(
                    "text-xs leading-normal text-pretty text-muted-foreground max-md:text-sm",
                    !isNamed && "py-1.5 text-sm",
                  )}
                >
                  {description} {more !== undefined && <LearnMore label={moreLabel}>{more}</LearnMore>}
                </div>
              )}
              {finding === "found" && <Said says={says} shown={writtenIn({ title, description })} />}
            </div>
            {hasAction && <div className="flex min-h-7 max-w-full shrink-0 items-center gap-1.5">{action}</div>}
          </div>
          {filter !== undefined && filter !== false && <div className="px-3 sm:px-4">{filter}</div>}
          {plain ? (
            !isPartly && children
          ) : (
            <div
              data-planned=""
              className={cn(
                "relative rounded-xl border border-border/60 bg-card text-foreground shadow-xs/5 *:not-first:border-t *:not-first:border-border/50 has-[>[data-nothing-here]:only-child]:hidden",
                // A phone has no room for a frame within its own.
                "max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:*:not-first:border-t-0",
                isPartly && ONLY_FOUND,
              )}
            >
              {children}
            </div>
          )}
        </section>
      </CompactContext>
    </SearchedContext>
  );
}

export const { sourceName } = SettingsModel;

/** A locked control shows the enforced choice, not what would return after detaching. */
export const shownValue = <A,>(local: A | undefined, above: SettingsModel.Said<A> | undefined) =>
  above?.source.enforced ? above.value : (local ?? above?.value);

/** Of a row whose value may be from another place: where it is from, or how it is reset if this place says it. */
export const fromOrReset = (
  said: unknown,
  from: SettingsRowProps["from"],
  onReset: () => void,
): Pick<SettingsRowProps, "from" | "onReset" | "isChanged"> =>
  said === undefined ? { from } : typeof from !== "string" && from?.enforced ? { from, isChanged: true } : { onReset };

interface SettingsRowProps extends Omit<SettingsPart, "id" | "description"> {
  /** That of its part, or the key of the thing; `null` for what nobody looks for, such as a line of a history. */
  readonly id: string | null;
  readonly icon?: ComponentType<{ readonly className?: string; readonly "aria-hidden"?: true }> | undefined;
  /** In place of `icon`, for what is drawn by what the row is of. It has its size itself, and screen readers skip it. */
  readonly mark?: ReactNode;
  readonly description?: ReactNode;
  /** How it does: a `State`. */
  readonly state?: ReactNode;
  /** The place the value is from, when it is not the one being changed: "Everywhere", or as a source. */
  readonly from?: SettingsModel.Source | string | undefined;
  /** That place, where `from` says more than its name. */
  readonly source?: SettingsModel.Source | undefined;
  /** Given when this place says something. */
  readonly onReset?: (() => void) | undefined;
  /** Whether this place says something, when the reset button alone does not tell. */
  readonly isChanged?: boolean | undefined;
  readonly control?: ReactNode;
  /** What the whole row does when it is pressed, beside its controls. */
  readonly onOpen?: (() => void) | undefined;
  /** For one that is pressed to see what belongs to it: whether that is to be seen. */
  readonly isExpanded?: boolean | undefined;
  /** What it holds but does not show, for the search. */
  readonly says?: ReadonlyArray<string> | undefined;
  /** Whether the server found it, by a text that is not here. */
  readonly isFound?: boolean | undefined;
  readonly children?: ReactNode;
}

export function SettingsRow({
  id,
  title,
  icon: Icon,
  mark,
  description,
  words = "",
  says = NOTHING_SAID,
  isFound = false,
  state,
  from,
  source,
  onReset,
  isChanged,
  control,
  onOpen,
  isExpanded,
  children,
}: SettingsRowProps) {
  const origin = source ?? (typeof from === "string" ? undefined : from);
  const searched = useContext(SearchedContext);
  const onlyChanged = useContext(ChangedContext);
  const isCompact = useContext(CompactContext);

  if (isCompact) {
    return (
      <ListRow
        id={id}
        label={title}
        title={title}
        mark={mark ?? (Icon && <Icon aria-hidden className="size-4" />)}
        detail={description}
        state={state}
        controls={
          <>
            {onReset !== undefined && <ResetButton title={title} onReset={onReset} />}
            {from !== undefined && <From said={from} source={origin} />}
            <Override from={origin}>{control}</Override>
            {onOpen !== undefined && control === undefined && (
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
            )}
          </>
        }
        onOpen={onOpen}
      >
        {children}
      </ListRow>
    );
  }

  if (onlyChanged && !(isChanged ?? onReset !== undefined)) {
    return null;
  }

  const byText =
    searched === undefined
      ? undefined
      : findingOf(searched, writtenIn({ title, description, words, says }), onlyChanged);
  const finding = searched !== undefined && isFound ? "found" : byText;
  if (finding === "left out") {
    return null;
  }
  return (
    <div
      data-setting={id ?? undefined}
      data-found={finding === "found" ? "" : undefined}
      data-find=""
      className={cn(
        "relative px-3 py-3 first:rounded-t-xl last:rounded-b-xl max-md:py-2 sm:px-4",
        onOpen !== undefined && "hover:bg-accent/40",
      )}
    >
      <ShownMark id={id} />
      <div className="flex min-h-7 flex-wrap items-center justify-end gap-x-4 gap-y-2 max-md:min-h-8">
        {Icon !== undefined && (
          <Icon
            aria-hidden
            // Beside several lines it is beside the first.
            className={cn(
              "size-4 shrink-0 text-muted-foreground max-md:size-5",
              description !== undefined && "mt-0.5 self-start",
            )}
          />
        )}
        {mark}
        <div className={cn("min-w-0 flex-1 space-y-0.5", control !== undefined && "basis-40")}>
          <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="min-w-0 text-sm font-medium wrap-anywhere text-foreground max-md:text-base max-md:font-normal">
              {onOpen === undefined ? (
                title
              ) : (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  // It reaches over the whole row; the controls are above it.
                  className="cursor-pointer rounded-sm text-start outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                  onClick={onOpen}
                >
                  {title}
                </button>
              )}
            </h3>
            {onReset !== undefined && <ResetButton title={title} onReset={onReset} />}
            {from !== undefined && <From said={from} source={origin} />}
          </div>
          {description !== undefined && description !== "" && (
            <div className="text-xs leading-normal wrap-anywhere text-pretty text-muted-foreground max-md:text-sm">
              {description}
            </div>
          )}
          {byText === "found" && <Said says={says} shown={writtenIn({ title, description })} />}
          {finding !== byText && <p className="pt-0.5 text-xs text-muted-foreground">Found in its text</p>}
          {/* Beside the name there is no room for it on a phone, and what can be done stays at the edge. */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 empty:hidden sm:hidden">{state}</div>
        </div>
        {(state !== undefined || control !== undefined) && (
          <div className="relative flex shrink-0 items-center gap-2">
            <span className="contents max-sm:hidden">{state}</span>
            <Override from={origin}>{control}</Override>
          </div>
        )}
        {onOpen !== undefined && control === undefined && (
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
      </div>
      {children !== undefined && children !== false && children !== null && (
        <div className={cn("relative", Icon !== undefined && "ps-8 max-md:ps-9")}>{children}</div>
      )}
    </div>
  );
}

/** Before a row that others belong to, as its `mark`: whether these are to be seen. */
export const FoldMark = ({ isOpen }: { readonly isOpen: boolean }) => (
  <ChevronRightIcon
    aria-hidden
    className={cn(
      "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
      isOpen && "rotate-90",
    )}
  />
);

/** Leads to the place that says something, where the app can. */
export const OpenSource = createContext<((source: SettingsModel.Source) => void) | undefined>(undefined);

interface FromProps {
  readonly said: SettingsModel.Source | string;
  readonly source: SettingsModel.Source | undefined;
}

/** Says that a value is from a place above, the same way everywhere. */
function From({ said, source }: FromProps) {
  const open = useContext(OpenSource);
  const look =
    "inline-flex min-w-0 flex-wrap items-center gap-x-1.5 rounded-sm bg-muted px-1.5 py-px text-start text-2xs wrap-anywhere text-muted-foreground";
  const text = (
    <>
      From {typeof said === "string" ? said : sourceName(said)}
      {source?.enforced && (
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          <LockKeyholeIcon aria-hidden className="size-3" />
          Enforced
        </span>
      )}
    </>
  );
  return open === undefined || source === undefined ? (
    <span className={look}>{text}</span>
  ) : (
    <button
      type="button"
      data-preset-source={source.kind === "preset" ? "" : undefined}
      className={cn(
        look,
        "relative cursor-pointer outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
      )}
      onClick={() => {
        open(source);
      }}
    >
      {text}
    </button>
  );
}

const ResetButton = ({ title, onReset }: { readonly title: string; readonly onReset: () => void }) => (
  <Button
    size="icon-micro"
    variant="ghost-muted"
    className="relative"
    aria-label={`Reset ${title}`}
    title="Said here. Reset to what it is without this"
    onClick={onReset}
  >
    <Undo2Icon className="size-3" />
  </Button>
);

/** When a whole section is inherited and reset as one. */
export function SectionSource({ title, from, onReset }: Pick<SettingsRowProps, "title" | "from" | "onReset">) {
  if (onReset !== undefined) {
    return <ResetButton title={title} onReset={onReset} />;
  }
  return from === undefined ? null : <From said={from} source={typeof from === "string" ? undefined : from} />;
}

interface ListFilterProps {
  /** What is searched, such as "Search memories". */
  readonly label: string;
  readonly value: string;
  readonly onChange: (words: string) => void;
  /** Other ways to see fewer: `Select`s. */
  readonly children?: ReactNode;
}

/** Finds something in a long list. */
export const ListFilter = ({ label, value, onChange, children }: ListFilterProps) => (
  <search className="flex flex-wrap gap-2">
    <Input
      type="search"
      aria-label={label}
      placeholder={label}
      className="min-w-48 flex-1"
      value={value}
      onChange={({ currentTarget }) => {
        onChange(currentTarget.value);
      }}
      // What is looked for is no answer to a form that the list is in.
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
        }
      }}
    />
    {children}
  </search>
);
