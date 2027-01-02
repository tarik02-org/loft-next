import type { Project } from "@loft/domain/Project";
import { ChangesLookRows, ChangesLooks, Look } from "@loft/plugin/kit/ChangesLooks";
import { testsHidden, useChangesLooks, useTestFiles } from "@loft/plugin/client/changesView";
import { usePreference, useView } from "@loft/plugin/client/view";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { Article, ArticleFoot, Coming } from "@loft/ui/article";
import type { ArticleHandle } from "@loft/ui/article";
import { Choice } from "@loft/ui/Choice";
import { DiffStat } from "@loft/ui/DiffStat";
import { Button } from "@loft/ui/button";
import { later } from "@loft/ui/later";
import { ChangesOutline } from "@loft/ui/Outline";
import { useIsPhone } from "@loft/ui/useIsPhone";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";
import { CircleXIcon, FolderTreeIcon } from "lucide-react";
import { Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { CODE } from "../client/tabs.ts";
import { useAccess, useFiles, useForgeOf, usePull, useRights, useWantedChanges } from "../client/coding.ts";
import { useVersions } from "../client/versions.ts";
import { useEditing } from "../client/editing.ts";
import { useReviewDraft } from "../client/reviewing.ts";
import { hasFailed, isOver } from "../contract/Forge.ts";
import type { ItemRef, Pull, PullFile } from "../contract/Forge.ts";
import { OrderRow } from "./Conversation.tsx";
import { ItemBar, ItemMenu } from "./ItemBar.tsx";
import { MergeButton } from "./MergeButton.tsx";
import { MergeSheet } from "./MergeSheet.tsx";
import { PullOverview } from "./PullOverview.tsx";
import { ReadyButton } from "./ReadyButton.tsx";
import { PendingReviewButton, ReviewButton, ReviewSheet } from "./ReviewButton.tsx";
import { Waiting } from "./Waiting.tsx";
import { useAreLinesWanted } from "./useAreLinesWanted.ts";
import { useDoings } from "./useDoings.tsx";

// What draws changes is large, and most look only at what was said.
const CodeTab = later(() => import("./CodeTab.tsx").then((file) => file.CodeTab));

const Part = Schema.Literals(["overview", "code"]);
const NO_FILES: ReadonlyArray<PullFile> = [];

/** In the size of letters: where the bar has room for how changes are drawn, and where those have their files beside them. */
const ROOMS = [36, 44] as const;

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
  const [rooms, setRooms] = useState<number>(ROOMS.length);
  const [hasLooks, isWide] = [rooms > 0, rooms > 1];
  /** Beside the changes it stays as a person left it. Over them it is only for a choice. */
  const [isTreeBeside, setIsTreeBeside] = usePreference("coding/tree-beside", Schema.Boolean, true);
  const [isTreeOver, setIsTreeOver] = useState(false);
  const [isTreeOn, setIsTreeOn] = isWide ? [isTreeBeside, setIsTreeBeside] : [isTreeOver, setIsTreeOver];
  const scroll = useRef<ArticleHandle>(null);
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
      <Article>
        <PullOverview pull={pull} editing={editing} scroll={scroll} />
        <ArticleFoot>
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
            rows={<OrderRow />}
          />
        </ArticleFoot>
        <ReviewSheet pull={pull} isOpen={isReviewOpen} onOpenChange={setIsReviewOpen} />
      </Article>
    );
  }
  return (
    <Article rooms={ROOMS} onRooms={setRooms}>
      <ItemBar
        item={pull}
        project={project}
        isFetching={isFetching}
        onRefresh={onRefresh}
        doings={doings}
        rows={!isCode ? <OrderRow /> : hasLooks ? undefined : <ChangesLookRows files={files ?? NO_FILES} />}
      >
        {isCode && (
          <Coming isInBar>
            {hasLooks && <ChangesLooks files={files ?? NO_FILES} />}
            <Look label="File tree" pressed={isTreeOn} onToggle={setIsTreeOn}>
              <FolderTreeIcon className="size-3.5" />
            </Look>
          </Coming>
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
      <Coming key={part}>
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
          <PullOverview pull={pull} editing={editing} scroll={scroll} />
        )}
      </Coming>
    </Article>
  );
}
