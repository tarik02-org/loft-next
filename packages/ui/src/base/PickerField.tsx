import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { SEARCH_ROW, SearchField, SearchList, SearchRow, SearchRows } from "#/base/SearchList.tsx";
import { Sheet } from "#/base/Sheet.tsx";
import { Labeled } from "#/base/fields.tsx";
import { MenuSearchInput } from "#/base/menu.tsx";
import { Popover, PopoverPopup, PopoverTrigger } from "#/base/popover.tsx";
import { SELECT_LOOK } from "#/base/selectParts.tsx";
import { Spinner } from "#/base/spinner.tsx";
import { cn } from "#/base/utils.ts";
import { bringsKeyboard, useIsPhone } from "#/page/useIsPhone.ts";

interface PickerFieldProps {
  readonly label: string;
  /** Whether it stands over the field too. Without it, only who cannot see the field hears it. */
  readonly isLabeled?: boolean;
  readonly shown: string;
  /** Whether that is what it is without anybody choosing. */
  readonly isUsual: boolean;
  readonly isAsking: boolean;
  readonly isOpen: boolean;
  readonly align?: "start" | "end";
  /** Chooses, and closes the list. */
  readonly children: (done: (choose: () => void) => void) => ReactNode;
}

interface PickerSheetProps {
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** What opens it. */
  readonly from: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}

/** Where a list with a search is on a phone. */
export const PickerSheet = ({ label, open, onOpenChange, from, children }: PickerSheetProps) => (
  <Sheet isWhole open={open} label={label} finalFocus={from} onOpenChange={onOpenChange}>
    <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold">{label}</h2>
    {children}
  </Sheet>
);

/**
 * A field that opens a list: beside it, or on a phone from below. It is for a list that is more than its choices, such
 * as folders to go into or names that are asked for. `Select` has a search of its own.
 */
export function PickerField({
  label,
  isLabeled = true,
  shown,
  isUsual,
  isAsking,
  isOpen,
  align = "start",
  children,
}: PickerFieldProps) {
  const [isShown, setIsShown] = useState(false);
  const isPhone = useIsPhone();
  const opener = useRef<HTMLButtonElement>(null);
  const control = {
    "aria-label": `${label}: ${shown}`,
    title: shown,
    disabled: !isOpen,
    className: cn("flex w-full disabled:cursor-default disabled:opacity-64", SELECT_LOOK),
  };
  const said = (
    <>
      <span className={cn("min-w-0 flex-1 truncate", isUsual && "text-muted-foreground")}>{shown}</span>
      {isAsking ? (
        <Spinner size="sm" tone="muted" className="-me-1 shrink-0" />
      ) : (
        <ChevronDownIcon aria-hidden className="-me-1 size-3.5 shrink-0 opacity-70" />
      )}
    </>
  );
  const list = children((choose) => {
    setIsShown(false);
    choose();
  });
  const under = (button: ReactNode) => (isLabeled ? <Labeled label={label}>{button}</Labeled> : button);
  return (
    <div className="grid min-w-0">
      {isPhone ? (
        <>
          {under(
            <button
              ref={opener}
              type="button"
              {...control}
              aria-haspopup="dialog"
              aria-expanded={isShown}
              onClick={() => {
                setIsShown(true);
              }}
            >
              {said}
            </button>,
          )}
          <PickerSheet label={label} open={isShown} onOpenChange={setIsShown} from={opener}>
            {list}
          </PickerSheet>
        </>
      ) : (
        <Popover open={isShown} onOpenChange={setIsShown}>
          {under(<PopoverTrigger {...control}>{said}</PopoverTrigger>)}
          <PopoverPopup aria-label={label} padding="none" width="lg" align={align}>
            {list}
          </PopoverPopup>
        </Popover>
      )}
    </div>
  );
}

export const PICKER_LIST = "flex max-h-[inherit] min-h-0 flex-col max-md:flex-1";
export const PICKER_ROWS = "h-72 min-h-0 overflow-y-auto px-1 pb-1 max-md:h-auto max-md:max-h-none max-md:flex-1";

interface FinderProps {
  readonly label: string;
  readonly placeholder: string;
  readonly isBusy?: boolean;
  /** Not where the popup itself gives it the focus. */
  readonly takesFocus?: boolean;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** Finds the rows below it, and keeps the focus. */
export const Finder = ({
  label,
  placeholder,
  isBusy = false,
  takesFocus = !bringsKeyboard(),
  onKeyDown,
}: FinderProps) => (
  <MenuSearchInput
    render={<SearchField />}
    autoFocus={takesFocus}
    busy={isBusy}
    aria-label={label}
    placeholder={placeholder}
    spellCheck={false}
    autoCapitalize="off"
    autoComplete="off"
    onKeyDown={onKeyDown}
  />
);

interface PickerRowProps {
  readonly value: string;
  readonly icon: LucideIcon;
  readonly name: string;
  readonly detail?: string | undefined;
  readonly isChosen?: boolean;
  /** Whether it leads on, and chooses nothing yet. */
  readonly goesOn?: boolean;
  readonly onPress: () => void;
}

export const PickerRow = ({
  value,
  icon: Icon,
  name,
  detail,
  isChosen = false,
  goesOn = false,
  onPress,
}: PickerRowProps) => (
  <SearchRow value={value} aria-current={isChosen ? "true" : undefined} className={SEARCH_ROW} onClick={onPress}>
    <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
    <span className="min-w-0 flex-1 truncate">{name}</span>
    {detail !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
    {isChosen && <CheckIcon aria-hidden className="size-4 shrink-0" />}
    {goesOn && <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />}
  </SearchRow>
);

/** The one row where only a name can be written. */
const NAMED = "/";

interface NamedProps {
  readonly label: string;
  /** What is to be written. */
  readonly placeholder: string;
  readonly icon: LucideIcon;
  readonly usual: string;
  readonly isAsking: boolean;
  /** An empty name is for what is usual. */
  readonly onChoose: (name: string) => void;
}

/** For what nobody can list yet: it is written down, and looked for with the rest. */
export function Named({ label, placeholder, icon, usual, isAsking, onChoose }: NamedProps) {
  const [words, setWords] = useState("");
  const name = words.trim();
  return (
    <div className={PICKER_LIST}>
      <SearchList items={[NAMED]} words={words} onWords={setWords}>
        <Finder label={label} placeholder={placeholder} isBusy={isAsking} />
        <SearchRows aria-label={label} className={PICKER_ROWS}>
          <PickerRow
            value={NAMED}
            icon={icon}
            name={name === "" ? usual : `Use “${name}”`}
            onPress={() => {
              onChoose(name);
            }}
          />
        </SearchRows>
      </SearchList>
    </div>
  );
}
