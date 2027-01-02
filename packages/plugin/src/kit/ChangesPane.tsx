import type { ChangedFile } from "@loft/domain/Repository";
import { ChangedList } from "@loft/ui/ChangedList";
import { ChangedTree } from "@loft/ui/ChangedTree";
import { ChangesView } from "@loft/ui/ChangesView";
import type { SeenFiles } from "@loft/ui/ChangesView";
import { FindBar } from "@loft/ui/FindBar";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import { Menu, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { ChangesOutline } from "@loft/ui/Outline";
import { Said } from "@loft/ui/parts";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import { EllipsisIcon, FolderTreeIcon, ListTreeIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { usePaneSize } from "../client/view.tsx";
import { ChangesLookRows, ChangesLooks, Look } from "./ChangesLooks.tsx";
import { ChangedPicture } from "./ChangedPicture.tsx";
import { FindRow } from "./FindRow.tsx";
import { LeftOutButton, LeftOutLine } from "./LeftOutLine.tsx";
import { CHANGES_LINE } from "./changesView.ts";
import { useChangesPane } from "./useChangesPane.ts";
import type { ChangesPaneProps } from "./useChangesPane.ts";

/** Where both have no room beside each other. */
const OVER =
  "@max-[44rem]/changes:absolute @max-[44rem]/changes:inset-0 @max-[44rem]/changes:w-full! @max-[44rem]/changes:z-20 @max-[44rem]/changes:border-0";

const NO_FILES: ReadonlyArray<ChangedFile> = [];

/** Changes of files with all that a person does with them, wherever they are from. */
export function ChangesPane(props: ChangesPaneProps) {
  const {
    problem,
    nothing,
    isCut = false,
    isReady = true,
    notes,
    tree: treeElsewhere,
    left,
    before,
    canHideSpaces = false,
    onOpen,
    pictures,
    opensDeleted = false,
    onCarry,
    seen,
  } = props;
  const shown = useChangesPane(props);
  const { all, files, leftOut, warning, hasFiles, hasBar, isTreeShown, looks, folded, scroll, treeView, viewer } =
    shown;
  const { isPhone, errors, loaded, whole, near, goTo, commenting, notice, find } = shown;
  const { split, wrap, tree } = looks;
  const treeSize = usePaneSize("changed-files");
  const row = useRef<HTMLDivElement>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  const isAnyLeftOut = leftOut.hidden !== undefined || leftOut.folded !== undefined;
  const count = files?.length ?? 0;
  const countSaid =
    leftOut.hidden === undefined ? Plural.count(count, "file") : `${count} of ${all?.length ?? 0} files`;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {hasBar && !isPhone && (hasFiles || left !== undefined) && (
        <div className="@container/diff-header flex h-10 min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2">
          <div className="@container/diff-refs flex min-w-0 flex-1 items-center gap-1">{left}</div>
          <div className="flex shrink-0 items-center gap-1">
            {before}
            {/* It makes room only for what else is in the bar. */}
            <ChangesLooks
              files={all ?? NO_FILES}
              canHideSpaces={canHideSpaces}
              {...(left === undefined ? {} : { layoutClassName: "@max-[30rem]/diff-header:hidden" })}
            />
            <Look label="File tree" pressed={tree.isOn} onToggle={tree.set}>
              <FolderTreeIcon className="size-3.5" />
            </Look>
          </div>
        </div>
      )}
      {files !== undefined && problem !== undefined && <Line isError>{problem}</Line>}
      {isCut && <Line>There are more files than are shown here.</Line>}
      {warning !== undefined && count > 0 && (
        <div className={cn(CHANGES_LINE, "flex items-center gap-1.5 bg-warning/10 py-0.5 text-xs font-medium")}>
          <span className="min-w-0 truncate">{warning}</span>
          <LeftOutButton
            onClick={() => {
              if (leftOut.hidden !== undefined) {
                leftOut.showHidden();
              }
              leftOut.unfold();
            }}
          >
            Show all
          </LeftOutButton>
        </div>
      )}
      {files === undefined && problem !== undefined ? (
        <Said error>{problem}</Said>
      ) : files?.length === 0 ? (
        <Said>{leftOut.hidden === undefined ? nothing : <LeftOutLine {...leftOut} />}</Said>
      ) : files === undefined || !isReady ? (
        <ChangesOutline hasBar={hasBar && left === undefined} />
      ) : (
        <div className="@container/changes flex min-h-0 flex-1">
          <div
            ref={row}
            className={cn(
              "relative flex min-w-0 flex-1 overflow-hidden",
              // The bar is as wide as the view then, and would lie over the name that it goes to.
              find.bar !== undefined && "@max-[44rem]/changes:pt-15",
            )}
          >
            {find.bar !== undefined && <FindBar {...find.bar} />}
            <ChangesView
              files={files}
              loaded={loaded}
              errors={errors}
              folded={folded.names}
              split={split.isOn}
              wrap={wrap.isOn}
              viewer={viewer}
              kept={scroll}
              onNear={near}
              onToggle={folded.toggle}
              whole={whole}
              opensDeleted={opensDeleted}
              {...(onOpen === undefined ? {} : { onOpen })}
              pictures={(path) => {
                const file = files.find((one) => one.path === path);
                const its = pictures?.(path);
                return file === undefined || its === undefined
                  ? undefined
                  : {
                      key: `picture ${its.before ?? ""} ${its.now ?? ""}`,
                      draw: (pinning) => (
                        <ChangedPicture
                          file={file}
                          pictures={its}
                          stored={loaded.get(path)?.stored}
                          pinning={pinning}
                        />
                      ),
                    };
              }}
              commenting={commenting}
              found={find.words}
              {...(isAnyLeftOut ? { end: <LeftOutLine {...leftOut} className="justify-center px-3 py-2" /> } : {})}
              {...(notes === undefined ? {} : { notes })}
              {...(seen === undefined ? {} : { seen: marking(seen, folded.forget) })}
            />
            {isTreeShown && (
              <ChangedTree
                size={treeSize}
                {...(treeElsewhere === undefined ? {} : { className: OVER })}
                files={files}
                total={all?.length}
                {...(isAnyLeftOut
                  ? { end: <LeftOutLine {...leftOut} className="shrink-0 border-t border-border/60 px-3 py-1" /> }
                  : {})}
                view={treeView}
                {...(onCarry === undefined ? {} : { onCarry })}
                onSelect={(path) => {
                  goTo(path);
                  const pane = row.current?.lastElementChild;
                  if (pane instanceof Element && getComputedStyle(pane).position === "absolute") {
                    treeElsewhere?.onHide();
                  }
                }}
              />
            )}
          </div>
        </div>
      )}
      {notice !== undefined && (
        <div className="relative h-0 shrink-0">
          <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center px-2">
            <div
              role="status"
              className="flex max-w-full items-center gap-1 rounded-xl border border-edge bg-popover ps-3 pe-1 py-1 text-center text-xs shadow-sm"
            >
              <span className="min-w-0 wrap-anywhere">{notice.text}</span>
              <Button
                aria-label="Dismiss notice"
                variant="ghost-muted"
                size="icon-xs"
                className="pointer-events-auto"
                onClick={notice.dismiss}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        </div>
      )}
      {hasBar && isPhone && (hasFiles || left !== undefined) && (
        <div className="@container/diff-header flex h-13 shrink-0 items-center gap-1 border-t border-border/60 px-1.5 in-data-keyboard:hidden [&_button]:h-10 [&_button]:min-w-10 [&_button]:text-sm">
          {hasFiles && (
            <Button
              variant="secondary"
              onClick={() => {
                setIsListOpen(true);
              }}
            >
              <ListTreeIcon />
              {countSaid}
            </Button>
          )}
          <div className="@container/diff-refs flex min-w-0 flex-1 items-center gap-1">{left}</div>
          {before}
          <Menu>
            <MenuTrigger render={<Button size="icon" variant="ghost" aria-label="How changes are shown" />}>
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {hasFiles && <FindRow onFind={find.start} />}
              <ChangesLookRows files={all ?? NO_FILES} canHideSpaces={canHideSpaces} />
            </MenuPopup>
          </Menu>
          <Sheet open={isListOpen} label="Changed files" onOpenChange={setIsListOpen}>
            <h2 className="px-5 pb-2 text-lg font-semibold">{countSaid}</h2>
            <ChangedList
              files={files ?? NO_FILES}
              loaded={loaded}
              onSelect={(path) => {
                setIsListOpen(false);
                goTo(path);
              }}
            />
            {isAnyLeftOut && <LeftOutLine {...leftOut} className="px-5 pt-2" />}
          </Sheet>
        </div>
      )}
    </div>
  );
}

const marking = ({ of, onMark }: SeenFiles, onMarked: (path: string) => void): SeenFiles => ({
  of,
  ...(onMark === undefined
    ? {}
    : {
        onMark: (path, isSeen) => {
          onMarked(path);
          onMark(path, isSeen);
        },
      }),
});

interface LineProps {
  readonly isError?: boolean;
  readonly children: ReactNode;
}

const Line = ({ isError = false, children }: LineProps) => (
  <div className={cn(CHANGES_LINE, "text-2xs", isError ? "text-error-foreground" : "text-muted-foreground")}>
    {children}
  </div>
);
