import type { Project } from "@loft/domain/Project";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useViewRef } from "@loft/plugin/client/view";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { FindRow } from "@loft/plugin/kit/FindRow";
import { useFindOnPage } from "@loft/plugin/kit/useFindOnPage";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { FindBar } from "@loft/ui/FindBar";
import { Problem } from "@loft/ui/notes";
import { Tip } from "@loft/ui/Tip";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSearchInput, MenuSeparator, MenuTrigger } from "@loft/ui/menu";
import { useMovingTitle } from "@loft/ui/movingTitle";
import { OPENS } from "@loft/ui/opens";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, UserPlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  SEARCH_PAUSE_MILLISECONDS,
  useAccess,
  useAssign,
  useForgeOf,
  useIssue,
  useMove,
  usePeople,
  useRights,
} from "../client/coding.ts";
import { useEditing } from "../client/editing.ts";
import { shortNameOf } from "../contract/Forge.ts";
import type { Issue, ItemRef, RelatedIssue } from "../contract/Forge.ts";
import { Conversation, OrderRow } from "./Conversation.tsx";
import { Fact, Facts } from "./Facts.tsx";
import { Description, Head } from "./Head.tsx";
import { ItemBar } from "./ItemBar.tsx";
import { LabelPicker, PeoplePicker } from "./Pickers.tsx";
import { Speakers } from "./Speakers.tsx";
import { useDoings } from "./useDoings.tsx";
import { Waiting } from "./Waiting.tsx";
import { LabelChip, PersonLabel, StateIcon, lookOf, statusLook } from "./presentation.tsx";

interface IssueTabProps {
  readonly of: ItemRef;
  /** None on a page of its own. */
  readonly project: Project | undefined;
  readonly shown: boolean;
  readonly open: (ref: ItemRef) => TabAddress;
}

export function IssueTab({ of, project, shown, open }: IssueTabProps) {
  const { data: issue, error, isFetching, refetch } = useIssue(of, shown);
  useAccess(of);
  return issue === undefined ? (
    <Waiting error={error} what="This issue" />
  ) : (
    <IssuePage
      issue={issue}
      project={project}
      shown={shown}
      open={open}
      isFetching={isFetching}
      onRefresh={() => {
        void refetch();
      }}
    />
  );
}

interface IssuePageProps extends Pick<IssueTabProps, "project" | "shown" | "open"> {
  readonly issue: Issue;
  readonly isFetching: boolean;
  readonly onRefresh: () => void;
}

function IssuePage({ issue, project, shown, open, isFetching, onRefresh }: IssuePageProps) {
  const of = issue.ref;
  const { forge } = useForgeOf(of);
  const move = useMove();
  const assign = useAssign();
  const kept = useViewRef("scroll", Anchor);
  const title = useMovingTitle();
  const scroll = useRef<AnchoredScrollHandle>(null);
  const isPhone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  const find = useFindOnPage({ label: "Find in the issue", root, scroll });
  const editing = useEditing(issue);
  const { mayEdit, mayManage } = useRights(issue);
  const doings = useDoings(issue, {
    shown,
    onEdit: () => {
      editing.begin();
      scroll.current?.toStart();
    },
  });
  const isTracked = forge?.can.includes("tracker") === true;
  const { labels, assignees, type, priority, parent, relations = [], body, entries } = issue;
  const refusal = move.error ?? assign.error;
  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <ItemBar
        item={issue}
        project={project}
        titleRef={title.barRef}
        isFetching={isFetching}
        onRefresh={onRefresh}
        doings={doings}
        rows={
          <>
            <OrderRow />
            {isPhone && <FindRow onFind={find.start} />}
          </>
        }
      >
        <StatusMenu
          issue={issue}
          isBusy={move.isPending}
          onMove={(to) => {
            assign.reset();
            move.mutate({ ref: of, to }, { failed: SHOWN_HERE });
          }}
        />
      </ItemBar>
      <div ref={root} data-find-marks="" className="relative flex min-h-0 flex-1 flex-col">
        {find.bar !== undefined && <FindBar {...find.bar} />}
        <AnchoredScroll
          kept={kept}
          handle={scroll}
          className="[container:item/size] min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
          contentClassName="grid min-h-full grid-cols-1 grid-rows-[auto_auto_1fr] @min-[44rem]/item:grid-cols-[minmax(0,1fr)_13rem] @min-[44rem]/item:grid-rows-[auto_1fr]"
        >
          <Head item={issue} titleRef={title.pageRef} editing={mayEdit ? editing : undefined} />
          <Facts>
            <Fact
              label="Assignees"
              action={
                !isTracked ? (
                  mayManage && <PeoplePicker of={issue} what="assignees" now={assignees} />
                ) : (
                  <AssigneePicker
                    issue={issue}
                    isBusy={assign.isPending}
                    onAssign={(to) => {
                      move.reset();
                      assign.mutate({ ref: of, to }, { failed: SHOWN_HERE });
                    }}
                  />
                )
              }
            >
              {assignees.map((person) => (
                <PersonLabel key={person.login} person={person} />
              ))}
              {assignees.length === 0 && <span className="text-muted-foreground">Nobody</span>}
            </Fact>
            {type !== undefined && <Fact label="Type">{type}</Fact>}
            {priority !== undefined && <Fact label="Priority">{priority}</Fact>}
            {parent !== undefined && (
              <Fact label="Parent">
                <RelatedRow issue={parent} open={open} className="-mx-2 py-0.5 text-xs" />
              </Fact>
            )}
            {(labels.length > 0 || mayManage) && (
              <Fact label="Labels" action={mayManage && <LabelPicker of={of} now={labels} />}>
                {labels.map((label) => (
                  <LabelChip key={label.name} label={label} />
                ))}
              </Fact>
            )}
            <Speakers of={of} />
          </Facts>
          <div className="max-w-5xl min-w-0 space-y-4 px-4 pt-3 pb-6">
            <Problem error={refusal} />
            {editing.edit === undefined && <Description text={body} />}
            {relations.length > 0 && (
              <section aria-label="Linked issues" data-anchor="linked">
                <h3 className="mb-1 text-xs text-muted-foreground">Linked issues</h3>
                <ul className="-mx-2 flex flex-col gap-1">
                  {relations.map(({ how, issue: other }) => (
                    <li key={`${how} ${other.url}`}>
                      <RelatedRow issue={other} how={how} open={open} className="py-1.5 text-sm" />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <Conversation of={of} entries={entries} isSearched={find.isLooking} />
          </div>
        </AnchoredScroll>
      </div>
    </div>
  );
}

interface StatusMenuProps {
  readonly issue: Issue;
  readonly isBusy: boolean;
  readonly onMove: (id: string) => void;
}

/** Where it is in its workflow, and where it can go from there. */
function StatusMenu({ issue: { status, moves }, isBusy, onMove }: StatusMenuProps) {
  if (status === undefined) {
    return null;
  }
  const look = statusLook(status);
  const now = (
    <>
      <look.icon aria-hidden className={cn("size-3.5 shrink-0", look.tone)} />
      <span className="max-w-40 truncate">{status.name}</span>
    </>
  );
  if (moves === undefined || moves.length === 0) {
    return <span className="flex shrink-0 items-center gap-1 font-medium">{now}</span>;
  }
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="xs" variant="outline" aria-label={`Status, ${status.name}`} disabled={isBusy} />}
      >
        {now}
        <ChevronDownIcon aria-hidden className="size-3" />
      </MenuTrigger>
      <MenuPopup align="end" className="max-w-80">
        {moves.map(({ id, name, to }) => {
          const next = statusLook(to);
          return (
            <MenuItem
              key={id}
              onClick={() => {
                onMove(id);
              }}
            >
              <next.icon aria-hidden className={cn("size-3.5 shrink-0", next.tone)} />
              <span className="truncate">{to.name}</span>
              {name !== to.name && <MenuItemDetail>{name}</MenuItemDetail>}
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

interface AssigneePickerProps {
  readonly issue: Issue;
  readonly isBusy: boolean;
  /** To the one with this ID, to the account itself by `me`, or to nobody. */
  readonly onAssign: (to: string | null) => void;
}

function AssigneePicker({ issue: { ref, assignees }, isBusy, onAssign }: AssigneePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState("");
  const people = usePeople(ref, useSettledDown(text.trim(), SEARCH_PAUSE_MILLISECONDS), isOpen);
  const holds = (login: string) => assignees.some((person) => person.login === login);
  return (
    <Menu
      open={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        setText("");
      }}
    >
      <Tip says="Change assignee">
        <MenuTrigger
          render={<Button size="icon-xs" variant="ghost-muted" disabled={isBusy} />}
          aria-label="Change assignee"
        >
          <UserPlusIcon />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="start" className="max-h-80 w-64">
        <MenuSearchInput
          autoFocus
          aria-label="Search people"
          placeholder="Search people"
          value={text}
          busy={people.isFetching}
          onChange={({ target }) => {
            setText(target.value);
          }}
        />
        {text === "" && (
          <>
            <MenuItem
              onClick={() => {
                onAssign("me");
              }}
            >
              Assign to me
            </MenuItem>
            {assignees.length > 0 && (
              <MenuItem
                onClick={() => {
                  onAssign(null);
                }}
              >
                Unassign
              </MenuItem>
            )}
            <MenuSeparator />
          </>
        )}
        {people.error !== null && <p className="px-2 py-1.5 text-xs text-error-foreground">{people.error.message}</p>}
        {people.data?.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No results</p>}
        {people.data?.map(({ id, person }) => (
          <MenuItem
            key={id}
            onClick={() => {
              onAssign(id);
            }}
          >
            <PersonLabel person={person} />
            {holds(person.login) && <CheckIcon aria-label="Assigned" className="ml-auto size-3.5 shrink-0" />}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

interface RelatedRowProps {
  readonly issue: RelatedIssue;
  readonly how?: string;
  readonly open: IssueTabProps["open"];
  readonly className: string;
}

function RelatedRow({ issue: { ref, title, state, status }, how, open, className }: RelatedRowProps) {
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(ref);
  return (
    <button
      {...OPENS}
      type="button"
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
      onClick={() => {
        start(tabs.open(open(ref)));
      }}
    >
      {how !== undefined && (
        <Tip says={how} whenCut>
          <span className="w-28 shrink-0 truncate text-xs text-muted-foreground">{how}</span>
        </Tip>
      )}
      <StateIcon look={lookOf(ref, state, status)} className="size-3.5" />
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortNameOf(ref, forge)}</span>
      <span data-find="" className="min-w-0 flex-1 truncate">
        {title}
      </span>
    </button>
  );
}
