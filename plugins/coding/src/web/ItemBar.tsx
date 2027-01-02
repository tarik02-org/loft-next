import type { Project } from "@loft/domain/Project";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useThreads } from "@loft/plugin/client/known";
import { useStart } from "@loft/plugin/client/start";
import { ArticleBar } from "@loft/ui/article";
import { Button } from "@loft/ui/button";
import { copyText } from "@loft/ui/copying";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@loft/ui/menu";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import {
  EllipsisIcon,
  ExternalLinkIcon,
  LinkIcon,
  MessageSquareShareIcon,
  RefreshCwIcon,
  SquarePenIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useForgeOf, useLink, useLinksIn, useWatch } from "../client/coding.ts";
import { isOver, isPull, shortNameOf } from "../contract/Forge.ts";
import type { Issue, ItemRef, Pull } from "../contract/Forge.ts";
import { PageLink, StateIcon, lookOf } from "./presentation.tsx";
import { DoingRows } from "./useDoings.tsx";
import type { Doing, NotNow } from "./useDoings.tsx";
import { useItemMention } from "./useItemLabel.tsx";

interface ItemBarProps {
  readonly item: Pull | Issue;
  /** None on a page of its own. */
  readonly project: Project | undefined;
  readonly isFetching: boolean;
  readonly onRefresh: () => void;
  /** What only some have, before the menu. */
  readonly children?: ReactNode;
  /** What can be done with it, in the menu. */
  readonly doings: ReadonlyArray<Doing | NotNow>;
  /** What only some have in the menu, after what all have. */
  readonly rows?: ReactNode;
}

/** The only thing that stays while one reads: which one it is, and all that can be done with it as a whole. */
export function ItemBar({ item, project, isFetching, onRefresh, children, doings, rows }: ItemBarProps) {
  const { ref, url, title, state } = item;
  const { forge } = useForgeOf(ref);
  const look = lookOf(ref, state, isPull(item) ? undefined : item.status);
  return (
    <ArticleBar
      sign={<StateIcon look={look} className="size-3.5" />}
      place={ref.repository}
      name={
        <PageLink
          url={url}
          title={`Open on ${forge?.name ?? "its host"}`}
          className={cn("shrink-0 font-medium tabular-nums underline-offset-2 hover:underline", look.tone)}
        >
          {shortNameOf(ref, forge)}
        </PageLink>
      }
      title={title}
    >
      {children}
      <ItemMenu
        item={item}
        project={project}
        isFetching={isFetching}
        onRefresh={onRefresh}
        doings={doings}
        rows={rows}
      />
    </ArticleBar>
  );
}

/** All that can be done with it as a whole. */
export function ItemMenu({
  item,
  project,
  isFetching,
  onRefresh,
  doings,
  rows,
}: Pick<ItemBarProps, "item" | "project" | "isFetching" | "onRefresh" | "doings" | "rows">) {
  const { ref, url } = item;
  const { forge } = useForgeOf(ref);
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-xs" variant="ghost-muted" className="max-md:size-11" />}
        aria-label="More"
        title="More"
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="max-w-80">
        <MenuItem closeOnClick={false} onClick={onRefresh}>
          {isFetching ? <Spinner size="sm" /> : <RefreshCwIcon />}
          Refresh
        </MenuItem>
        <MessageRows item={item} />
        <ThreadRows item={item} project={project} />
        {/^https?:\/\//.test(url) && (
          <>
            <MenuItem
              onClick={() => {
                window.open(url, "_blank", "noopener,noreferrer");
              }}
            >
              <ExternalLinkIcon />
              Open on {forge?.name ?? "its host"}
            </MenuItem>
            <MenuItem
              onClick={() => {
                copyText(url);
              }}
            >
              <LinkIcon />
              Copy link
            </MenuItem>
          </>
        )}
        {doings.length > 0 && (
          <>
            <MenuSeparator />
            <DoingRows doings={doings} />
          </>
        )}
        {rows !== undefined && (
          <>
            <MenuSeparator />
            {rows}
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

function MessageRows({ item: { ref } }: Pick<ItemBarProps, "item">) {
  const { account } = useForgeOf(ref);
  const mention = useItemMention(ref);
  const goTo = useGoTo();
  const start = useStart();

  return (
    <>
      <MenuItem
        onClick={() => {
          start(goTo.newThread(mention, account?.credential));
        }}
      >
        <SquarePenIcon />
        New thread
      </MenuItem>
      <MenuItem
        onClick={() => {
          start(goTo.sendToThread(mention, account?.credential));
        }}
      >
        <MessageSquareShareIcon />
        Send to thread…
      </MenuItem>
    </>
  );
}

/** Which threads here are about it, and whether they are woken when something happens. */
function ThreadRows({ item: { ref }, project }: Pick<ItemBarProps, "item" | "project">) {
  const threads = useThreads();
  const watch = useWatch();
  const [linked] = useLinksIn(project?.id, ref);
  const here = threads.filter(
    ({ projectId, parent }) => (project === undefined || projectId === project.id) && parent === null,
  );
  if (linked !== undefined) {
    const { id, isWatched, threadId, glance } = linked;
    return (
      <MenuCheckboxItem
        checked={isWatched}
        disabled={watch.isPending || (glance !== null && isOver(glance.state))}
        onCheckedChange={() => {
          watch.mutate({ id, isWatched: !isWatched }, { failed: "Couldn't change what wakes the thread" });
        }}
      >
        Wake “{here.find((thread) => thread.id === threadId)?.title ?? ""}” by it
      </MenuCheckboxItem>
    );
  }
  const [only, ...others] = here;
  return only === undefined ? null : others.length === 0 ? (
    <LinkRow of={ref} thread={only}>
      <LinkIcon />
      <MenuItemLabel>Link to “{only.title}”</MenuItemLabel>
    </LinkRow>
  ) : (
    <MenuSub>
      <MenuSubTrigger>
        <LinkIcon />
        Link to a thread
      </MenuSubTrigger>
      <MenuSubPopup className="max-h-80 max-w-80">
        {here.map((thread) => (
          <LinkRow key={thread.id} of={ref} thread={thread}>
            <MenuItemLabel>{thread.title}</MenuItemLabel>
          </LinkRow>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

interface LinkRowProps {
  readonly of: ItemRef;
  readonly thread: ReturnType<typeof useThreads>[number];
  readonly children: ReactNode;
}

function LinkRow({ of, thread, children }: LinkRowProps) {
  const link = useLink();
  return (
    <MenuItem
      disabled={link.isPending}
      onClick={() => {
        link.mutate({ threadId: thread.id, ref: of }, { failed: "Couldn't link the thread" });
      }}
    >
      {children}
    </MenuItem>
  );
}
