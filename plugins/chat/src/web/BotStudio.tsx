import { useBringThreads, useLevels, useProjects, useThreads } from "@loft/plugin/client/known";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { Button } from "@loft/ui/button";
import { ConnectionMark, ConnectionStatus } from "@loft/ui/ConnectionStatus";
import { MenuButton } from "@loft/ui/ContextMenu";
import { DialogHeader, DialogPanel, DialogFooter, DialogTitle } from "@loft/ui/dialog";
import { DialogPresence, Modal } from "@loft/ui/dialogs";
import { Menu, MenuFilter, MenuFilterInput, MenuItem, MenuList, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { Empty, Failed, Note, Problem } from "@loft/ui/notes";
import { PersonMark } from "@loft/ui/parts";
import { ListFilter } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { Tabs } from "@loft/ui/tabs";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Equal from "effect/Equal";
import { HashIcon, UsersIcon, ChevronRightIcon, PlusIcon, EllipsisIcon, LinkIcon, UserRoundXIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { useRules, useSaveRule, useUnlinkAccount } from "../client/chat.ts";
import type { Names } from "../client/ruleWords.ts";
import { aboutName, saysInWords, settledInWords } from "../client/ruleWords.ts";
import type { PersonKind, ShownConnection } from "../contract/Chat.ts";
import type { ChatAction } from "../contract/ChatServices.ts";
import { settle, keyOf, type About, type Rule, type Says } from "../rules.ts";
import { LINK, useConnectionsOf, useDetailOf } from "./ChatsKnown.tsx";
import type { OfServiceProps } from "./ChatsKnown.tsx";
import { LinkAccount } from "./LinkAccount.tsx";
import { NewGroups } from "./NewGroups.tsx";
import { ALWAYS_THERE, EVERY, saidOf, Outcome, RuleFields, writingOf } from "./ruleEditor.tsx";

export function BotStudio({ service, look, itemKey }: OfServiceProps & { readonly itemKey: string }) {
  const { connections, error } = useConnectionsOf(service);
  const connection = connections?.find(({ id }) => id === itemKey);
  if (connection === undefined) {
    return error !== null ? (
      <Failed error={error} />
    ) : connections === undefined ? (
      <SettingsOutline />
    ) : (
      <Empty>This bot is no longer connected.</Empty>
    );
  }
  return <Bot key={connection.id} service={service} look={look} connection={connection} />;
}

function Bot({ service, look, connection }: OfServiceProps & { readonly connection: ShownConnection }) {
  const { id, name, owner, newGroups } = connection;
  const { Trouble, Zone, icon: Icon } = look;
  const detailOf = useDetailOf();
  const { isOff, statusOf, entry } = useTurnedOff(service);
  const off = isOff(id);
  const status = statusOf(id, connection.status);
  const [isLinking, setIsLinking] = useState(false);
  const [Action, setAction] = useState<ChatAction["Dialog"]>();
  const unlink = useUnlinkAccount();
  const actions = look.actions.map(({ label, icon, destructive = false, Dialog }) => ({
    label,
    icon,
    destructive,
    onSelect: () => {
      setAction(() => Dialog);
    },
  }));
  const setup = (
    <div className="grid gap-4 text-sm">
      <ConnectionStatus status={status} />
      {!off && Trouble !== undefined && <Trouble connectionId={id} />}
      {Zone !== undefined && <Zone connectionId={id} />}
    </div>
  );
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{[look.name, ...detailOf(connection)].join(" · ")}</span>
        <ConnectionMark state={status.state} />
        <MenuButton
          entries={[
            ...actions.filter(({ destructive }) => !destructive),
            owner !== null &&
              !off && {
                label: "Link another account…",
                icon: LinkIcon,
                onSelect: () => {
                  setIsLinking(true);
                },
              },
            owner !== null && {
              label: "Unlink your account",
              icon: UserRoundXIcon,
              destructive: true,
              onSelect: () => {
                unlink.mutate(id, { failed: "Couldn't unlink your account" });
              },
            },
            entry(id),
            ...actions.filter(({ destructive }) => destructive),
          ]}
          render={<Button size="icon-xs" variant="outline" aria-label={`More for ${name}`} />}
        >
          <EllipsisIcon />
        </MenuButton>
      </div>
      {owner === null ? (
        <>
          {!off && (
            <Note tone="warning" isFramed>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Link your account before the bot can answer.</span>
                <Button
                  size="xs"
                  onClick={() => {
                    setIsLinking(true);
                  }}
                >
                  {LINK}
                </Button>
              </div>
            </Note>
          )}
          {setup}
        </>
      ) : (
        <>
          {newGroups.length > 0 && <NewGroups connection={connection} />}
          <RulesForBot connection={connection} setup={setup} />
        </>
      )}
      <DialogPresence>
        {isLinking ? (
          <LinkAccount
            connection={connection}
            onClose={() => {
              setIsLinking(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
      <DialogPresence>
        {Action === undefined ? undefined : (
          <Action
            connectionId={id}
            onClose={() => {
              setAction(undefined);
            }}
          />
        )}
      </DialogPresence>
    </div>
  );
}

const TABS = [
  { id: "chats", name: "Chats & channels" },
  { id: "people", name: "People & access" },
  { id: "setup", name: "Defaults & setup" },
] as const;

function RulesForBot({
  connection: { id, name, serviceName, hasGroups, zoneId, newGroups, owner },
  setup,
}: {
  readonly connection: ShownConnection;
  readonly setup: ReactNode;
}) {
  const { data, error } = useRules(id);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("chats");
  const save = useSaveRule(id);
  const [dialog, setDialog] = useState<"all" | About>();
  const [draft, setDraft] = useState<{ original: Says; rule: Rule }>();
  const close = () => {
    save.reset();
    setDraft(undefined);
    setDialog(undefined);
  };

  const projects = useProjects();
  const threads = useThreads();
  const names: Names = {
    levels: useLevels(),
    project: (project) => projects.find((one) => one.id === project)?.name ?? "Deleted project",
    thread: (thread) => threads.find((one) => one.id === thread)?.title ?? "gone",
  };
  useBringThreads(typeof dialog !== "object" ? [] : (data?.threads ?? []).map(({ threadId }) => threadId));
  const { rules = [], known = [] } = data ?? {};
  const named = new Map(known.map((one) => [keyOf(one.about), one]));
  const nameOf = (about: About) => named.get(keyOf(about))?.name;
  const titleOf = (about: About) => aboutName(about, nameOf);
  const pending = new Set(newGroups.map(({ place }) => place));
  const available = (about: About) => about._tag !== "Place" || !pending.has(about.place);
  const stored = new Map(
    rules.filter(({ says }) => Object.keys(says).length > 0).map((rule) => [keyOf(rule.about), rule]),
  );
  const directory = known.map(({ about }) => about).filter(available);
  const abouts = [
    ...new Map(
      [...ALWAYS_THERE, ...directory, ...rules.map(({ about }) => about).filter(available)].map((about) => [
        keyOf(about),
        about,
      ]),
    ).values(),
  ];
  const defaults = abouts.filter(({ _tag }) => (tab === "chats" ? _tag === "Direct" : _tag === "Kind"));
  const subject = tab === "chats" ? "Place" : "Person";
  const entries = directory.filter(({ _tag }) => _tag === subject);
  const exceptions = abouts.filter((about) => about._tag === subject && stored.has(keyOf(about)));
  const candidates = entries.filter((about) => !stored.has(keyOf(about)));
  const browse = tab === "chats" ? "All known chats" : "All known people";
  const searchLabel = tab === "chats" ? "Find a chat" : "Find a person";
  const original = typeof dialog === "object" ? (stored.get(keyOf(dialog))?.says ?? {}) : {};
  const editing = typeof dialog === "object" ? (draft?.rule ?? { about: dialog, says: original }) : undefined;
  const changed = draft !== undefined && !Equal.equals(draft.original, original) && !save.isPending;
  const preview =
    editing === undefined ? rules : [editing, ...rules.filter((rule) => !Equal.equals(rule.about, editing.about))];
  const isAsked = useBringThreads(editing === undefined ? [] : rules.flatMap(({ says }) => destinations(says)));

  const identity = (about: About, summary?: ReactNode) => {
    const title = titleOf(about);
    const kind = named.get(keyOf(about))?.kind;
    const Icon = hasGroups ? UsersIcon : HashIcon;
    const detail =
      about._tag === "Person"
        ? [serviceName, about.userId === owner?.userId ? "You" : kind ? ROLES[kind] : undefined, about.userId]
            .filter(Boolean)
            .join(" · ")
        : serviceName;
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        {about._tag === "Person" ? (
          <PersonMark name={title} isBot={kind === "bot"} className="size-8 text-xs" />
        ) : (
          <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        )}
        <span className="grid min-w-0 gap-0.5">
          <span className="truncate font-medium">{title}</span>
          <span className="text-xs wrap-anywhere text-muted-foreground">{detail}</span>
          {summary}
        </span>
      </span>
    );
  };

  const rows = (list: ReadonlyArray<About>, directoryRow = false) => (
    <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card empty:hidden">
      {list.map((about) => {
        const key = keyOf(about);
        const says =
          about._tag === "Kind" || about._tag === "Direct" || about._tag === "Everywhere"
            ? saidOf(rules, about, hasGroups)
            : (stored.get(key)?.says ?? {});
        const kind = about._tag === "Person" && about.userId !== owner?.userId ? named.get(key)?.kind : "member";
        const person = about._tag === "Kind" || about._tag === "Person";
        const result =
          kind === null || kind === undefined
            ? undefined
            : settle(rules, writingOf(person ? about : undefined, kind, person ? undefined : about, hasGroups, owner));
        const access =
          result === undefined
            ? "Unknown level"
            : `${person ? "Direct chats" : "Members"}: ${settledInWords(result, "may", names)}${keyOf(result.may.from) === key ? "" : ` · ${titleOf(result.may.from)}`}`;
        const summary = (
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
            {!directoryRow && <span className="font-medium wrap-anywhere">{titleOf(about)}</span>}
            {about._tag !== "Everywhere" && (
              <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">{access}</span>
            )}
            {(says.may === undefined || Object.keys(says).length > 1 || result?.may.value !== says.may) && (
              <Summary about={about} says={says} names={names} />
            )}
          </span>
        );

        return (
          <button
            type="button"
            key={key}
            className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted"
            onClick={() => {
              setDialog(about);
            }}
          >
            {directoryRow ? identity(about, summary) : summary}
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <Tabs
        label={`${name} settings`}
        options={TABS}
        value={tab}
        className="overflow-x-auto"
        tabClassName="@max-md:flex-1 @max-md:px-1"
        onChange={setTab}
      >
        <div className="grid min-w-0 grid-cols-1 gap-4">
          {tab === "setup" && setup}
          <Failed error={error} />
          {data === undefined ? (
            error === null && <SettingsOutline />
          ) : tab === "setup" ? (
            rows([EVERY])
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 text-sm">
                <h3 className="font-medium">Default rules</h3>
                {rows(defaults)}
              </div>
              <div className="flex items-center justify-between gap-2 text-sm">
                <h3 className="font-medium">Exceptions ({exceptions.length})</h3>
                <AddRule
                  identity={identity}
                  entries={candidates}
                  label={searchLabel}
                  titleOf={titleOf}
                  onChoose={setDialog}
                />
              </div>
              <RuleList key={tab} entries={exceptions} label={searchLabel} titleOf={titleOf} rows={rows} />
              <Button
                variant="outline"
                className="justify-between"
                onClick={() => {
                  setDialog("all");
                }}
              >
                {browse} ({entries.length})<ChevronRightIcon />
              </Button>
            </>
          )}
        </div>
      </Tabs>
      <DialogPresence>
        {dialog !== undefined && data !== undefined && (editing === undefined || available(editing.about)) ? (
          <Modal
            className="sm:h-[min(85dvh,48rem)] sm:max-w-2xl max-sm:fixed max-sm:inset-x-0 max-sm:top-(--phone-top,0px) max-sm:h-(--phone-height,100dvh) max-sm:pt-(--safe-top,0px)"
            onClose={() => {
              if (!save.isPending) {
                close();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{editing !== undefined ? titleOf(editing.about) : browse}</DialogTitle>
            </DialogHeader>
            <DialogPanel key={editing === undefined ? "picker" : "editor"} className="grid grid-cols-1 gap-4 space-y-0">
              {editing === undefined ? (
                <RuleList
                  entries={entries}
                  label={searchLabel}
                  titleOf={titleOf}
                  rows={(list) => rows(list, true)}
                  searchable
                />
              ) : changed ? (
                <Note tone="warning">
                  This rule changed elsewhere. Close it and open it again to edit the latest version.
                </Note>
              ) : isAsked ? (
                <SettingsOutline />
              ) : (
                <>
                  <fieldset disabled={save.isPending} className="contents">
                    <RuleFields
                      title={titleOf(editing.about)}
                      about={editing.about}
                      onChange={(says) => {
                        setDraft({ original, rule: { ...editing, says } });
                      }}
                      hasGroups={hasGroups}
                      zoneId={zoneId}
                      rules={preview}
                      names={names}
                      used={data.threads}
                    />
                  </fieldset>
                  <Outcome
                    selected={editing.about}
                    abouts={abouts}
                    known={known}
                    rules={preview}
                    nameOf={nameOf}
                    names={names}
                    hasGroups={hasGroups}
                    owner={owner}
                  />
                  <Problem error={save.error} />
                </>
              )}
            </DialogPanel>
            <DialogFooter className="mt-auto max-sm:flex-row max-sm:justify-end">
              <Button variant="outline" disabled={save.isPending} onClick={close}>
                Cancel
              </Button>
              {editing !== undefined && (
                <Button
                  isBusy={save.isPending}
                  disabled={changed || isAsked || Equal.equals(editing.says, original)}
                  onClick={() => {
                    save.mutate(editing, { failed: SHOWN_HERE, onSuccess: close });
                  }}
                >
                  Save
                </Button>
              )}
            </DialogFooter>
          </Modal>
        ) : undefined}
      </DialogPresence>
    </>
  );
}

const destinations = ({ goesTo, writesFirst }: Says) =>
  [goesTo, writesFirst].flatMap((one) => (typeof one === "object" && one?._tag === "Thread" ? [one.threadId] : []));

function Summary({ about, says, names }: Rule & { readonly names: Names }) {
  const loading = useBringThreads(destinations(says));
  const summary = loading ? undefined : saysInWords(about, says, names);
  return summary ? (
    <span className="basis-full truncate text-xs text-muted-foreground">Rule: {summary}</span>
  ) : undefined;
}

const PAGE_SIZE = 20;

interface DirectoryProps {
  readonly entries: ReadonlyArray<About>;
  readonly label: string;
  readonly titleOf: (about: About) => string;
}

const ROLES: Readonly<Record<PersonKind, string>> = {
  member: "Member",
  guest: "Guest",
  stranger: "Outside",
  bot: "Bot",
};

function AddRule({
  identity,
  entries,
  label,
  titleOf,
  onChoose,
}: DirectoryProps & { readonly identity: (about: About) => ReactNode; readonly onChoose: (about: About) => void }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const words = SearchWords.of(query);
  const matches = entries.filter((about) => SearchWords.areIn(titleOf(about), words));
  const search = (value: string) => {
    setQuery(value);
    setLimit(PAGE_SIZE);
  };

  return (
    <MenuFilter filter={null} autoHighlight="always" value={query} onValueChange={search}>
      <Menu
        onOpenChange={() => {
          search("");
        }}
      >
        <MenuTrigger disabled={entries.length === 0} render={<Button variant="outline" size="sm" />}>
          <PlusIcon />
          Add rule
        </MenuTrigger>
        <MenuPopup align="end" className="w-72">
          <MenuFilterInput aria-label={label} placeholder={label} />
          <MenuList className="max-h-64 overflow-y-auto">
            {matches.slice(0, limit).map((about) => (
              <MenuItem
                key={keyOf(about)}
                onClick={() => {
                  onChoose(about);
                }}
              >
                {identity(about)}
              </MenuItem>
            ))}
            {matches.length > limit && (
              <MenuItem
                closeOnClick={false}
                onClick={() => {
                  setLimit(limit + PAGE_SIZE);
                }}
              >
                Show more
              </MenuItem>
            )}
          </MenuList>
          {matches.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No results</p>}
        </MenuPopup>
      </Menu>
    </MenuFilter>
  );
}

function RuleList({
  entries,
  label,
  titleOf,
  rows,
  searchable = false,
}: DirectoryProps & {
  readonly rows: (list: ReadonlyArray<About>) => ReactNode;
  readonly searchable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const start = useRef<HTMLDivElement>(null);
  const words = SearchWords.of(query);
  const items = entries.filter((about) => SearchWords.areIn(titleOf(about), words));
  const pages = Math.ceil(items.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(page, pages - 1));
  const go = (next: number) => {
    start.current?.focus({ preventScroll: true });
    start.current?.scrollIntoView({ block: "start" });
    setPage(next);
  };

  return (
    <div ref={start} tabIndex={-1} className="grid grid-cols-1 gap-3 text-sm outline-none">
      {(searchable || entries.length > PAGE_SIZE || query.length > 0) && (
        <ListFilter
          label={label}
          value={query}
          onChange={(value) => {
            setQuery(value);
            setPage(0);
          }}
        />
      )}
      {items.length === 0 && (searchable || query.length > 0) && <Empty>No results</Empty>}
      {rows(items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE))}
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={current === 0}
            onClick={() => {
              go(current - 1);
            }}
          >
            Previous
          </Button>
          {current + 1} of {pages}
          <Button
            size="sm"
            variant="outline"
            disabled={current + 1 === pages}
            onClick={() => {
              go(current + 1);
            }}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
