import { useViewSet } from "@loft/plugin/client/view";
import { ChangesOutline } from "@loft/ui/Outline";
import { Button } from "@loft/ui/button";
import { RefreshCwIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { usePreviousHead, useVersions } from "../client/versions.ts";
import type { Versions } from "../client/versions.ts";
import { useFiles, useForgeOf, useMarkSeen, usePull, useSeenFiles } from "../client/coding.ts";
import { useReviewDraft } from "../client/reviewing.ts";
import type { ItemRef, Pull } from "../contract/Forge.ts";
import { ChangedFiles } from "./ChangedFiles.tsx";
import { PendingReviewButton, ReviewSheet } from "./ReviewButton.tsx";
import { ThreadAtLine } from "./ReviewThread.tsx";
import { PendingAtLine } from "./PendingAtLine.tsx";
import { SayAtLines } from "./SayAtLines.tsx";
import { usePlaced } from "./usePlaced.ts";
import { Waiting } from "./Waiting.tsx";
import { VersionPicker } from "./VersionPicker.tsx";
import { useChangesOf, useChangesOfCommit } from "../client/changesOf.ts";

interface CodeTabProps {
  readonly versions: Versions;
  readonly pull: Pull;
  readonly shown: boolean;
  /** The tree of files, whose button is in the bar. Without it the changes have a bar of their own. */
  readonly tree?: { readonly isOn: boolean; readonly onHide: () => void };
  /** In that bar of their own. */
  readonly left?: ReactNode;
}

/**
 * What it changed as the person began to read, until they want to see what came since: nothing moves under their eyes, and
 * what they say of a line is said of that commit.
 */
function useShownChanges(latest: Pull, shown: boolean, choose: Versions["choose"]) {
  const [commit, setCommit] = useState(latest.commit);
  const kept = useFiles(latest.ref, commit, shown && commit === latest.commit);
  const isOld = commit !== latest.commit && kept.data !== undefined;
  const now = useFiles(latest.ref, latest.commit, shown);
  if (!isOld) {
    if (commit !== latest.commit) {
      setCommit(latest.commit);
    }
    return { pull: latest, data: now.data, error: now.error, news: undefined };
  }
  return {
    pull: { ...latest, commit },
    data: kept.data,
    error: null,
    news: (
      <Button
        size="xs"
        variant="ghost"
        className="text-link max-md:h-10 max-md:text-sm"
        disabled={now.error === null && now.data === undefined}
        onClick={() => {
          choose(undefined);
          setCommit(latest.commit);
        }}
      >
        <RefreshCwIcon aria-hidden className="text-current" />
        Show new commits
      </Button>
    ),
  };
}

/** What a pull request changes, with what its review says at the lines and of files. */
export function CodeTab({ pull: latest, shown, versions, ...pane }: CodeTabProps) {
  const { selected, choose, comparison } = versions;
  const current = useShownChanges(latest, shown, choose);
  const previous = usePreviousHead(current.pull, shown && current.data !== undefined && !selected && !current.news);

  return (
    <>
      <VersionPicker pull={current.pull} previous={previous} news={current.news} selected={selected} choose={choose} />
      {selected === undefined ? (
        <AllChanges {...current} shown={shown} {...pane} />
      ) : (
        <Compared
          key={`${selected.range.before} ${selected.range.after}`}
          pull={latest}
          selection={selected}
          comparison={comparison}
          {...pane}
        />
      )}
    </>
  );
}

type Pane = Pick<CodeTabProps, "left" | "tree">;

/** A comparison has different line numbers on both sides. Don't post its lines to a review of the whole pull request. */
function Compared({
  pull,
  selection,
  comparison,
  ...pane
}: Pane & {
  readonly pull: Pull;
  readonly selection: NonNullable<Versions["selected"]>;
  readonly comparison: Versions["comparison"];
}) {
  const { before, after } = selection.range;
  const at = { ...pull.ref, pull: pull.ref.number, commit: after };
  const of = useChangesOfCommit({ ref: at, id: after, title: `compared with ${before}` });

  return (
    <ChangedFiles
      read={comparison.data?.files}
      isCut={comparison.data?.isCut ?? false}
      error={comparison.error}
      of={of}
      at={at}
      {...pane}
    />
  );
}

function AllChanges({
  pull,
  data,
  error,
  news,
  shown,
  tree,
  left,
}: ReturnType<typeof useShownChanges> & Pick<CodeTabProps, "shown" | "tree" | "left">) {
  const { forge } = useForgeOf(pull.ref);
  const keepsSeen = forge?.has?.includes("seen") === true;
  const { data: seenFiles } = useSeenFiles(pull.ref, pull.commit, shown && keepsSeen && news === undefined);
  const mark = useMarkSeen(pull.ref, pull.commit);
  const seen = useMemo(() => new Map(seenFiles?.map((file) => [file.path, file.seen])), [seenFiles]);
  const { review } = useReviewDraft(pull.ref);
  const placed = usePlaced(pull, review.comments);
  const opened = useViewSet("threads/open");
  const notes = useMemo(
    () => [
      ...pull.entries.flatMap((entry) =>
        entry._tag !== "Discussion" || (entry.line === null && entry.isOnFile !== true)
          ? []
          : [
              {
                key: `thread ${entry.id}`,
                path: entry.path,
                line: entry.line === null ? undefined : { side: entry.side, number: entry.line },
                place: entry.place,
                isOutdated: entry.isOutdated,
                onOpen: () => {
                  if (entry.isResolved && !opened.has(entry.id)) {
                    opened.toggle(entry.id);
                  }
                },
                draw: () => <ThreadAtLine pull={pull} thread={entry} />,
              },
            ],
      ),
      ...(placed?.placed ?? []).map((one) => ({
        key: `pending ${one.key}`,
        path: one.path,
        line: one._tag === "Lines" ? one.last : undefined,
        place: one._tag === "Place" ? one.place : undefined,
        draw: () => <PendingAtLine of={pull.ref} one={one} />,
      })),
    ],
    [pull, placed, opened],
  );
  return (
    <ChangedFiles
      read={data}
      // Its host tells only so many; of older commits nobody knows how many there were.
      isCut={news === undefined && data !== undefined && pull.files > data.length}
      error={error}
      of={useChangesOf(pull)}
      at={{ ...pull.ref, commit: pull.commit }}
      notes={notes}
      {...(seenFiles === undefined
        ? {}
        : {
            seen: {
              of: (path) => seen.get(path),
              // Its host would mark the file as it is now, which nobody has seen here.
              ...(news === undefined
                ? {
                    onMark: (path: string, isSeen: boolean) => {
                      mark.mutate(
                        { path, isSeen },
                        { failed: isSeen ? "Couldn't mark it as seen" : "Couldn't mark it as not seen" },
                      );
                    },
                  }
                : {}),
            },
          })}
      {...(left === undefined ? {} : { left })}
      {...(tree === undefined ? {} : { tree })}
      onlyNearChanges={
        forge?.reviews?.onlyInPatches === true
          ? `${forge.name} takes comments only near changes. This one is for the agent.`
          : undefined
      }
      saying={(comment, onDone) => (
        <SayAtLines
          pull={pull}
          comment={comment}
          file={data?.find(({ path }) => path === comment.path)}
          onDone={onDone}
        />
      )}
    />
  );
}

/** The same by itself, for a phone. */
export function CodePage({ of, shown }: { readonly of: ItemRef; readonly shown: boolean }) {
  const { data: pull, error } = usePull(of, shown);
  const versions = useVersions(of, shown);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  return pull === undefined && error === null ? (
    <ChangesOutline />
  ) : pull === undefined ? (
    <Waiting error={error} what="These changes" />
  ) : (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <CodeTab
        versions={versions}
        pull={pull}
        shown={shown}
        left={
          <PendingReviewButton
            pull={pull}
            onOpen={() => {
              setIsReviewOpen(true);
            }}
          />
        }
      />
      <ReviewSheet pull={pull} isOpen={isReviewOpen} onOpenChange={setIsReviewOpen} />
    </div>
  );
}
