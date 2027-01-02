import type * as Effect from "effect/Effect";
import type { Reason } from "@loft/utils/Reason";
import { OTHER_DRAFT, OtherDraftActions } from "@loft/plugin/kit/OtherDraft";
import { useIsThere, useOtherDraft } from "@loft/plugin/client/view";
import type { Mention, Sign } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { SendMessage, ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { ArrowDownLeftIcon, BookmarkIcon, FilesIcon, PencilIcon } from "lucide-react";
import { useCallback, useContext, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, ReactNode, Ref } from "react";
import { useStore } from "zustand";

import { Banners } from "@loft/ui/Banners";
import type { Banner } from "@loft/ui/Banners";
import { Button } from "@loft/ui/button";
import { Attached, attachedLooks } from "#/components/composer/Attached.tsx";
import { AttachedLooksContext } from "@loft/ui/MentionChip";
import { OfPersonContext } from "@loft/client/thread/cited";
import { citedBlocks } from "#/components/cite/Citation.tsx";
import { CommentField } from "#/components/composer/CommentField.tsx";
import { CitationFields } from "@loft/ui/CitationFields";
import type { CitationField, CitationFieldsHandle } from "@loft/ui/CitationFields";
import { ThreadIdContext } from "@loft/client/thread/longParts";
import { ComposerStrip } from "@loft/ui/ComposerStrip";
import { Editor } from "#/components/editor/Editor.tsx";
import { AttachMenu, PastedSecret } from "#/components/composer/MessageSecrets.tsx";
import { withSecret } from "@loft/client/message/giving";
import { forgetValues } from "@loft/client/message/messageSecrets";
import { pastedSecret } from "@loft/client/message/pastedSecret";
import type { EditorHandle, EditorProps } from "#/components/editor/Editor.tsx";
import type { Mentionable } from "@loft/client/message/mentionable";
import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import type { CapturedFile } from "@loft/plugin/client/Capture";
import { carriedIn, isCarrying } from "@loft/plugin/kit/carried";
import { composers, wantedComment } from "@loft/client/message/composers";
import { TOASTS } from "#/message/telling.ts";
import type { DraftSecret, MessageDraft } from "@loft/client/message/drafts";
import { startOf } from "@loft/client/message/drafts";
import { lift, PART, TEXT } from "@loft/ui/flight";
import type { Lift } from "@loft/ui/flight";
import { easeHeight, motionOf } from "@loft/ui/foldMotion";
import { useIsHere } from "@loft/ui/here";
import { MediaGroup } from "@loft/ui/media";
import { cn } from "@loft/ui/utils";
import { PanelContext, useConversation, useFocusWhenShown, useInFront } from "#/dock/panel.ts";
import { draggedMention, TabMentionContext, TAKES_TABS } from "#/dock/tabMentions.ts";
import { SendButton } from "@loft/ui/SendButton";
import type { GoingOn } from "@loft/ui/SendButton";
import { isTypedOnScreen } from "@loft/ui/screenKeyboard";
import { bringsKeyboard, useIsPhone, useIsSideways } from "@loft/ui/useIsPhone";
import { StashButton } from "#/components/composer/StashList.tsx";
import { useTickets } from "#/components/environments/useTickets.ts";
import { useGivenFiles } from "#/components/composer/useGivenFiles.ts";
import { useDictating } from "#/components/composer/useDictating.tsx";
import type { SpeaksTo } from "#/components/composer/useDictating.tsx";
import { useSendWritten } from "@loft/client/message/useSendWritten";
import type { MessageEditing } from "@loft/client/drafts/useVersions";
import { useStash } from "@loft/client/drafts/useStash";
import type { WrittenIn } from "@loft/client/drafts/useStash";
import { MOVES, useUnfolding } from "#/components/composer/useUnfolding.ts";
import { useComposerHandle } from "@loft/client/message/useComposerHandle";
import { withoutFolder } from "@loft/client/message/messageDraft";
import { withQuoted } from "@loft/client/message/quoted";
import { useMessageDraft } from "@loft/client/message/useMessageDraft";

const NO_BANNERS: ReadonlyArray<Banner> = [];
const NO_COMMENTS: NonNullable<MessageDraft["lineComments"]> = [];
const fileOf = ({ name, type, bytes }: CapturedFile) => new File([Uint8Array.from(bytes)], name, { type });

/** Glass with an edge. That lies over what is in it, so that it is whole at the corners. */
const CARD =
  "relative z-10 w-full rounded-2xl p-px shadow-composer before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:rounded-2xl before:bg-card/(--glass-opacity) before:glass after:pointer-events-none after:absolute after:inset-0 after:z-1 after:rounded-2xl after:border after:border-edge dark:shadow-none dark:after:inset-shadow-2xs dark:after:inset-shadow-white/3";

/** On what is beside the field in a wide window, and has nothing to press but its buttons. */
const BESIDE = "data-beside-field";

/** What goes away from the field with a message. */
interface SentDraft {
  readonly draft: MessageDraft;
  /** As it was seen there; nothing if nothing is to move. */
  readonly lifted: Lift | undefined;
}

export interface ComposerProps {
  readonly ref?: Ref<Pick<EditorHandle, "element" | "focus" | "focusNow">>;
  /** What the message is kept by until it is sent. */
  readonly draft: string;
  /** What was written of it elsewhere, where `draft` is a part of something larger that is kept as one. */
  readonly other?: ReturnType<typeof useOtherDraft>;
  /** Given while a message that was sent is written anew. */
  readonly editing?: MessageEditing | undefined;
  readonly placeholder: string;
  /** What the person may want to write, shown in the place of the placeholder while the field is empty. */
  readonly hint?: string | undefined;
  readonly disabled?: boolean;
  /** Whether it is all of a page, with what is chosen for it above the keyboard. */
  readonly isPage?: boolean;
  /** The thread that it is for, if there is one yet. */
  readonly threadId?: ThreadId;
  /** Its project, if there is one yet. */
  readonly projectId?: ProjectId | undefined;
  /** That of its project, if that is in one. */
  readonly zoneId: ZoneId;
  /** What it is written in, for whoever puts it away. */
  readonly writtenIn: WrittenIn;
  /** Who writes down what is spoken into it. */
  readonly speaksTo: SpeaksTo;
  /** Under the card at the right end: the model that the message is for. */
  readonly model: ReactNode;
  /** Under the card, before it. On a phone it is in the sheet of the "+", unless the message has all of the page. */
  readonly context: ReactNode;
  /** What `@` or `/` offers. */
  readonly onSuggest: (sign: Sign, query: string) => ReadonlyArray<Mentionable>;
  /** Whether `@` would offer something that is dragged here. */
  readonly canMention: (mention: Mention) => boolean;
  /** What else is asked for as a sign is typed. */
  readonly ofServers: Required<EditorProps>["ofServers"];
  /** Beside the button to send: what is to be done first. */
  readonly before?: ReactNode;
  readonly onSend: (message: SendMessage, sent: SentDraft) => Effect.Effect<unknown, Reason>;
  /** Given while the agent works. */
  readonly onStop?: (() => void) | undefined;
  /** Given while the agent has something to go on with, though nobody writes a message. */
  readonly goOn?: GoingOn | undefined;
  /** What to know or decide before writing on, above the field. */
  readonly banners?: ReadonlyArray<Banner>;
}

/** Where a message is written. The pictures that go with it are looked at together. */
export const Composer = (props: ComposerProps) => (
  <MediaGroup>
    <Fields {...props} />
  </MediaGroup>
);

function Fields({
  ref,
  draft,
  other: otherOfAll,
  editing,
  placeholder,
  hint: hintOfAll,
  disabled = false,
  isPage = false,
  threadId,
  projectId,
  zoneId,
  writtenIn,
  speaksTo,
  model,
  context,
  onSuggest,
  canMention,
  ofServers,
  before,
  onSend,
  onStop,
  goOn,
  banners = NO_BANNERS,
}: ComposerProps) {
  const { labelOf } = useShortcuts();
  const editor = useRef<EditorHandle>(null);
  const { release } = useTickets();
  useImperativeHandle(
    ref,
    () => ({
      element: () => editor.current?.element(),
      focus: (at) => editor.current?.focus(at),
      focusNow: () => editor.current?.focusNow(),
    }),
    [],
  );
  const {
    draft: kept,
    files,
    change,
    write,
    edit,
    add,
    refuse,
    removeFile,
    removeCapture,
    forgetUploads,
    discard,
  } = useMessageDraft({ name: draft, begins: editing?.draft, editor, release });
  const { addFiles, drop } = useGivenFiles({ add, change, refuse });
  // What a new thread is to start with was chosen for its message.
  const otherHere = useOtherDraft([draft, startOf(draft)]);
  const other = otherOfAll ?? otherHere;
  const isOtherThere = useIsThere(other);
  const captures = kept?.captures ?? [];
  const citations = kept?.citations ?? [];
  const lineComments = kept?.lineComments ?? NO_COMMENTS;
  const folders = kept?.folders ?? [];
  const secrets = kept?.secrets ?? [];
  const pasted = pastedSecret(kept?.document);
  /** The citation that has come last. */
  const [fresh, setFresh] = useState<string>();
  const lastComment = useRef<string>(undefined);
  const cited = useRef<CitationFieldsHandle>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const mentionOfTab = useContext(TabMentionContext);
  const panel = useContext(PanelContext);
  const body = useRef<HTMLDivElement>(null);
  useFocusWhenShown(() => {
    // A click into a comment shows the tab too, and the person writes on there.
    const isToRead = threadId !== undefined && bringsKeyboard();
    if (!isToRead && body.current?.contains(document.activeElement) !== true) {
      const key = lastComment.current;
      if (key === undefined || !cited.current?.resume(key)) {
        editor.current?.focus();
      }
    }
  });
  const reveal = useCallback(() => {
    if (panel !== undefined && !panel.api.isVisible) {
      panel.api.setActive();
    }
  }, [panel]);
  const isInFront = useInFront();
  const wanted = useStore(wantedComment.store, (all) => citations.findLast(({ key }) => all.has(key))?.key);
  if (wanted !== undefined && isInFront && fresh !== wanted) {
    setFresh(wanted);
  }
  useLayoutEffect(() => {
    if (wanted !== undefined && isInFront) {
      lastComment.current = wanted;
      wantedComment.done(wanted);
    }
  }, [wanted, isInFront]);
  const isHere = useIsHere();
  const handle = useComposerHandle({
    draft: kept,
    change,
    edit,
    add,
    editor,
    fileOf,
    isInFront,
    isHere,
    reveal,
    onCited: setFresh,
  });
  const field = useRef<HTMLDivElement>(null);
  const { isCurrent } = useConversation();
  useCommands(
    {
      "composer.focus": () => {
        reveal();
        editor.current?.focus();
      },
    },
    // Where one is there already, the key is the field's own again.
    { when: () => isCurrent() && field.current?.contains(document.activeElement) !== true },
  );

  const isUploading = files.some(({ state }) => state._tag === "Uploading");
  const stash = useStash({
    at: writtenIn,
    // A message that was sent already is not to be sent elsewhere, and a file that is on its way would come too late.
    message: editing === undefined && !isUploading ? kept : undefined,
    change: (to) => {
      change(to);
      forgetUploads();
    },
    tell: TOASTS,
    onTaken: () => {
      window.requestAnimationFrame(() => editor.current?.focus("end"));
    },
  });
  useCommands(
    {
      "message.stash":
        editing === undefined
          ? () => {
              // It would take one back, as if nothing was written.
              if (!isUploading) {
                stash.toggle();
              }
            }
          : undefined,
    },
    { when: () => field.current?.contains(document.activeElement) === true },
  );

  const card = useRef<HTMLDivElement>(null);
  const { something, slash, take, ...written } = useSendWritten({
    draft: kept,
    files,
    change,
    forgetUploads,
    threadId,
    projectId,
    isDisabled: disabled,
    isEditing: editing !== undefined,
    tell: TOASTS,
    textNow: () => editor.current?.markdown() ?? "",
    leave: (empty) => {
      const lifted = lift(body.current);
      const height = body.current?.offsetHeight ?? 0;
      // The comment goes with the message. The next key may come before the next frame.
      if (!isTypedOnScreen() && cited.current?.focusedKey() !== undefined) {
        editor.current?.focusNow();
      }
      empty();
      window.requestAnimationFrame(() => {
        if (body.current !== null && body.current.offsetHeight !== height) {
          easeHeight(body.current, height);
        }
        if (lifted !== undefined && body.current !== null) {
          // It would be read through the words that are leaving.
          const { duration, easing } = motionOf(body.current);
          body.current
            .querySelector(".is-editor-empty")
            ?.animate(
              { opacity: [0, 1] },
              { pseudoElement: "::before", duration, delay: duration / 2, easing, fill: "backwards" },
            );
        }
      });
      return lifted;
    },
    onSend,
    isThere: () => body.current !== null,
  });
  const {
    bar: dictation,
    button: dictate,
    isHeld: isSpeechHeld,
    banners: recordings,
  } = useDictating({
    ...speaksTo,
    draft,
    isDisabled: disabled,
    take,
    // What was sent already is written anew.
    canSend: editing === undefined && written.isReadyWithSaid,
    editor,
    around: card,
  });
  const isDictating = dictation !== undefined;
  // What is being said belongs to the message too.
  const isReady = written.isReady && !isDictating;
  const send = () => {
    if (!isDictating) {
      written.send();
    }
  };
  /** On a phone it lies over the conversation, and is one line until somebody writes. */
  const isFloating = useIsPhone() && !isPage;
  const [isWithin, setIsWithin] = useState(false);
  const quoted: ReadonlyArray<CitationField> = citedBlocks(citations, lineComments, zoneId).map(
    ({ of, label, comment, draw }) => ({
      key: of.key,
      label,
      comment,
      draw: (said) => <OfPersonContext value>{draw(said)}</OfPersonContext>,
    }),
  );
  const changeQuoted = (key: string, to: { readonly comment: string } | undefined) => {
    edit((current) => withQuoted(current, key, to));
  };
  const giveSecret = (secret: DraftSecret, found?: string) => {
    change((current) => withSecret(current, secret, found));
  };
  const looks = attachedLooks(files, captures);
  const hasMore =
    quoted.length > 0 || captures.length > 0 || files.length > 0 || folders.length > 0 || secrets.length > 0;
  const hint = something ? undefined : hintOfAll;
  const isSideways = useIsSideways();
  /** All in one line: until somebody writes, or also then where a keyboard leaves no room for more. */
  const isLine =
    isFloating && editing === undefined && !hasMore && !isDictating && (isSideways || (!isWithin && !something));
  const rememberLook = useUnfolding(card, isLine);
  /** Whether somebody means the field, whose box looks as large as all of it: they press what is only around it. */
  const isAtField = ({ target }: { readonly target: EventTarget }): boolean =>
    target instanceof HTMLElement &&
    (target.contains(field.current) || target.hasAttribute(BESIDE)) &&
    // What is selected stays so.
    document.getSelection()?.isCollapsed !== false;
  const isWide = !isFloating && !isPage;
  /**
   * Before the text hears of it. In most browsers their own drags say what they have only as they are let go of: the text
   * has them by then, and hears of the end too.
   */
  const turnAway = (event: DragEvent) => {
    if (!carriedIn(event.dataTransfer).every(canMention)) {
      event.stopPropagation();
      if (event.type === "dragover") {
        // Or Firefox would write the name there.
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }
    }
  };
  return (
    <div
      className={cn(
        "@container/composer relative isolate mx-auto w-full max-w-(--chat-content-max-width) has-data-suggestions:z-40",
        isPage && "flex min-h-0 flex-1 flex-col",
      )}
      onFocus={({ target }) => {
        if (target.isContentEditable) {
          lastComment.current = cited.current?.focusedKey();
        }
        composers.note(handle);
        rememberLook();
        setIsWithin(true);
      }}
      // Also of what opens from it, such as the models: that is in it as far as this goes.
      onBlur={({ currentTarget, relatedTarget }) => {
        if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
          rememberLook();
          setIsWithin(false);
        }
      }}
      {...{ [TAKES_TABS]: "" }}
      onDragOverCapture={turnAway}
      onDropCapture={dragging ? undefined : turnAway}
      onDragOver={(event) => {
        if (
          event.dataTransfer.types.includes("Files") ||
          isCarrying(event.dataTransfer) ||
          draggedMention(mentionOfTab) !== undefined
        ) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        const tab = draggedMention(mentionOfTab);
        const mentions = tab === undefined ? carriedIn(event.dataTransfer) : [tab];
        if (mentions.length > 0) {
          event.preventDefault();
          if (mentions.every(canMention)) {
            editor.current?.insertMentions(mentions, { left: event.clientX, top: event.clientY });
          }
        } else if (event.dataTransfer.files.length > 0) {
          event.preventDefault();
          editor.current?.insertAttached(drop(event.dataTransfer), { left: event.clientX, top: event.clientY });
        }
        setDragging(false);
      }}
    >
      <Banners
        banners={[
          ...banners,
          ...recordings,
          ...(isOtherThere
            ? [
                {
                  id: "otherDraft",
                  tone: "plain" as const,
                  icon: <FilesIcon />,
                  title: OTHER_DRAFT,
                  role: "status" as const,
                  actions: <OtherDraftActions {...other} />,
                },
              ]
            : []),
          ...(stash.stayed === undefined
            ? []
            : [
                {
                  id: "stayed",
                  tone: "plain" as const,
                  icon: <BookmarkIcon />,
                  title: `Kept in the stash: ${stash.stayed}`,
                  detail: "Not available in this thread's zone",
                  role: "status" as const,
                  dismiss: { label: "Dismiss", run: stash.forgetStayed },
                },
              ]),
          ...(editing === undefined
            ? []
            : [
                {
                  id: "editing",
                  tone: "plain" as const,
                  icon: <PencilIcon />,
                  title: "Editing a message",
                  detail: editing.note,
                  role: "status" as const,
                  dismiss: {
                    label: "Cancel editing",
                    run: () => {
                      discard();
                      editing.cancel();
                    },
                  },
                },
              ]),
        ]}
      />
      <div
        ref={card}
        role="presentation"
        onMouseDown={(event) => {
          // Or the field would lose the focus first, and the keyboard go and come again.
          if (bringsKeyboard() && isAtField(event)) {
            event.preventDefault();
          }
        }}
        onClick={(event) => {
          if (isAtField(event)) {
            editor.current?.focus("end");
          }
        }}
        data-planned={isPage ? undefined : "frame"}
        className={cn(
          isPage ? "flex min-h-0 flex-1 flex-col" : CARD,
          dragging && "ring-2 ring-ring",
          // What is in it keeps to its lower end while its height changes.
          isLine
            ? "grid grid-cols-[auto_minmax(0,1fr)_auto_auto] content-end items-center ps-1.5 pe-1"
            : isFloating && "flex flex-col justify-end *:shrink-0",
        )}
        data-at-rest={isLine ? "" : undefined}
      >
        <div
          ref={body}
          className={cn(
            isLine
              ? "order-1 min-w-0 py-2 ps-1 [&_.message-editor]:min-h-0 cramped:[&_.message-editor]:max-h-24"
              : isPage
                ? "min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-5 pt-1 pb-3 text-lg [&_.message-editor]:max-h-none"
                : isFloating
                  ? "px-3.5 pt-3 pb-1 [&_.message-editor]:min-h-7"
                  : "px-4 pt-4 pb-2",
          )}
        >
          <Attached
            captures={captures}
            secrets={secrets}
            uploads={files}
            folders={folders}
            onRemoveCapture={(id) => {
              removeCapture(id);
            }}
            onRemoveSecret={(secret) => {
              change((current) => ({
                ...current,
                secrets: (current.secrets ?? []).filter(({ key }) => key !== secret.key),
              }));
              forgetValues([secret]);
            }}
            onRemoveUpload={removeFile}
            onRemoveFolder={(folder) => {
              change((current) => withoutFolder(current, folder));
            }}
          />
          <AttachedLooksContext value={looks}>
            <div
              {...{ [PART]: TEXT, [MOVES]: "" }}
              // Room for a text belongs under it only while nothing else is there.
              className={cn(hasMore && "[&_.message-editor]:min-h-0")}
            >
              <div
                ref={field}
                data-keys={something ? undefined : "message"}
                // Without a text the citations are at the top. The arrow up from the first one leads to where a text goes.
                className={cn(
                  isFloating && hint !== undefined && "relative pe-9",
                  quoted.length > 0 &&
                    (kept?.document ?? null) === null &&
                    "not-focus-within:-mb-2 not-focus-within:h-0 not-focus-within:overflow-hidden",
                )}
              >
                <Editor
                  zoneId={zoneId}
                  projectId={projectId}
                  threadId={threadId}
                  ref={editor}
                  placeholder={hasMore ? "" : placeholder}
                  hint={hint}
                  initial={kept?.document ?? undefined}
                  onChange={(document) => {
                    write(document ?? null);
                  }}
                  onSend={() => send()}
                  onBelow={() => cited.current?.enter() === true}
                  onFiles={addFiles}
                  onSuggest={onSuggest}
                  ofServers={ofServers}
                  commands={slash}
                />
                {isFloating && hint !== undefined && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute end-0 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label="Use the suggestion"
                    // With the focus the line would unfold, and the button be elsewhere before it is let go.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => editor.current?.takeHint()}
                  >
                    <ArrowDownLeftIcon />
                  </Button>
                )}
              </div>
              <ThreadIdContext value={threadId}>
                <CitationFields
                  ref={cited}
                  citations={quoted}
                  fresh={fresh}
                  onComment={(key, comment) => {
                    changeQuoted(key, { comment });
                  }}
                  onRemove={(key) => {
                    changeQuoted(key, undefined);
                  }}
                  onLeave={() => editor.current?.focus("end")}
                >
                  {(place) => (
                    <div className="mt-1">
                      <CommentField
                        {...place}
                        over={() => card.current}
                        zoneId={zoneId}
                        projectId={projectId}
                        threadId={threadId}
                        onSend={() => send()}
                        onFiles={addFiles}
                        onSuggest={onSuggest}
                        ofServers={ofServers}
                      />
                    </div>
                  )}
                </CitationFields>
              </ThreadIdContext>
              {pasted !== undefined && (
                <PastedSecret
                  {...pasted}
                  zoneId={zoneId}
                  projectId={projectId}
                  secrets={secrets}
                  onGive={(secret) => {
                    giveSecret(secret, pasted.value);
                  }}
                />
              )}
            </div>
          </AttachedLooksContext>
        </div>
        {isPage && (
          <div className="shrink-0 px-3 pb-2 [&_button]:h-9 [&_button]:bg-secondary [&_button]:px-3 [&_button]:text-sm">
            <ComposerStrip isWithin model={null}>
              {context}
            </ComposerStrip>
          </div>
        )}
        <div
          {...(isWide ? { [BESIDE]: "" } : {})}
          className={
            isLine
              ? "contents"
              : cn(
                  "flex min-w-0 items-center gap-1",
                  isPage ? "shrink-0 border-t border-edge p-1.5" : isFloating ? "p-1" : "px-2 pb-2",
                  isSpeechHeld && "[&>:not([data-held])]:hidden",
                )
          }
        >
          {dictation}
          {(!isDictating || isSpeechHeld) && (
            <>
              <AttachMenu
                around={card}
                zoneId={zoneId}
                projectId={projectId}
                secrets={secrets}
                stash={editing === undefined ? stash : undefined}
                controls={isFloating ? context : undefined}
                onFiles={() => picker.current?.click()}
                onGive={giveSecret}
              />
              {editing === undefined && <StashButton stash={stash} />}
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  editor.current?.insertAttached(addFiles([...(event.currentTarget.files ?? [])]));
                  // On a phone the keyboard would come over what was just added.
                  if (!bringsKeyboard()) {
                    editor.current?.focus();
                  }
                  // So the same file can be chosen again.
                  event.currentTarget.value = "";
                }}
              />
              {isFloating ? (
                <div className={cn("min-w-0", isLine ? "order-2" : "flex flex-1 justify-end")}>{model}</div>
              ) : (
                <div {...(isWide ? { [BESIDE]: "" } : {})} className="flex min-w-0 flex-1 justify-end">
                  {isPage && model}
                </div>
              )}
              <div
                {...{ [MOVES]: "" }}
                data-held=""
                className={cn(
                  isFloating ? "flex items-center gap-1" : "contents",
                  isSpeechHeld && "[&>:has(~[data-held])]:hidden [&>[data-held]~*]:invisible",
                  // The model beside it needs the room once it has its name.
                  isLine ? "order-3 ps-1" : isFloating && "[&_[data-yields]]:hidden",
                )}
              >
                {before}
                {dictate}
                <SendButton
                  isEmpty={!something}
                  isReady={isReady}
                  onSend={() => send()}
                  onStop={onStop}
                  stopSays={withKeys("Stop", labelOf("agent.stop"))}
                  goOn={goOn}
                  onLeave={() => editor.current?.focus()}
                />
              </div>
            </>
          )}
        </div>
      </div>
      {isWide && <ComposerStrip model={model}>{context}</ComposerStrip>}
    </div>
  );
}
