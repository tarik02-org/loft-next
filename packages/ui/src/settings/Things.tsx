import type { Source } from "@loft/domain/Settings";
import type { Answering } from "@loft/utils/answering";
import * as SearchWords from "@loft/utils/SearchWords";
import { useSorted } from "#/motion/dragging.tsx";
import { GripVerticalIcon, CopyIcon, EllipsisIcon, EyeIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useContext, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode, Ref } from "react";

import { Button } from "#/base/button.tsx";
import { ContextMenu, MenuButton } from "#/base/ContextMenu.tsx";
import { copyText } from "#/base/copying.ts";
import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { ConfirmDialog, DialogPresence } from "#/base/dialogs.tsx";
import { Empty, Problem, Unread } from "#/base/notes.tsx";
import { cn } from "#/base/utils.ts";
import { SearchField } from "#/list/SearchField.tsx";
import { AddButton } from "#/settings/AddButton.tsx";
import { DraftRow } from "#/settings/DraftRow.tsx";
import { AT_ONCE, LONG, NearRow, useWatch } from "#/settings/NearRow.tsx";
import { FoldMark, ListFilter, SettingsRow, SettingsSection } from "#/settings/settingsLayout.tsx";
import { findingOf, useSearchedSection, writtenIn } from "#/settings/settingsSearch.tsx";
import type { Finding } from "#/settings/settingsSearch.tsx";
import { Outline } from "#/motion/Outline.tsx";
import { RowsToCome } from "#/settings/SettingsOutline.tsx";
import { ShownThing } from "#/settings/ShownThing.tsx";

/** More than these are searched. The search of the settings shows so many at first. */
const MANY = 8;

/** One that somebody has begun and not made yet. */
export interface DraftOfThing {
  readonly id: string;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly onRemove: () => void;
}

/** Whether those that belong to a thing are to be seen. */
export interface Fold {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}

export interface ThingsProps<Thing> {
  /** Of its section. */
  readonly ref?: Ref<HTMLElement>;
  /** A flat list on a page of its own, with the arrows moving between rows. */
  readonly compact?: boolean;
  /** `null` for what the page itself is about. */
  readonly id: string | null;
  readonly title: string;
  /** What else it is found by, for the search of the settings. */
  readonly words?: string;
  readonly description?: ReactNode;
  /** What is behind "Learn more". */
  readonly learnMore?: ReactNode;
  /** `null` while nobody knows whether there are any, or could be told. */
  readonly empty: ReactNode;
  /** A row above them, for what is offered and is none of them yet. */
  readonly first?: ReactNode;
  /** A row below them, which leads to others of their kind. */
  readonly last?: ReactNode;
  /** The ways to add one, where `dialog` is not the only one; none of them if the page has a way for all it has. */
  readonly ways?: ReadonlyArray<MenuEntry>;
  readonly things: ReadonlyArray<Thing>;
  /** Of what its controls do, or why they are not known. */
  readonly error?: Error | null;
  readonly keyOf: (thing: Thing) => string;
  readonly nameOf: (thing: Thing) => string;
  readonly iconOf?: (thing: Thing) => ComponentProps<typeof SettingsRow>["icon"];
  /** In place of `iconOf`: the `mark` of its row. */
  readonly markOf?: (thing: Thing) => ReactNode;
  readonly detail: (thing: Thing) => string;
  /** The place above that it is from, for one that is not of the place being changed. */
  readonly from?: (thing: Thing) => Source | undefined;
  /** How it does: a `State`. */
  readonly state?: (thing: Thing) => ReactNode;
  /** What is done with it again and again, such as a switch. All else is in its menu. */
  readonly isSortable?: boolean;
  readonly control?: (thing: Thing) => ReactNode;
  readonly entries?: (thing: Thing) => ReadonlyArray<MenuEntry>;
  /** In place of the button with the menu, for one that has a menu of its own. */
  readonly menu?: (thing: Thing) => ReactNode;
  /** What the search of the settings finds it by beside its name and detail, and what its row does not show of that. */
  readonly wordsOf?: (thing: Thing) => string;
  readonly saysOf?: (thing: Thing) => ReadonlyArray<string>;
  /** Whether the server found it for that search. */
  readonly isFound?: (thing: Thing) => boolean;
  /** Whether it belongs to the one above it, and is drawn so. */
  readonly isWithin?: (thing: Thing) => boolean;
  /** For one that others belong to, which are only there while it is open. A search shows those that it finds anyway. */
  readonly foldOf?: ((thing: Thing) => Fold | undefined) | undefined;
  /** Given where the place that is changed says something of it. */
  readonly onReset?: (thing: Thing) => (() => void) | undefined;
  /** For things this place can add and remove rather than reset. */
  readonly isChanged?: (thing: Thing) => boolean;
  /** What there is to say of a thing below its row. */
  readonly more?: (thing: Thing) => ReactNode;
  /** In place of the filter that long lists have anyway. */
  readonly filter?: ReactNode;
  /** Changes a thing, or makes a new one. None can be made without it. */
  readonly dialog?: ((thing: Thing | undefined, onClose: () => void) => ReactElement) | undefined;
  /** For new ones that are kept while they are filled in, by their IDs: `dialog` has none of them then. */
  readonly drafts?: {
    readonly all: ReadonlyArray<DraftOfThing>;
    readonly dialog: (id: string, onClose: () => void) => ReactElement;
  };
  /** What `dialog` does with one there is: changes it, unless said otherwise. */
  readonly opens?: (thing: Thing) => "change" | "look" | "nothing";
  /** In place of `dialog`, for one that is shown on a page of its own. */
  readonly onOpen?: (thing: Thing) => void;
  readonly onRemove?: ((thing: Thing) => Answering) | undefined;
  /** What becomes of the rest when it is removed. */
  readonly warning?: (thing: Thing) => string;
  /** What `removes` is said of, where its name alone reads as something else. */
  readonly calledInFull?: (thing: Thing) => string;
  /** "Delete" for what is gone for good then, and not only from the list. */
  readonly removes?: "Remove" | "Delete";
  /** What the menu says for it, instead of that. */
  readonly removeLabel?: string | ((thing: Thing) => string);
  /** In place of `onRemove`, where there is more to say before. */
  readonly removal?: (thing: Thing, onClose: () => void) => ReactElement;
  /** Whether it cannot be removed, unlike the others. */
  readonly isLasting?: (thing: Thing) => boolean;
}

/** To which one above each belongs that belongs to one. */
const headsOf = <Thing,>(
  things: ReadonlyArray<Thing>,
  isWithin: ((thing: Thing) => boolean) | undefined,
): ReadonlyMap<Thing, Thing> => {
  const heads = new Map<Thing, Thing>();
  let head: Thing | undefined;
  for (const thing of things) {
    if (isWithin?.(thing) !== true) {
      head = thing;
    } else if (head !== undefined) {
      heads.set(thing, head);
    }
  }
  return heads;
};

/** A list of things people set up: a row opens one, and its menu has all else that can be done to it. */
export function Things<Thing>({
  ref,
  id,
  title,
  compact = false,
  words: otherWords = "",
  description,
  learnMore,
  empty,
  first,
  last,
  ways,
  things: rows,
  error = null,
  keyOf,
  nameOf,
  iconOf,
  markOf,
  detail,
  from,
  state,
  isSortable,
  control,
  entries,
  menu,
  wordsOf,
  saysOf,
  isFound,
  isWithin,
  foldOf,
  onReset,
  isChanged,
  more,
  filter,
  dialog,
  drafts,
  opens,
  onOpen,
  onRemove,
  warning,
  calledInFull = nameOf,
  removes = "Remove",
  removeLabel,
  removal,
  isLasting,
}: ThingsProps<Thing>) {
  const [open, setOpen] = useState<{ readonly thing: Thing | undefined; readonly draft?: string }>();
  const [removing, setRemoving] = useState<Thing>();
  const [query, setQuery] = useState("");
  const shown = useContext(ShownThing);
  const { finding, inside, onlyChanged } = useSearchedSection({ id, title, description, words: otherWords });
  const things = onlyChanged ? rows.filter((thing) => isChanged?.(thing) ?? onReset?.(thing) !== undefined) : rows;
  const searchedOf = (thing: Thing) => ({ words: wordsOf?.(thing) ?? "", says: saysOf?.(thing) });
  const [most, setMost] = useState({ of: inside?.words, count: MANY });
  // Other words begin with the first few again.
  if (most.of !== inside?.words) {
    setMost({ of: inside?.words, count: MANY });
  }
  const words = SearchWords.of(query);
  const isLike = (thing: Thing) =>
    // Whoever came to see one sees it, whatever they have looked for before.
    words.length === 0 || keyOf(thing) === shown.id || SearchWords.areIn(`${nameOf(thing)} ${detail(thing)}`, words);
  const findingFor = (thing: Thing): Finding =>
    inside === undefined
      ? isLike(thing)
        ? "shown"
        : "left out"
      : isFound?.(thing) === true
        ? "found"
        : findingOf(
            inside,
            writtenIn({ title: nameOf(thing), description: detail(thing), ...searchedOf(thing) }),
            onlyChanged,
          );
  const isSearched = inside !== undefined || query !== "";
  const heads = headsOf(things, onlyChanged ? undefined : isWithin);
  /** One that others belong to is there for as long as one of them is, so that these are not taken for something else. */
  const findings = new Map(things.map((thing) => [thing, findingFor(thing)]));
  for (const [thing, head] of heads) {
    if (findings.get(thing) !== "left out" && findings.get(head) === "left out") {
      findings.set(head, "shown");
    }
  }
  const isHidden = (thing: Thing) => {
    const head = heads.get(thing);
    return !isSearched && keyOf(thing) !== shown.id && head !== undefined && foldOf?.(head)?.isOpen === false;
  };
  const { found: byItself = [], shown: others = [] } = Object.groupBy(
    things.filter((thing) => !isHidden(thing)),
    (thing) => findings.get(thing) ?? "left out",
  );
  const all =
    heads.size > 0 ? things.filter((thing) => [...byItself, ...others].includes(thing)) : [...byItself, ...others];
  const listed = inside === undefined ? all : all.slice(0, most.count);
  const left = all.length - listed.length;
  // The search of the settings counts what is drawn, and shows only a few anyway.
  const isLong = inside === undefined && listed.length > LONG;
  const isCompact = compact && inside === undefined;
  // Compact lists keep every keyboard stop, even where nothing is painted yet.
  const deferredPaint = isLong && isCompact && "[contain-intrinsic-size:auto_4.5rem] [content-visibility:auto]";
  const Filter = isCompact ? SearchField : ListFilter;
  const watch = useWatch();
  const begun =
    inside === undefined
      ? (drafts?.all ?? []).filter((one) => SearchWords.areIn(`${one.title} ${one.detail ?? ""}`, words))
      : [];
  const isUnread = things.length + begun.length === 0 && error !== null;
  const close = () => {
    setOpen(undefined);
  };
  const onKept = () => {
    setRemoving(undefined);
  };
  return (
    <>
      <SettingsSection
        ref={ref}
        id={id}
        title={title}
        compact={compact}
        count={things.length}
        words={otherWords}
        description={description}
        more={learnMore}
        action={
          ways !== undefined
            ? ways.length > 0 && <AddButton to={title} adds={ways} />
            : dialog !== undefined && (
                <AddButton
                  to={title}
                  adds={() => {
                    setOpen({ thing: undefined, ...(drafts && { draft: crypto.randomUUID() }) });
                  }}
                />
              )
        }
        filter={
          inside === undefined &&
          (filter ??
            // As long as it hides some, there has to be a way to take it back.
            ((things.length > MANY || query !== "") && (
              <Filter label={`Search ${title.toLowerCase()}`} value={query} onChange={setQuery} />
            )))
        }
      >
        {first}
        {begun.map((draft) => (
          <DraftRow
            key={draft.id}
            title={draft.title}
            detail={draft.detail}
            onOpen={() => {
              setOpen({ thing: undefined, draft: draft.id });
            }}
            onRemove={draft.onRemove}
          />
        ))}
        {things.length + begun.length === 0 ? (
          isUnread ? (
            <Unread error={error} />
          ) : empty === null ? (
            finding === undefined && (
              <Outline>
                <RowsToCome />
              </Outline>
            )
          ) : (
            <Empty>{empty}</Empty>
          )
        ) : (
          listed.length + begun.length === 0 && finding !== "left out" && <Empty>No results</Empty>
        )}
        {listed.map((thing, index) => {
          const [key, name] = [keyOf(thing), nameOf(thing)];
          const inset = isWithin?.(thing) === true && (foldOf === undefined ? "ps-6 sm:ps-8" : "ps-12 sm:ps-14");
          const draw = (handle?: ReactNode) => {
            const fold = foldOf?.(thing);
            const does = dialog === undefined ? "nothing" : (opens?.(thing) ?? "change");
            const openIt =
              fold !== undefined
                ? undefined
                : onOpen === undefined
                  ? does === "nothing"
                    ? undefined
                    : () => {
                        setOpen({ thing });
                      }
                  : () => {
                      onOpen(thing);
                    };
            const isRemovable = (onRemove !== undefined || removal !== undefined) && isLasting?.(thing) !== true;
            const menuOf = (): ReadonlyArray<MenuEntry> => [
              openIt !== undefined && {
                ...(onOpen === undefined && does === "change"
                  ? { label: "Change…", icon: PencilIcon }
                  : { label: "Open", icon: EyeIcon }),
                onSelect: openIt,
              },
              ...(entries?.(thing) ?? []),
              {
                label: "Copy name",
                icon: CopyIcon,
                onSelect: () => {
                  copyText(name);
                },
              },
              "separator",
              isRemovable && {
                label: typeof removeLabel === "function" ? removeLabel(thing) : (removeLabel ?? `${removes}…`),
                icon: Trash2Icon,
                destructive: true,
                onSelect: () => {
                  setRemoving(thing);
                },
              },
            ];
            return (
              <ContextMenu render={<div className={cn("group/thing", inset, deferredPaint)} />} entries={menuOf}>
                <SettingsRow
                  id={key}
                  title={name}
                  icon={iconOf?.(thing)}
                  mark={fold === undefined ? markOf?.(thing) : <FoldMark isOpen={fold.isOpen || isSearched} />}
                  description={detail(thing)}
                  {...searchedOf(thing)}
                  isFound={isFound?.(thing)}
                  isChanged={isChanged?.(thing)}
                  from={from?.(thing)}
                  state={state?.(thing)}
                  onReset={onReset?.(thing)}
                  onOpen={fold?.onToggle ?? openIt}
                  isExpanded={fold === undefined ? undefined : fold.isOpen || isSearched}
                  control={
                    <>
                      {handle}
                      {control?.(thing)}
                      {menu?.(thing) ?? (
                        <MenuButton
                          entries={menuOf()}
                          render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
                        >
                          <EllipsisIcon />
                        </MenuButton>
                      )}
                    </>
                  }
                >
                  {more?.(thing)}
                </SettingsRow>
              </ContextMenu>
            );
          };
          return (
            <NearRow
              key={key}
              id={key}
              title={name}
              isAtOnce={isCompact || !isLong || index < AT_ONCE}
              watch={watch}
              className={cn(inset)}
            >
              {isSortable && !isSearched ? () => <SortableThing id={key}>{draw}</SortableThing> : draw}
            </NearRow>
          );
        })}
        {left > 0 && (
          <div data-found={Math.max(0, byItself.length - listed.length)} className="p-1.5">
            <Button
              size="xs"
              variant="ghost-muted"
              className="w-full"
              onClick={() => {
                setMost({ ...most, count: all.length });
              }}
            >
              Show {left} more
            </Button>
          </div>
        )}
        {last}
      </SettingsSection>
      <Problem error={isUnread ? null : error} />
      <DialogPresence>
        {open === undefined || dialog === undefined
          ? undefined
          : open.draft !== undefined && drafts !== undefined
            ? drafts.dialog(open.draft, close)
            : dialog(open.thing, close)}
      </DialogPresence>
      <DialogPresence>
        {removing === undefined
          ? undefined
          : (removal?.(removing, onKept) ??
            (onRemove === undefined ? undefined : (
              <ConfirmDialog
                title={`${removes} ${calledInFull(removing)}?`}
                description={warning?.(removing) ?? "This can't be undone."}
                action={removes}
                onConfirm={() => onRemove(removing)}
                onClose={onKept}
              />
            )))}
      </DialogPresence>
    </>
  );
}

function SortableThing({ id, children }: { readonly id: string; readonly children: (handle: ReactNode) => ReactNode }) {
  const { setItem, style, setHandle, listeners } = useSorted(id);
  return (
    <div ref={setItem} style={style}>
      {children(
        <span
          aria-hidden="true"
          ref={setHandle}
          {...listeners}
          className="flex size-7 cursor-grab items-center justify-center text-muted-foreground"
        >
          <GripVerticalIcon className="size-4" />
        </span>,
      )}
    </div>
  );
}
