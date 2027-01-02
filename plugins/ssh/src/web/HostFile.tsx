import { EditedText, markOfText } from "@loft/domain/FilePlace";
import { showHidden } from "@loft/domain/hiddenText";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useDraft, usePreference, useViewRef } from "@loft/plugin/client/view";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { CodeEditor } from "@loft/ui/CodeEditor";
import { download } from "@loft/ui/download";
import { canWrap, whyOnlyShown } from "@loft/domain/editable";
import { FileView } from "@loft/ui/FileView";
import { CopyImageButton } from "@loft/ui/parts";
import { CodeOutline } from "@loft/ui/Outline";
import { Tip } from "@loft/ui/Tip";
import { Toggle } from "@loft/ui/toggle";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import { DownloadIcon, TextWrapIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";

import type { HostId } from "../Host.ts";
import type { HostFile as There } from "../HostFile.ts";
import { fileUrl, isMovedOn, useHostFile, useSaveText } from "../client/files.ts";
import { isFileThere, pictureOf, wordsOf } from "../client/fileThere.ts";
import { useHost } from "../client/hosts.ts";
import { NotThere } from "./Instead.tsx";

/** What is typed is kept once somebody pauses for so long, in milliseconds. */
const KEPT_AFTER = 300;

const draftName = (hostId: HostId, path: string): string => `host ${hostId}${path}`;

/** What a person makes of the text, until it is saved. It is a draft, so it outlives the tab and a reload. */
function useEditing(hostId: HostId, path: string, there: There | undefined, readAgain: () => void) {
  const [draft, keep] = useDraft(draftName(hostId, path), EditedText);
  const [typed, setTyped] = useState<EditedText>();
  const saving = useSaveText(hostId, path);
  const now = there?._tag === "Text" ? there.text : undefined;
  const mark = now === undefined ? null : markOfText(now);
  const mine = typed ?? draft;
  const flush = useEffectEvent(() => {
    if (typed !== undefined) {
      keep(markOfText(typed.text) === typed.before ? undefined : typed);
      setTyped(undefined);
    }
  });
  useEffect(() => {
    if (typed === undefined) {
      return undefined;
    }
    const timer = window.setTimeout(flush, KEPT_AFTER);
    return () => {
      window.clearTimeout(timer);
    };
  }, [typed]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const isRefused = isMovedOn(saving.error);
  const readNews = useEffectEvent(readAgain);
  useEffect(() => {
    // What it is by now is what the person decides about.
    if (isRefused) {
      readNews();
    }
  }, [isRefused]);
  const discard = () => {
    setTyped(undefined);
    keep(undefined);
    saving.reset();
  };
  const write = (edited: EditedText) => {
    saving.mutate(edited, {
      failed: SHOWN_HERE,
      onSuccess: () => {
        // One may have typed on meanwhile.
        setTyped((latest) =>
          latest === undefined || latest.text === edited.text
            ? undefined
            : { ...latest, before: markOfText(edited.text) },
        );
        keep(undefined);
      },
    });
  };
  const isChanged = mine !== undefined && mine.text !== now;
  return {
    text: mine?.text ?? now,
    isChanged,
    /** Whether the file is another one by now than the person began with. */
    isBehind: isChanged && !saving.isPending && there !== undefined && mine.before !== mark,
    isSaving: saving.isPending,
    error: isRefused ? null : saving.error,
    change: (text: string) => {
      setTyped({ before: mine === undefined ? mark : mine.before, text });
    },
    save: () => {
      if (mine !== undefined) {
        write(mine);
      }
    },
    saveOver: () => {
      if (mine !== undefined) {
        write({ before: mark, text: mine.text });
      }
    },
    discard,
  };
}

interface HostFileProps {
  readonly hostId: HostId;
  readonly path: string;
  readonly shown: boolean;
}

/** A file on a host, to read and to change. */
export function HostFile({ hostId, path, shown }: HostFileProps) {
  const host = useHost(hostId);
  const { data: there, error, isFetching, refetch } = useHostFile(hostId, path, shown);
  const editing = useEditing(hostId, path, there, () => void refetch());
  const { text, isChanged, isBehind } = editing;
  const [wrap, setWrap] = usePreference("file/wrap", Schema.Boolean, true);
  const keptLine = useViewRef("scroll/source", Schema.Finite);
  const kept = useViewRef("scroll", Anchor);
  const name = PosixPath.name(path);
  const url = fileUrl(hostId, path);
  const picture = there === undefined ? undefined : pictureOf(name, there, url);
  const whyNot = text === undefined || isChanged ? undefined : whyOnlyShown(text);
  const isWrappable = text === undefined || canWrap(text);
  const isGone = there?._tag === "Gone";
  return (
    <div className="flex size-full min-w-0 flex-col bg-background text-sm">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 ps-3 pe-2 max-md:h-12 max-md:gap-0 max-md:pe-0.5 max-md:[&_button]:h-11 max-md:[&_button]:min-w-11">
        <Tip whenCut says={path}>
          <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
            <span className="text-faint-foreground">
              {host?.name}:{path.slice(0, path.length - name.length)}
            </span>
            {name}
          </span>
        </Tip>
        {isFileThere(there) && (
          <span className="shrink-0 ps-2 text-xs text-faint-foreground tabular-nums max-md:hidden">
            {FileSize.say(there.size)}
          </span>
        )}
        <span className="flex-1" />
        {isChanged && (
          <Button size="xs" isBusy={editing.isSaving} disabled={isBehind} onClick={editing.save}>
            Save
          </Button>
        )}
        {text !== undefined && (
          <Toggle
            aria-label="Wrap long lines"
            title="Wrap long lines"
            variant="ghost"
            size="sm"
            disabled={!isWrappable}
            pressed={wrap && isWrappable}
            onPressedChange={setWrap}
          >
            <TextWrapIcon className="size-3.5" />
          </Toggle>
        )}
        {picture !== undefined && <CopyImageButton url={url} />}
        {isFileThere(there) && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Download"
            title="Download"
            onClick={() => {
              download(url, name);
            }}
          >
            <DownloadIcon />
          </Button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {text !== undefined && whyNot === undefined ? (
          <CodeEditor path={path} text={text} wrap={wrap && isWrappable} kept={keptLine} onChange={editing.change} />
        ) : text !== undefined ? (
          <FileView
            path={path}
            content={{ _tag: "Text", text, code: showHidden(text).replace(/\n$/, "") }}
            kept={kept}
            wrap={wrap && isWrappable}
          />
        ) : there === undefined ? (
          error === null ? (
            <CodeOutline />
          ) : (
            <NotThere hostId={hostId} error={error} isBusy={isFetching} onAgain={() => void refetch()} />
          )
        ) : picture !== undefined ? (
          <FileView path={path} content={{ _tag: "Picture", url: picture }} kept={kept} />
        ) : (
          <p className="m-auto p-6 text-xs text-muted-foreground">{wordsOf(there)}</p>
        )}
      </div>
      <OtherDraft names={[draftName(hostId, path)]} />
      {isBehind && (
        <Line>
          <span className="min-w-0 flex-1">
            {isGone ? "This file no longer exists on the host." : "This file was changed on the host."}
          </span>
          <Button size="xs" variant="outline" onClick={editing.discard}>
            Discard my version
          </Button>
          <Button size="xs" variant="outline" isBusy={editing.isSaving} onClick={editing.saveOver}>
            Save my version
          </Button>
        </Line>
      )}
      {editing.error !== null && <Line>{editing.error.message}</Line>}
      {whyNot !== undefined && <Line>{whyNot}</Line>}
    </div>
  );
}

const Line = ({ children }: { readonly children: ReactNode }) => (
  <div
    role="status"
    className="flex shrink-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 text-xs wrap-anywhere text-muted-foreground"
  >
    {children}
  </div>
);
