import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { isAttached, mentionsIn, renderMention, replaceMentions, SIGNS } from "@loft/domain/Mention";
import type { Mention, Sign } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { Editor as TiptapEditor, Extension, Node } from "@tiptap/core";
import type { EditorEvents, JSONContent } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection } from "@tiptap/pm/state";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Suggestion } from "@tiptap/suggestion";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ReactNode, Ref } from "react";
import { createPortal } from "react-dom";

import { isCarrying } from "@loft/plugin/kit/carried";
import { besideWord, makeDropLine } from "@loft/ui/dropLine";
import { linesOf } from "@loft/domain/documentOf";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { canComeAlong, sentNameOf } from "@loft/client/message/comingAlong";
import { isCalledSo } from "@loft/client/message/mentionable";
import type { Mentionable } from "@loft/client/message/mentionable";
import { knownNow } from "@loft/client/queries/together";
import { commandLook } from "#/components/editor/commandLook.ts";
import { linkedMention } from "#/components/editor/linkedMention.ts";
import { OlderThreads } from "#/components/editor/OlderThreads.tsx";
import { OverOthers } from "#/components/editor/OverOthers.tsx";
import { PreviewPicture } from "#/components/editor/PreviewPicture.tsx";
import { findNumberSign } from "#/components/editor/numberSign.ts";
import { PluginSuggestions } from "#/components/editor/PluginSuggestions.tsx";
import type { OfferedGroup } from "#/components/editor/PluginSuggestions.tsx";
import { shiftEnter } from "#/components/editor/shiftEnter.ts";
import { SuggestionList } from "#/components/editor/SuggestionList.tsx";
import type { SuggestionKeys } from "#/components/editor/SuggestionList.tsx";
import type { OlderOffered, Suggesting } from "@loft/client/message/suggestions";
import type { SlashCommands } from "@loft/client/message/useSlashCommands";
import { mayCall } from "@loft/client/message/skillSearch";
import type { CallableOfServers } from "@loft/client/message/useServerSkills";
import { OfPersonContext } from "@loft/client/thread/cited";
import { Citation, citationLook } from "#/components/cite/Citation.tsx";
import { attachedInWords, copiedMentions } from "@loft/ui/copiedMentions";
import { labelIn, MENTION, mentionContent, mentionIn } from "@loft/domain/writtenNode";
import { AttachedLooksContext, COPIED, mentionChip, MentionLabel } from "@loft/ui/MentionChip";
import { isDraggingTab } from "#/dock/tabMentions.ts";
import { keptHere } from "@loft/ui/kept";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import { isTypedOnScreen } from "@loft/ui/screenKeyboard";
import { cn } from "@loft/ui/utils";

// Only this folder and `pastedSecret.ts` know Tiptap: Markdown goes out, and documents come back only to be shown again.

export type Document = JSONContent;

export interface EditorHandle {
  /** Where the caret was, or behind all that is written. */
  readonly focus: (at?: "start" | "end") => void;
  readonly focusNow: () => void;
  /** What one writes in, for who leads the focus there. */
  readonly element: () => HTMLElement | undefined;
  readonly markdown: () => string;
  readonly show: (document: Document | undefined) => void;
  readonly insertQuote: (text: string) => void;
  /** Where the caret is, with a space to the words beside it. It takes no focus. */
  readonly insertText: (text: string) => void;
  /** All that is written before the caret. */
  readonly before: () => string;
  /** Where the caret is, or at a point of the screen if there is text: beside a word, and not within it. */
  readonly insertMentions: (
    mentions: ReadonlyArray<Mention>,
    at?: { readonly left: number; readonly top: number },
  ) => void;
  /** Speaks of files or captures where the caret is, behind what is selected, or at a point. Only a drop takes focus. */
  readonly insertAttached: (
    mentions: ReadonlyArray<Mention>,
    at?: { readonly left: number; readonly top: number },
  ) => void;
  /** Takes the mentions of files or captures out of the text. */
  readonly leaveOut: (names: ReadonlyArray<string>) => void;
  /** Writes the hint into the empty field, to be changed or sent. */
  readonly takeHint: () => void;
}

function MentionView({ editor, node, selected }: NodeViewProps) {
  const looks = useContext(AttachedLooksContext);
  const mention = mentionIn(node.attrs);
  if (mention === undefined) {
    return <NodeViewWrapper as="span">{labelIn(node.attrs)}</NodeViewWrapper>;
  }
  if (mention.plugin === undefined && mention.kind === "message") {
    return (
      <NodeViewWrapper as="span" className={citationLook(cn("cursor-default", selected && "ring-2 ring-ring"))}>
        <OfPersonContext value>
          <Citation mention={mention} />
        </OfPersonContext>
      </NodeViewWrapper>
    );
  }
  const look = isAttached(mention) ? looks?.get(mention.id) : undefined;
  const ring = selected && "ring-2 ring-ring";
  if (look?.preview !== undefined && look.problem === undefined && !look.isComing) {
    return (
      <NodeViewWrapper as="span" data-drag-handle="">
        <PreviewPicture
          name={look.name}
          url={look.preview}
          onPreview={() => {
            // Make the field, not the chip, the place the dialog returns focus to.
            if (!bringsKeyboard()) {
              editor.view.focus();
            }
          }}
          className={mentionChip(cn("hover:bg-foreground/[0.14]", ring))}
        >
          <MentionLabel mention={mention} />
        </PreviewPicture>
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper
      as="span"
      // Without it, the library lets nobody drag one.
      data-drag-handle={isAttached(mention) ? "" : undefined}
      className={mentionChip(cn("cursor-default", ring))}
    >
      <MentionLabel mention={mention} />
    </NodeViewWrapper>
  );
}

const DropLine = makeDropLine((transfer) => isCarrying(transfer) || isDraggingTab());

/**
 * One without a value is one of nothing: without a default, the whole draft would not open. None is read from or written
 * to an attribute of the element, where a page could say something else than the link does.
 */
const ATTRIBUTE = { default: null, rendered: false, parseHTML: () => null };

const MentionNode = Node.create({
  name: MENTION,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ plugin: ATTRIBUTE, kind: ATTRIBUTE, id: ATTRIBUTE, label: ATTRIBUTE }),
  parseHTML: () => [
    {
      tag: `[${COPIED}]`,
      getAttrs: (element) => {
        const [mention] = mentionsIn(element.getAttribute(COPIED) ?? "");
        return mention === undefined ? false : (mentionContent(mention).attrs ?? false);
      },
    },
  ],
  renderHTML: ({ node: { attrs } }) => {
    const mention = mentionIn(attrs);
    return ["span", mention === undefined ? {} : { [COPIED]: renderMention(mention) }, labelIn(attrs)];
  },
  addNodeView: () => ReactNodeViewRenderer(MentionView),
});

/** Pasted pages keep their structure. Code from an editor is a pile of colored lines, better taken as text. */
const isStructured = (html: string) =>
  /<(?:span|button)[^>]* data-loft-mention=|<(?:ul|ol|li|strong|b|em|i|a|h[1-6]|pre|blockquote)[\s>]/i.test(html);

/** Whether a mention from elsewhere is one: its name says what it is. */
const isKnownSo = (mention: Mention) => isCalledSo(knownNow(), mention);

const SPACE = { type: "text", text: " " };
/** Mentions with spaces around them, for between two places of a text. */
function spaced(doc: ProseNode, from: number, to: number, mentions: ReadonlyArray<Mention>): Array<JSONContent> {
  const [before, after] = [doc.resolve(from).nodeBefore, doc.resolve(to).nodeAfter];
  const isBehindWord = before !== null && !/\s$/.test(before.text ?? "");
  return [
    ...(isBehindWord ? [SPACE] : []),
    ...mentions.flatMap((mention, index) => [
      mentionContent(mention),
      ...(index === mentions.length - 1 && /^\s/.test(after?.text ?? "") ? [] : [SPACE]),
    ]),
  ];
}

/** What is undone by itself, and not with what was written a moment before. */
const apart = (field: TiptapEditor) =>
  field.chain().command(({ tr }) => {
    closeHistory(tr);
    return true;
  });

/** What stands beside a place in its line, with a sign for each mention. */
const besideIn = (line: ProseNode, from: number, to: number): string =>
  line.textBetween(from, to, "", ({ type }) => (type.name === MENTION ? "@" : " "));

/** Speaks of files and captures between two places. Code has no mentions, so those are behind it. */
function speakOf(field: TiptapEditor, mentions: ReadonlyArray<Mention>, from: number, to: number): void {
  const { doc } = field.state;
  const $to = doc.resolve(to);
  if (mentions.length === 0) {
    return;
  }
  const put = apart(field);
  if ($to.parent.type.spec.code === true) {
    put
      .insertContentAt($to.after(), {
        type: "paragraph",
        content: mentions.flatMap((mention) => [mentionContent(mention), SPACE]),
      })
      .run();
  } else {
    put.insertContentAt({ from, to }, spaced(doc, from, to, mentions)).run();
  }
}

/** Whether there is no line below the caret, also none that the browser has broken. */
function isOnLastLine({ state, view }: TiptapEditor): boolean {
  const { empty, $head } = state.selection;
  const isLast = $head.depth > 0 && Selection.findFrom(state.doc.resolve($head.after()), 1, true) === null;
  return empty && isLast && view.endOfTextblock("down");
}

/** The same of lines above it. */
function isOnFirstLine({ state, view }: TiptapEditor): boolean {
  const { empty, $head } = state.selection;
  const isFirst = $head.depth > 0 && Selection.findFrom(state.doc.resolve($head.before()), -1, true) === null;
  return empty && isFirst && view.endOfTextblock("up");
}

/** Goes on in another line, or in another item of a list. */
const newLine = (field: TiptapEditor): boolean =>
  field.isActive("listItem")
    ? field.commands.splitListItem("listItem") || field.commands.liftListItem("listItem")
    : !field.isActive("codeBlock") && (field.commands.liftEmptyBlock() || field.commands.splitBlock());

/** Three ticks and a language open a code block, as a line of their own does in Markdown. */
function openedCode(editor: TiptapEditor): boolean {
  const { $from } = editor.state.selection;
  const { parent } = $from;
  const fence = /^```(?<language>[\w+-]*)$/.exec(parent.textContent)?.groups;
  return (
    fence !== undefined &&
    parent.type.name === "paragraph" &&
    editor.schema.nodes["codeBlock"] !== undefined &&
    editor
      .chain()
      .deleteRange({ from: $from.start(), to: $from.end() })
      .setCodeBlock({ language: fence["language"] ?? "" })
      .run()
  );
}

/** Tiptap hands the editor over as `this`, and the React Compiler passes over a component that has that in it. */
const withEditor = <Made,>(make: (editor: TiptapEditor) => Made) =>
  function made(this: { readonly editor: TiptapEditor }): Made {
    return make(this.editor);
  };

/** Whether the person is in it. The same comment may be in two fields, and what they write in one comes into the other. */
const isThere = (field: TiptapEditor): boolean => field.view.hasFocus();

/** Keeps the list away where `$` or `#` is likely none of ours: in code, and in what was pasted, until somebody types on. */
function onlyWhereCalled(): Pick<SuggestionOptions, "allow" | "shouldShow"> {
  // What is there at first was typed another time.
  let isTyped = false;
  return {
    allow: ({ editor, state, range }) => {
      const at = state.doc.resolve(range.to);
      return (
        isThere(editor) && at.parent.type.spec.code !== true && !at.marks().some(({ type }) => type.name === "code")
      );
    },
    shouldShow: ({ transaction }) => {
      if (transaction.docChanged) {
        // Nor was what comes back as it could not be sent, which `show` puts there.
        isTyped = transaction.getMeta("uiEvent") !== "paste" && transaction.getMeta("preventUpdate") !== true;
      }
      return isTyped;
    },
  };
}

/**
 * A link of Loft becomes a mention of what it leads to. The link itself is written at once: the person goes on meanwhile,
 * somewhere else in the text or in what they select.
 */
const insertLinked = Effect.fnUntraced(function* (
  editor: TiptapEditor,
  linked: Effect.Effect<Mention | undefined>,
  link: string,
) {
  const { schema, tr: pasting } = editor.state;
  editor.view.dispatch(pasting.replaceSelection(new Slice(Fragment.from(schema.text(link)), 0, 0)).scrollIntoView());
  let { to } = editor.state.selection;
  let from = to - link.length;
  const follow = ({ transaction: { mapping } }: EditorEvents["transaction"]) => {
    from = mapping.map(from, 1);
    to = mapping.map(to, -1);
  };
  editor.on("transaction", follow);
  const mention = yield* linked;
  editor.off("transaction", follow);
  // It may be sent, taken away or changed by now.
  if (mention === undefined || editor.isDestroyed || editor.state.doc.textBetween(from, to) !== link) {
    return;
  }
  const { doc, tr } = editor.state;
  const isFollowed = /^\s/.test(doc.resolve(to).nodeAfter?.text ?? "");
  editor.view.dispatch(
    tr.replaceWith(from, to, [schema.nodeFromJSON(mentionContent(mention)), ...(isFollowed ? [] : [schema.text(" ")])]),
  );
});

const suggestingOf = (
  sign: Sign,
  { editor, query, range, text: typed, command }: SuggestionProps<Mention, Mention>,
): Suggesting => ({
  sign,
  query,
  before: typed.slice(0, typed.length - query.length - sign.length) || undefined,
  // Behind the beginning of the first line.
  isAtStart: range.from === 1,
  choose: command,
  write: (text) => {
    editor.chain().focus().insertContentAt(range, { type: "text", text }).run();
  },
});

/** For a field with lines and mentions alone, which is beside the text of a message. */
export interface BesideText {
  readonly label: string;
  /** How many characters it can have. */
  readonly longest: number;
  /** What the list of a sign is above, as the field may be in something that scrolls. Without it, it is by the field. */
  readonly over?: (() => HTMLElement | null) | undefined;
  /** Asked to go on above when there is no line any more; answers whether there is something. */
  readonly onAbove: () => boolean;
  /** Without it, Escape is for what is around the field. */
  readonly onLeave?: () => void;
  /** Something is taken away where nothing is written. */
  readonly onEmptied: () => void;
}

/** With what a text can have in Markdown. */
const FORMATTED = StarterKit.configure({
  heading: { levels: [1, 2, 3] },
  link: { openOnClick: false },
  underline: false,
  trailingNode: false,
  dropcursor: false,
});
const PLAIN = StarterKit.configure({
  blockquote: false,
  bold: false,
  bulletList: false,
  code: false,
  codeBlock: false,
  dropcursor: false,
  hardBreak: false,
  heading: false,
  horizontalRule: false,
  italic: false,
  link: false,
  listItem: false,
  listKeymap: false,
  orderedList: false,
  strike: false,
  trailingNode: false,
  underline: false,
});

const LOOK = "prose prose-typed message-editor text-foreground outline-none";

export interface EditorProps {
  readonly ref: Ref<EditorHandle>;
  /** What is written there at first. */
  readonly initial: Document | undefined;
  readonly placeholder: string;
  /** What somebody may want to write, in the place of the placeholder. Tab takes it. */
  readonly hint?: string | undefined;
  /** Told what is written now; nothing while it is empty. */
  readonly onChange: (document: Document | undefined) => void;
  readonly onSend: () => void;
  /** Asked to go on below when there is no line any more; answers whether there is something. */
  readonly onBelow: () => boolean;
  /** Takes files, and answers with what the text is to say in their places. */
  readonly onFiles: (files: ReadonlyArray<File>) => ReadonlyArray<Mention>;
  /** What a sign offers for what was typed after it. */
  readonly onSuggest: (sign: Sign, query: string) => ReadonlyArray<Mentionable>;
  /** What else is asked for as a sign is typed, and what there is to know of it. */
  readonly ofServers?: Pick<CallableOfServers, "notes" | "onSign">;
  /** Whether signs offer nothing: it speaks of files alone, and not of captures. */
  readonly isWithoutSigns?: boolean;
  /** What a message can begin with that is done here, and is no message. */
  readonly commands?: SlashCommands | undefined;
  /** Of the project that it is for, for what plugins offer. */
  readonly zoneId: ZoneId;
  readonly projectId?: ProjectId | undefined;
  /** The thread that it goes to, for the same. */
  readonly threadId?: ThreadId | undefined;
  /** In a form, `Enter` begins a line, and what is offered is below. */
  readonly isInForm?: boolean;
  readonly beside?: BesideText;
}

/**
 * Has the editor be in the page for as long as this is, and before `EditorContent`, which takes it from there. It stays
 * itself while React takes the page away and brings it back, with the caret and what can be undone; `useEditor` of the
 * library would make another one.
 */
function InPage({ editor }: { readonly editor: TiptapEditor }) {
  useLayoutEffect(() => {
    editor.mount(document.createElement("div"));
    return () => {
      editor.unmount();
    };
  }, [editor]);
  return null;
}

interface OfferedProps extends Omit<ComponentProps<typeof PluginSuggestions>, "children"> {
  readonly children: (groups: ReadonlyArray<OfferedGroup>, older?: OlderOffered) => ReactNode;
}

/** With what plugins offer, and for `@` the threads that are not at hand. Other signs are for skills. */
const Offered = ({ children, ...asked }: OfferedProps) => {
  switch (asked.sign) {
    case "@":
      return (
        <OlderThreads query={asked.query} zoneId={asked.zoneId}>
          {(older) => <PluginSuggestions {...asked}>{(groups) => children(groups, older)}</PluginSuggestions>}
        </OlderThreads>
      );
    case "#":
      return <PluginSuggestions {...asked}>{(groups) => children(groups)}</PluginSuggestions>;
    case "$":
    case "/":
      return children([]);
  }
};

/** The message field: Markdown shows as it is typed, `@` or `#` speaks of things, `$` or `/` calls a skill, and `/` at the beginning a command. */
export function Editor({
  ref,
  placeholder: usualPlaceholder,
  hint,
  initial,
  onChange,
  onSend,
  onBelow,
  onFiles,
  onSuggest,
  ofServers,
  commands,
  zoneId,
  projectId,
  threadId,
  isInForm = false,
  isWithoutSigns = false,
  beside,
}: EditorProps) {
  const placeholder = hint ?? usualPlaceholder;
  const aboutHint = useId();
  const [shownPlaceholder] = useState(keptHere<string>);
  const [suggesting, setSuggesting] = useState<Suggesting>();
  const [over, setOver] = useState<HTMLElement | null>(null);
  const options = suggesting === undefined ? [] : onSuggest(suggesting.sign, suggesting.query);
  const notes = suggesting?.sign === "$" && mayCall(suggesting.query) ? (ofServers?.notes ?? []) : [];
  const listKeys = useRef<SuggestionKeys>(null);
  const start = useStart();

  const hasAttached = useContext(AttachedLooksContext) !== undefined;
  /** What a mention that is pasted has to be to stay one. Files come along into a message, and nowhere else. */
  const isTaken = useEffectEvent((mention: Mention) =>
    isAttached(mention)
      ? hasAttached && (mention.kind === "attachment" || !isWithoutSigns) && canComeAlong(mention)
      : isKnownSo(mention),
  );

  const send = useEffectEvent(onSend);
  const goBelow = useEffectEvent(onBelow);
  const goAbove = useEffectEvent(() => beside?.onAbove() === true);
  const leave = useEffectEvent(() => {
    beside?.onLeave?.();
    return beside?.onLeave !== undefined;
  });
  const takeAway = useEffectEvent(() => beside?.onEmptied());
  const placeList = useEffectEvent(() => {
    setOver(beside?.over?.() ?? null);
  });
  const isTooLong = useEffectEvent((length: number) => beside !== undefined && length > beside.longest);
  const change = useEffectEvent(onChange);
  const takeFiles = useEffectEvent(onFiles);
  const writeHint = useEffectEvent((field: TiptapEditor): boolean => {
    if (hint === undefined || !field.isEmpty) {
      return false;
    }
    return field.chain().setContent(linesOf(hint), { emitUpdate: true }).focus("end").run();
  });
  const calledIn = useEffectEvent((message: string) => commands?.calledIn(message));
  const tellSign = useEffectEvent((sign: Sign | undefined) => ofServers?.onSign(sign));
  const paste = useEffectEvent((field: TiptapEditor, event: ClipboardEvent): boolean => {
    const { view } = field;
    const data = event.clipboardData;
    if (data === null) {
      return false;
    }
    if (!view.hasFocus()) {
      view.focus();
    }
    if (data.files.length > 0) {
      const { from, to } = view.state.selection;
      speakOf(field, takeFiles([...data.files]), from, to);
      return true;
    }
    const text = replaceMentions(data.getData("text/plain").replace(/\r\n?/g, "\n"), (mention, link) =>
      isAttached(mention) && !isTaken(mention) ? attachedInWords(mention) : link,
    );
    const inCode = view.state.selection.$from.parent.type.spec.code === true;
    if (text === "" || inCode || isStructured(data.getData("text/html"))) {
      return false;
    }
    const linked = linkedMention(text);
    if (linked !== undefined) {
      start(insertLinked(field, linked, text));
      return true;
    }
    const { schema, tr } = view.state;
    const lines = linesOf(text, (mention) => copiedMentions.counts(mention, isTaken)).map((line) =>
      schema.nodeFromJSON(line),
    );
    // Its first and last lines join the ones it is put in.
    view.dispatch(
      tr
        .replaceSelection(new Slice(Fragment.from(lines), 1, 1))
        .scrollIntoView()
        .setMeta("uiEvent", "paste"),
    );
    return true;
  });

  const makeEditor = () =>
    new TiptapEditor({
      element: null,
      injectCSS: false,
      content: initial ?? "",
      extensions: [
        beside === undefined ? FORMATTED : PLAIN,
        DropLine,
        Placeholder.configure({ placeholder: () => shownPlaceholder.read() ?? placeholder }),
        MentionNode,
        Extension.create({
          name: "message",
          // Before the lists and code blocks, which have their own Enter.
          priority: 1000,
          addProseMirrorPlugins: withEditor((field) => [
            new Plugin({
              props: { handlePaste: (_view, event) => paste(field, event) },
              filterTransaction: ({ docChanged, doc }, { doc: before }) =>
                !docChanged || doc.content.size <= before.content.size || !isTooLong(toMarkdown(doc.toJSON()).length),
            }),
            shiftEnter(),
            commandLook(calledIn),
          ]),
          addKeyboardShortcuts() {
            return {
              Enter: ({ editor: field }) => {
                if (field.isActive("codeBlock") || field.view.composing) {
                  return false;
                }
                if (openedCode(field)) {
                  return true;
                }
                if (isInForm || isTypedOnScreen()) {
                  return newLine(field);
                }
                send();
                return true;
              },
              "Mod-Enter": () => {
                send();
                return true;
              },
              Tab: ({ editor: field }) => writeHint(field),
              ArrowDown: ({ editor: field }) => isOnLastLine(field) && goBelow(),
              ...(beside === undefined
                ? {}
                : {
                    ArrowUp: ({ editor: field }) => isOnFirstLine(field) && goAbove(),
                    Escape: () => leave(),
                    Backspace: ({ editor: field }) => {
                      if (field.isEmpty) {
                        takeAway();
                      }
                      return field.isEmpty;
                    },
                  }),
              "Shift-Enter": ({ editor: field }) => openedCode(field) || newLine(field),
            };
          },
        }),
        Extension.create({
          name: "mentions",
          // Before the message's keys: Enter picks what is offered.
          priority: 1001,
          addProseMirrorPlugins: withEditor((tiptap) =>
            (isWithoutSigns ? [] : SIGNS).map((sign) =>
              Suggestion<Mention, Mention>({
                editor: tiptap,
                pluginKey: new PluginKey(`mentions ${sign}`),
                char: sign,
                ...(sign === "$" || sign === "#"
                  ? onlyWhereCalled()
                  : { allow: ({ editor: field }) => isThere(field) }),
                ...(sign === "#" ? { findSuggestionMatch: findNumberSign } : {}),
                items: () => [],
                command: ({ editor: field, range, props }) => {
                  field
                    .chain()
                    .focus()
                    .insertContentAt(range, [mentionContent(props), { type: "text", text: " " }])
                    .run();
                },
                render: () => ({
                  onStart: (asked) => {
                    tellSign(sign);
                    placeList();
                    setSuggesting(suggestingOf(sign, asked));
                  },
                  onUpdate: (asked) => {
                    setSuggesting(suggestingOf(sign, asked));
                  },
                  onKeyDown: ({ event }) => listKeys.current?.(event) ?? false,
                  onExit: () => {
                    tellSign(undefined);
                    setSuggesting(undefined);
                  },
                }),
              }),
            ),
          ),
        }),
      ],
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-label": beside?.label ?? "Message",
          "aria-multiline": "true",
          "aria-autocomplete": "list",
          "aria-describedby": aboutHint,
          // Only the keyboard on the screen shows it.
          enterkeyhint: "enter",
          class: cn(
            LOOK,
            beside === undefined &&
              "max-h-[min(18rem,40cqh)] min-h-13 overflow-y-auto text-sm leading-relaxed max-md:overscroll-y-contain",
          ),
        },
        transformCopied: (slice) => copiedMentions.copied(slice, sentNameOf),
        transformPasted: (slice) => copiedMentions.pasted(slice, isTaken),
        // Selecting the picture on click would replace it with the first letter typed after previewing it.
        handleClick: (_view, _pos, { target }) =>
          target instanceof Element && target.closest('button[aria-haspopup="dialog"]') !== null,
        // Whoever has the field takes it. The paths beside it are for fields that know no mentions.
        handleDrop: (_view, event) => isCarrying(event.dataTransfer),
        clipboardTextSerializer: (slice) => toMarkdown({ type: "doc", content: slice.content.toJSON() ?? [] }),
      },
      onUpdate: ({ editor: field }) => {
        change(field.isEmpty ? undefined : field.getJSON());
      },
    });
  const [editor] = useState(() => {
    const field = makeEditor();
    // Tiptap emits create again when a hidden tab remounts its view.
    field.once("create", () => field.commands.setTextSelection(field.state.doc.content.size));
    return field;
  });

  useEffect(() => {
    if (!editor.isDestroyed) {
      shownPlaceholder.write(placeholder);
      // It is drawn anew only with the text.
      editor.view.dispatch(editor.state.tr);
    }
  }, [editor, placeholder, shownPlaceholder]);

  const focusNext = useRef(false);
  useEffect(() => {
    if (focusNext.current && !editor.isDestroyed) {
      focusNext.current = false;
      editor.commands.focus();
    }
  }, [editor]);
  useImperativeHandle(
    ref,
    () => ({
      focus: (at) => {
        // React may take the page away while it loads, and the editor with it: it gets the focus as it comes back.
        focusNext.current = editor.isDestroyed;
        if (!editor.isDestroyed) {
          editor.commands.focus(at);
        }
      },
      focusNow: () => {
        if (!editor.isDestroyed) {
          editor.view.focus();
        }
      },
      element: () => (editor.isDestroyed ? undefined : editor.view.dom),
      markdown: () => toMarkdown(editor.getJSON()),
      show: (document) => {
        editor.commands.setContent(document ?? "", { emitUpdate: false });
      },
      takeHint: () => {
        writeHint(editor);
      },
      insertText: (text) => {
        const { schema, selection, tr } = editor.state;
        if (selection instanceof NodeSelection) {
          // A file would go with its mention, which somebody has only pressed.
          tr.setSelection(Selection.near(selection.$to, -1));
        }
        const { $from, $to } = tr.selection;
        const isBehindWord = /[^\s([{«“„]$/.test(besideIn($from.parent, 0, $from.parentOffset));
        const isBeforeWord = /^[^\s.,;:!?)\]}»”]/.test(besideIn($to.parent, $to.parentOffset, $to.parent.content.size));
        const lines = linesOf(`${isBehindWord ? " " : ""}${text}${isBeforeWord ? " " : ""}`, () => false).map((line) =>
          schema.nodeFromJSON(line),
        );
        // Its first and last lines join the ones it is put in.
        editor.view.dispatch(tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1)).scrollIntoView());
      },
      before: () => {
        const { doc, selection } = editor.state;
        return doc.textBetween(0, selection.from, "\n", " ");
      },
      insertQuote: (text) => {
        const quote = [{ type: "blockquote", content: linesOf(text.trim()) }, { type: "paragraph" }];
        if (editor.isEmpty) {
          editor.chain().setContent(quote, { emitUpdate: true }).focus("end").run();
        } else {
          editor.chain().focus("end").insertContent(quote).run();
        }
      },
      insertMentions: (mentions, at) => {
        const { doc, selection } = editor.state;
        const pointed = at === undefined ? undefined : editor.view.posAtCoords(at)?.pos;
        const place =
          pointed === undefined ? selection.from : besideWord(doc, Selection.near(doc.resolve(pointed)).from);
        const content = spaced(doc, place, place, mentions);
        if (at === undefined) {
          editor.chain().focus().insertContent(content).run();
        } else {
          editor.chain().insertContentAt(place, content).scrollIntoView().run();
          editor.view.focus();
        }
      },
      insertAttached: (mentions, at) => {
        const { doc, selection } = editor.state;
        const pointed = at === undefined ? undefined : editor.view.posAtCoords(at)?.pos;
        const place = pointed === undefined ? selection.to : besideWord(doc, pointed);
        speakOf(editor, mentions, place, place);
        if (at !== undefined && mentions.length > 0 && !bringsKeyboard()) {
          editor.view.focus();
        }
      },
      leaveOut: (names) => {
        const { doc, tr } = editor.state;
        doc.descendants((node, at) => {
          const mention = node.type.name === MENTION ? mentionIn(node.attrs) : undefined;
          if (mention !== undefined && isAttached(mention) && names.includes(mention.id)) {
            // With the space that came with it, or a field with nothing in it would not be empty.
            const [before, after] = [doc.resolve(at).nodeBefore, doc.resolve(at + node.nodeSize).nodeAfter];
            const isApart = before === null || /\s$/.test(before.text ?? "");
            const space = isApart && /^\s/.test(after?.text ?? "") ? 1 : 0;
            tr.delete(tr.mapping.map(at), tr.mapping.map(at + node.nodeSize + space));
          }
        });
        if (tr.docChanged) {
          editor.view.dispatch(closeHistory(tr));
        }
      },
    }),
    [editor],
  );

  const isApart = beside !== undefined && beside.over === undefined;
  const list = suggesting !== undefined && !editor.isDestroyed && (
    <Offered
      sign={suggesting.sign}
      query={suggesting.query}
      before={suggesting.before}
      zoneId={zoneId}
      projectId={projectId}
      threadId={threadId}
    >
      {(groups, older) => (
        <SuggestionList
          keys={listKeys}
          editor={editor}
          suggesting={suggesting}
          commands={commands}
          own={options}
          groups={groups}
          older={older}
          notes={notes}
          place={isApart ? "apart" : isInForm ? "below" : "above"}
        />
      )}
    </Offered>
  );
  return (
    <>
      {over !== null ? (
        createPortal(list, over)
      ) : isApart && list !== false ? (
        <OverOthers of={editor.view.dom}>{list}</OverOthers>
      ) : (
        list
      )}
      <InPage editor={editor} />
      <EditorContent editor={editor} />
      <span id={aboutHint} role="status" className="sr-only">
        {hint !== undefined && `Suggested: ${hint}. Tab takes it.`}
      </span>
    </>
  );
}
