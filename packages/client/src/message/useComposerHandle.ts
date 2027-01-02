import { MAX_CAPTURE_TEXT, MAX_CAPTURE_TITLE } from "@loft/domain/Capture";
import { renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import type { Capture, CapturedFile } from "@loft/plugin/client/Capture";
import * as Excerpt from "@loft/utils/Excerpt";
import { useEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";

import type { PickedFile } from "#/connection/place.ts";
import { composers } from "#/message/composers.ts";
import type { ComposerHandle } from "#/message/composers.ts";
import { citationsOf } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import type { useMessageDraft } from "#/message/useMessageDraft.ts";

/** All of a text that is longer than what goes with the message. */
const wholeText = ({ title, text }: Capture): ReadonlyArray<CapturedFile> =>
  text.length > MAX_CAPTURE_TEXT
    ? [
        {
          name: `${title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60)}.txt`,
          type: "text/plain",
          bytes: new TextEncoder().encode(text),
        },
      ]
    : [];

const NO_COMMENTS: NonNullable<MessageDraft["lineComments"]> = [];

interface ComposerHandleOptions extends Pick<ReturnType<typeof useMessageDraft>, "draft" | "change" | "edit" | "add"> {
  readonly editor: RefObject<{
    readonly focusNow: () => void;
    readonly markdown: () => string;
    readonly insertQuote: (text: string) => void;
    readonly insertMentions: (mentions: ReadonlyArray<Mention>) => void;
    readonly insertAttached: (mentions: ReadonlyArray<Mention>) => void;
  } | null>;
  /** A file as the place that this runs in sends it. */
  readonly fileOf: (file: CapturedFile) => PickedFile;
  /** Whether a person sees it, and it is not behind another tab. */
  readonly isInFront: boolean;
  /** Whether it is not only kept for when somebody goes back to it. It never is without this. */
  readonly isHere?: boolean;
  /** Shows the field where something was put into it from elsewhere. */
  readonly reveal: () => void;
  /** Called with the key of the citation that has come last. */
  readonly onCited?: (key: string | undefined) => void;
}

/** Lets menus elsewhere put something into a message that is being written, and says what it says of lines. */
export function useComposerHandle({
  draft,
  change,
  edit,
  add,
  editor,
  fileOf,
  isInFront,
  isHere = true,
  reveal,
  onCited,
}: ComposerHandleOptions) {
  const lineComments = draft?.lineComments ?? NO_COMMENTS;
  const beforeCitation = useRef<string>(undefined);
  const handle = useMemo<ComposerHandle>(() => {
    const made: ComposerHandle = {
      focusForCitation: () => {
        editor.current?.focusNow();
        beforeCitation.current = editor.current?.markdown();
      },
      insertQuote: (text) => {
        reveal();
        editor.current?.insertQuote(text);
      },
      insertCitations: (mentions) => {
        reveal();
        const added = citationsOf(mentions);
        // Don't move the caret mid-sentence if the person has already started typing.
        if (beforeCitation.current === undefined || beforeCitation.current === editor.current?.markdown()) {
          onCited?.(added.at(-1)?.key);
        }
        beforeCitation.current = undefined;
        change((current) => ({ ...current, citations: [...(current.citations ?? []), ...added] }));
      },
      insertMention: (mention) => {
        reveal();
        editor.current?.insertMentions([mention]);
      },
      attach: (capture) => {
        reveal();
        const id = crypto.randomUUID();
        const { title, source, url, text, files = [] } = capture;
        const taken = {
          id,
          title: Excerpt.start(title.trim(), MAX_CAPTURE_TITLE) || "Capture",
          source: source === undefined ? null : renderMention(source),
          url: url ?? null,
          text: Excerpt.clip(text, MAX_CAPTURE_TEXT),
          files: [],
        };
        change((current) => ({ ...current, captures: [...(current.captures ?? []), taken] }));
        add([...files, ...wholeText(capture)].map(fileOf), id);
        editor.current?.insertAttached([{ kind: "capture", id, label: taken.title }]);
      },
      changeLineComments: (to) => {
        const changed = edit((current) => ({ ...current, lineComments: to(current.lineComments ?? []) }));
        // At once: a field beside the lines shows it, and would lose the caret.
        composers.noteLineComments(made, changed.lineComments);
      },
      show: reveal,
    };
    return made;
  }, [reveal, fileOf, add, change, edit, editor, onCited, beforeCitation]);
  useEffect(() => (isHere ? composers.register(handle) : undefined), [handle, isHere]);
  // What is said of lines in another tab is for the conversation that one came from.
  useEffect(() => {
    if (isInFront) {
      composers.note(handle);
    }
  }, [handle, isInFront]);
  useEffect(() => {
    if (isHere) {
      composers.noteLineComments(handle, lineComments);
    }
  }, [handle, lineComments, isHere]);
  useEffect(() => {
    if (!isHere) {
      return undefined;
    }
    return () => {
      composers.noteLineComments(handle);
    };
  }, [handle, isHere]);
  return handle;
}
