import type { Project } from "@loft/domain/Project";
import { ChangesLookRows, ChangesLooks, Look } from "@loft/plugin/kit/ChangesLooks";
import { testsHidden, useChangesLooks, useTestFiles } from "@loft/plugin/client/changesView";
import { FindRow } from "@loft/plugin/kit/FindRow";
import { useFindOnPage } from "@loft/plugin/kit/useFindOnPage";
import { usePreference, useView, useViewRef } from "@loft/plugin/client/view";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { Choice } from "@loft/ui/Choice";
import { DiffStat } from "@loft/ui/DiffStat";
import { FindBar } from "@loft/ui/FindBar";
import { Tip } from "@loft/ui/Tip";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { later } from "@loft/ui/later";
import { useMovingTitle } from "@loft/ui/movingTitle";
import { ChangesOutline } from "@loft/ui/Outline";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";
import { ArrowRightIcon, CircleXIcon, FolderTreeIcon } from "lucide-react";
import { Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import { CODE } from "../client/tabs.ts";
import { useAccess, useFiles, useForgeOf, usePull, useRights, useWantedChanges } from "../client/coding.ts";
import { useVersions } from "../client/versions.ts";
import { useEditing } from "../client/editing.ts";
import { useReviewDraft } from "../client/reviewing.ts";
import { hasFailed, isOver } from "../contract/Forge.ts";
import type { ItemRef, Pull, PullFile } from "../contract/Forge.ts";
import { Conversation, OrderRow } from "./Conversation.tsx";
import { Fact, Facts } from "./Facts.tsx";
import { Description, Head } from "./Head.tsx";
import { ItemBar, ItemMenu } from "./ItemBar.tsx";
import { MergeButton } from "./MergeButton.tsx";
import { MergeSheet } from "./MergeSheet.tsx";
import { Obstacles } from "./Obstacles.tsx";
import { BasePicker, LabelPicker, PeoplePicker } from "./Pickers.tsx";
import { ReadyButton } from "./ReadyButton.tsx";
import { PendingReviewButton, ReviewButton, ReviewSheet } from "./ReviewButton.tsx";
import { ThreadCard } from "./ReviewThread.tsx";
import { Speakers } from "./Speakers.tsx";
import { StackRows } from "./StackRows.tsx";
import { Waiting } from "./Waiting.tsx";
import { Avatar, LabelChip, PersonLabel, VerdictIcon, lookOf } from "./presentation.tsx";
import { VERDICT_WORDS } from "../client/words.ts";
import { reviewersOf } from "../client/reviews.ts";
import { useAreLinesWanted } from "./useAreLinesWanted.ts";
import { useDoings } from "./useDoings.tsx";

// What draws changes is large, and most look only at what was said.
const CodeTab = later(() => import("./CodeTab.tsx").then((file) => file.CodeTab));

const Part = Schema.Literals(["overview", "code"]);
const NO_FILES: ReadonlyArray<PullFile> = [];

/** In the size of letters: where the bar has room for how changes are drawn, and where those have their files beside them. */
const ROOMS = [36, 44] as const;

/** How many of these a tab has. */
function useRooms() {
  const [rooms, setRooms] = useState<number>(ROOMS.length);
  const ref = useCallback((element: Element | null) => {
    if (element === null) {
      return undefined;
    }
    const letter = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const observer = new ResizeObserver(([entry]) => {
      // One in a tab at the back has no width.
      if (entry !== undefined && entry.contentRect.width > 0) {
        setRooms(ROOMS.filter((room) => entry.contentRect.width >= room * letter).length);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { hasLooks: rooms > 0, isWide: rooms > 1, ref };
}

/** What comes into sight as the part changes. */
const COMES = "transition-opacity duration-(--fold-duration) motion-safe:starting:opacity-0";

interface PullTabProps {
  readonly of: ItemRef;
  /** None on a page of its own. */
  readonly project: Project | undefined;
  readonly shown: boolean;
}

export function PullTab({ of, project, shown }: PullTabProps) {
  const { data: pull, error, isFetching, refetch } = usePull(of, shown);
  useAccess(of);
  return pull === undefined ? (
    <Waiting error={error} what="This pull request" />
  ) : (
    <PullPage
      pull={pull}
      project={project}
      shown={shown}
      isFetching={isFetching}
      onRefresh={() => {
        void refetch();
      }}
    />
  );
}

interface PullPageProps extends Pick<PullTabProps, "project" | "shown"> {
  readonly pull: Pull;
  readonly isFetching: boolean;
  readonly onRefresh: () => void;
}

function PullPage({ pull, project, shown, isFetching, onRefresh }: PullPageProps) {
  const of = pull.ref;
  const [part, setPart] = useView("part", Part, "overview");
  const isPhone = useIsPhone();
  const tabs = useTabs();
  const start = useStart();
  // On a phone it is a page of its own.
  const isCode = part === "code" && !isPhone;
  const versions = useVersions(of, shown && isCode);
  const showCode = () => {
    versions.choose(undefined);
    if (isPhone) {
      start(tabs.open(CODE.at(of)));
    } else {
      setPart("code");
    }
  };
  const { hasLooks, isWide, ref: widthRef } = useRooms();
  /** Beside the changes it stays as a person left it. Over them it is only for a choice. */
  const [isTreeBeside, setIsTreeBeside] = usePreference("coding/tree-beside", Schema.Boolean, true);
  const [isTreeOver, setIsTreeOver] = useState(false);
  const [isTreeOn, setIsTreeOn] = isWide ? [isTreeBeside, setIsTreeBeside] : [isTreeOver, setIsTreeOver];
  const title = useMovingTitle();
  const scroll = useRef<AnchoredScrollHandle>(null);
  const { tests } = useChangesLooks();
  // How many of them are tests is in their paths alone.
  const { data: all } = useFiles(of, pull.commit, shown && (isCode || !tests.isOn));
  const comparing = isCode && versions.selected !== undefined;
  const files = comparing ? versions.comparison.data?.files : all;
  const count = comparing ? files?.length : pull.files;
  const { hidden } = useTestFiles(files);

  const areLinesWanted = useAreLinesWanted(of);
  const showLines = useEffectEvent(showCode);
  useEffect(() => {
    if (areLinesWanted && shown) {
      showLines();
    }
  }, [areLinesWanted, shown]);
  const { areWanted, done } = useWantedChanges(of);
  const showChanges = useEffectEvent(() => {
    showCode();
    done();
  });
  useEffect(() => {
    if (areWanted) {
      showChanges();
    }
  }, [areWanted]);

  const root = useRef<HTMLDivElement>(null);
  const find = useFindOnPage({ label: "Find in the overview", root, scroll, isOff: isCode });
  const editing = useEditing(pull);
  const { review } = useReviewDraft(of);
  const { isOwn, mayEdit, mayManage } = useRights(pull);
  const { forge, account } = useForgeOf(of);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const doings = useDoings(pull, {
    shown,
    onEdit: () => {
      setPart("overview");
      editing.begin();
      scroll.current?.toStart();
    },
    onReview: () => {
      setIsReviewOpen(true);
    },
  });
  const isAsked = pull.reviewers.some(({ login }) => login === account?.person.login);
  const hasReview =
    forge?.reviews !== undefined &&
    !isOver(pull.state) &&
    ((isCode && !isOwn) || isAsked || isReviewOpen || review.comments.length > 0 || review.body !== "");
  const isDraft = pull.state === "draft";
  const failed = pull.checks.filter(hasFailed).length;
  const showObstacles = () => {
    setPart("overview");
    scroll.current?.toStart();
  };
  if (isPhone) {
    return (
      <div className="flex h-full min-w-0 flex-col bg-background">
        <Overview pull={pull} editing={editing} titleRef={title.pageRef} scroll={scroll} root={root} find={find} />
        <div className="flex shrink-0 gap-2 border-t border-border/60 p-2 in-data-keyboard:hidden">
          <Button variant="secondary" className="h-11 flex-1 text-base" onClick={showCode}>
            {Plural.count(pull.files, "file")}
            {pull.added !== null && pull.removed !== null && (
              <DiffStat added={pull.added} removed={pull.removed} inline className="text-sm" />
            )}
          </Button>
          <PendingReviewButton
            pull={pull}
            onOpen={() => {
              setIsReviewOpen(true);
            }}
          />
          {!isOver(pull.state) && (isDraft ? mayEdit : mayManage) && <MergeSheet pull={pull} />}
          <ItemMenu
            item={pull}
            project={project}
            isFetching={isFetching}
            onRefresh={onRefresh}
            doings={doings}
            rows={
              <>
                <OrderRow />
                <FindRow onFind={find.start} />
              </>
            }
          />
        </div>
        <ReviewSheet pull={pull} isOpen={isReviewOpen} onOpenChange={setIsReviewOpen} />
      </div>
    );
  }
  return (
    <div ref={widthRef} className="flex h-full min-w-0 flex-col bg-background">
      <ItemBar
        item={pull}
        project={project}
        titleRef={title.barRef}
        isFetching={isFetching}
        onRefresh={onRefresh}
        doings={doings}
        rows={!isCode ? <OrderRow /> : hasLooks ? undefined : <ChangesLookRows files={files ?? NO_FILES} />}
      >
        {isCode && (
          <span className={cn("flex shrink-0 items-center gap-1", COMES)}>
            {hasLooks && <ChangesLooks files={files ?? NO_FILES} />}
            <Look label="File tree" pressed={isTreeOn} onToggle={setIsTreeOn}>
              <FolderTreeIcon className="size-3.5" />
            </Look>
          </span>
        )}
        <Choice
          label="Part"
          size="sm"
          className="shrink-0"
          options={[
            { id: "overview", name: "Overview" },
            {
              id: "code",
              name: count === undefined ? "Code" : hidden > 0 ? `Code ${count - hidden} of ${count}` : `Code ${count}`,
              tip: hidden > 0 ? testsHidden(hidden) : undefined,
            },
          ]}
          value={part}
          onChange={(next) => {
            versions.choose(undefined);
            setPart(next);
          }}
        />
        {failed > 0 && (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 gap-1 px-1 text-destructive-foreground tabular-nums"
            aria-label={`${Plural.count(failed, "check")} failed`}
            title={`${Plural.count(failed, "check")} failed`}
            onClick={showObstacles}
          >
            <CircleXIcon className="text-destructive" />
            {failed}
          </Button>
        )}
        {hasReview && <ReviewButton pull={pull} isOpen={isReviewOpen} onOpenChange={setIsReviewOpen} />}
        {isDraft
          ? mayEdit && <ReadyButton pull={pull} />
          : !isOver(pull.state) && mayManage && <MergeButton pull={pull} onHeldUp={showObstacles} />}
      </ItemBar>
      <div key={part} className={cn("flex min-h-0 min-w-0 flex-1 flex-col", COMES)}>
        {isCode ? (
          <Suspense fallback={<ChangesOutline hasBar={false} />}>
            <CodeTab
              versions={versions}
              pull={pull}
              shown={shown}
              tree={{
                isOn: isTreeOn,
                onHide: () => {
                  setIsTreeOn(false);
                },
              }}
            />
          </Suspense>
        ) : (
          <Overview pull={pull} editing={editing} titleRef={title.pageRef} scroll={scroll} root={root} find={find} />
        )}
      </div>
    </div>
  );
}

interface OverviewProps {
  readonly pull: Pull;
  readonly editing: ReturnType<typeof useEditing>;
  readonly titleRef: ReturnType<typeof useMovingTitle>["pageRef"];
  readonly scroll: React.Ref<AnchoredScrollHandle>;
  readonly root: React.Ref<HTMLDivElement>;
  readonly find: ReturnType<typeof useFindOnPage>;
}

function Overview({ pull, editing, titleRef, scroll, root, find }: OverviewProps) {
  const { ref, head, base, files, added, removed, labels, assignees, body, entries } = pull;
  const kept = useViewRef("overview/scroll", Anchor);
  const reviewers = reviewersOf(pull);
  const isPhone = useIsPhone();
  const look = lookOf(ref, pull.state);
  const { mayEdit, mayManage } = useRights(pull);
  const isOpen = !isOver(pull.state);
  return (
    <div ref={root} data-find-marks="" className="relative flex min-h-0 flex-1 flex-col">
      {find.bar !== undefined && <FindBar {...find.bar} />}
      <AnchoredScroll
        kept={kept}
        handle={scroll}
        className="[container:item/size] min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        contentClassName="grid min-h-full grid-cols-1 grid-rows-[auto_auto_1fr] @min-[44rem]/item:grid-cols-[minmax(0,1fr)_13rem] @min-[44rem]/item:grid-rows-[auto_1fr]"
      >
        <Head item={pull} titleRef={titleRef} editing={mayEdit ? editing : undefined}>
          {isPhone && (
            <span className={cn("flex items-center gap-1 font-medium", look.tone)}>
              <look.icon aria-hidden className="size-3.5" />
              {look.label}
            </span>
          )}
          <span className="flex min-w-0 items-center gap-1.5 font-mono">
            <Tip says={head} whenCut>
              <span className="min-w-0 truncate">{head}</span>
            </Tip>
            <ArrowRightIcon aria-label="into" className="size-3 shrink-0 opacity-60" />
            {/* That of one in a stack is the branch of the one below it. */}
            {mayEdit && isOpen && pull.stack === undefined ? (
              <BasePicker pull={pull} />
            ) : (
              <Tip says={base} whenCut>
                <span className="min-w-0 truncate">{base}</span>
              </Tip>
            )}
          </span>
        </Head>
        <Facts>
          {(reviewers.length > 0 || (mayManage && isOpen)) && (
            <Fact
              label="Reviewers"
              action={mayManage && isOpen && <PeoplePicker of={pull} what="reviewers" now={pull.reviewers} />}
            >
              {reviewers.map(({ person, verdict }) => (
                <Tip key={person.login} says={`${person.login}: ${VERDICT_WORDS[verdict]}`}>
                  <span className="flex min-w-0 items-center gap-1.5 @min-[44rem]/item:w-full">
                    <Avatar person={person} />
                    <span className="min-w-0 truncate @max-[28rem]/item:sr-only @min-[44rem]/item:flex-1">
                      {person.login}
                    </span>
                    <VerdictIcon verdict={verdict} />
                  </span>
                </Tip>
              ))}
            </Fact>
          )}
          {(assignees.length > 0 || mayManage) && (
            <Fact label="Assignees" action={mayManage && <PeoplePicker of={pull} what="assignees" now={assignees} />}>
              {/* In a line, where no fact has its label, they would look like reviewers. */}
              {assignees.length > 0 && (
                <span aria-hidden className="text-muted-foreground @min-[44rem]/item:hidden">
                  Assigned to
                </span>
              )}
              {assignees.map((person) => (
                <PersonLabel key={person.login} person={person} />
              ))}
            </Fact>
          )}
          {(labels.length > 0 || mayManage) && (
            <Fact label="Labels" action={mayManage && <LabelPicker of={ref} now={labels} />}>
              {labels.map((label) => (
                <LabelChip key={label.name} label={label} />
              ))}
            </Fact>
          )}
          <Fact label="Changes">
            <span className="tabular-nums">{Plural.count(files, "file")}</span>
            {added !== null && removed !== null && <DiffStat added={added} removed={removed} inline />}
          </Fact>
          <Speakers of={ref} />
        </Facts>
        <div className="max-w-5xl min-w-0 space-y-4 px-4 pt-3 pb-6">
          {pull.stack !== undefined && <StackRows of={ref} stack={pull.stack} mayMerge={mayManage} />}
          <Obstacles pull={pull} />
          {editing.edit === undefined && <Description text={body} />}
          <Conversation
            of={ref}
            entries={entries}
            isSearched={find.isLooking}
            renderThread={(thread) => <ThreadCard key={thread.id} pull={pull} thread={thread} />}
          />
        </div>
      </AnchoredScroll>
    </div>
  );
}
