import { showHidden } from "@loft/domain/hiddenText";
import { usePreference, useViewRef } from "@loft/plugin/client/view";
import { MARKED_MILLISECONDS, useWanted } from "@loft/plugin/client/wanted";
import { useFindOnPage } from "@loft/plugin/kit/useFindOnPage";
import { Anchor } from "@loft/ui/anchor";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { Button } from "@loft/ui/button";
import { FileView } from "@loft/ui/FileView";
import { FindBar } from "@loft/ui/FindBar";
import { placeOfLine } from "@loft/ui/linePlaces";
import { CodeOutline } from "@loft/ui/Outline";
import { Tip } from "@loft/ui/Tip";
import { Toggle } from "@loft/ui/toggle";
import { onResize } from "@loft/ui/onResize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import { ExternalLinkIcon, SearchIcon, TextWrapIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { WHY_NO_TEXT, useCoding, useForgeOf, useWholeFile } from "../client/coding.ts";
import { pageOfFile } from "../client/pageOfFile.ts";
import { shortCommit } from "../contract/Forge.ts";
import type { FileRef } from "../contract/Forge.ts";
import { Unread } from "./listParts.tsx";
import { PageLink } from "./presentation.tsx";

interface HostedFileProps {
  readonly of: FileRef & { readonly wasDeleted?: boolean };
  readonly shown: boolean;
}

/** A file that is in no environment, as it is with a commit. */
export function HostedFile({ of: { wasDeleted = false, ...of }, shown }: HostedFileProps) {
  const { path, commit } = of;
  const { data: file, error } = useWholeFile(of, shown);
  const { account, forge } = useForgeOf(of);
  const [wrap, setWrap] = usePreference("file/wrap", Schema.Boolean, true);
  const kept = useViewRef("scroll", Anchor);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<AnchoredScrollHandle>(null);
  const text = file?._tag === "Text" ? file.text : undefined;
  const find = useFindOnPage({ label: "Find in the file", root, scroll, isOff: text === undefined });
  const marked = useLedTo(
    JSON.stringify({ ...of, ...(wasDeleted ? { wasDeleted } : {}) }),
    text !== undefined,
    root,
    scroll,
  );
  const name = PosixPath.name(path);
  const url = pageOfFile(of, account, forge);
  return (
    <div className="flex size-full min-w-0 flex-col bg-background text-sm">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 ps-3 pe-2 max-md:h-12 max-md:gap-0 max-md:pe-0.5 max-md:[&_button]:h-11 max-md:[&_button]:min-w-11">
        <Tip whenCut says={path}>
          <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
            <span className="text-faint-foreground">{path.slice(0, path.length - name.length)}</span>
            {name}
          </span>
        </Tip>
        <span className="shrink-0 ps-2 text-xs text-faint-foreground">
          {wasDeleted ? "before it was deleted" : `at ${shortCommit(commit)}`}
        </span>
        <span className="flex-1" />
        {text !== undefined && (
          <Toggle
            aria-label="Wrap long lines"
            title="Wrap long lines"
            variant="ghost"
            size="sm"
            pressed={wrap}
            onPressedChange={setWrap}
          >
            <TextWrapIcon className="size-3.5" />
          </Toggle>
        )}
        {find.start !== undefined && (
          <Button size="icon-xs" variant="ghost-muted" aria-label="Find" title="Find" onClick={find.start}>
            <SearchIcon />
          </Button>
        )}
        {url !== undefined && (
          <PageLink
            url={url}
            title={`Open on ${forge?.name}`}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground max-md:size-11"
          >
            <ExternalLinkIcon aria-hidden className="size-3.5" />
            <span className="sr-only">Open on {forge?.name}</span>
          </PageLink>
        )}
      </div>
      <div ref={root} data-find-marks="" className="relative flex min-h-0 flex-1 flex-col">
        {find.bar !== undefined && <FindBar {...find.bar} />}
        {file === undefined ? (
          error === null ? (
            <CodeOutline />
          ) : (
            <Unread error={error} what="This file" />
          )
        ) : (
          <FileView
            path={path}
            content={
              file._tag === "Text"
                ? { _tag: "Text", text: file.text, code: showHidden(file.text).replace(/\n$/, "") }
                : { _tag: "Said", words: WHY_NO_TEXT[file.why] }
            }
            kept={kept}
            wrap={wrap}
            marked={marked}
            handle={scroll}
          />
        )}
      </div>
    </div>
  );
}

/** Goes to the line that somebody has come from, and marks it for a moment. */
function useLedTo(
  file: string,
  isThere: boolean,
  root: { readonly current: HTMLDivElement | null },
  scroll: { readonly current: AnchoredScrollHandle | null },
): number | undefined {
  const { wantedLines } = useCoding();
  const wanted = useWanted(wantedLines, file);
  const [marked, setMarked] = useState<number>();
  const reach = useEffectEvent(() => {
    const row = wanted && root.current && placeOfLine(root.current, wanted.line)?.row;
    if (row && scroll.current?.show(row) === true) {
      setMarked(wanted.line);
      wantedLines.done(file, wanted);
    }
  });
  const isWanted = wanted !== undefined && isThere;
  useEffect(() => {
    const element = root.current;
    // A tab that comes to the front has its size only a moment later.
    return isWanted && element !== null ? onResize([element], reach) : undefined;
  }, [isWanted, root]);
  useEffect(() => {
    if (marked === undefined) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setMarked(undefined);
    }, MARKED_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [marked]);
  return marked;
}
