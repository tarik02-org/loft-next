import * as Effect from "effect/Effect";
import { showHidden } from "@loft/domain/hiddenText";
import { spentOf, tokensOf } from "@loft/domain/Usage";
import type { Citation } from "@loft/domain/Citation";
import { citedBelow, withPlainMentions } from "@loft/domain/Mention";
import type { CitedWords } from "@loft/domain/Mention";
import { canTakeBack } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import {
  CalendarClockIcon,
  CopyIcon,
  EllipsisIcon,
  FlagIcon,
  ForwardIcon,
  MailIcon,
  MessagesSquareIcon,
  PlugIcon,
  Redo2Icon,
  ReplyIcon,
  UserRoundIcon,
} from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { FoldChevron } from "@loft/ui/FoldChevron";
import { WithMentions } from "@loft/ui/MentionLink";
import { ContextMenu, MenuButton, selectionIn } from "@loft/ui/ContextMenu";
import { copyText, textFrom } from "@loft/ui/copying";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { useIsAway } from "@loft/client/connection/connection";
import { useUnsent } from "@loft/client/message/unsent";
import { CaptureText } from "@loft/ui/CaptureTile";
import { Files, MeantFolders } from "#/components/timeline/Files.tsx";
import { WithAttached } from "#/components/timeline/WithAttached.tsx";
import { GivenSecrets } from "#/components/composer/MessageSecrets.tsx";
import { probableHeight } from "#/components/timeline/nearRows.ts";
import { citedBlocks, QuotationBlock } from "#/components/cite/Citation.tsx";
import { CaptureOf } from "#/components/cite/HandedOn.tsx";
import { CitedContext, OfPersonContext, useQuotations } from "@loft/client/thread/cited";
import { ItemReply } from "#/components/cite/ItemReply.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { SaidBefore } from "@loft/ui/SaidBefore";
import { MessageMarks } from "#/components/timeline/MessageMarks.tsx";
import { SaidText, Unanswered } from "#/components/timeline/Replies.tsx";
import { Recorded, Unwritten } from "#/components/timeline/VoiceMessage.tsx";
import { WrittenBy } from "#/components/timeline/WrittenBy.tsx";
import { PART, TEXT } from "@loft/ui/flight";
import { useReferring } from "#/components/timeline/useReferring.ts";
import {
  answerTo,
  isCut,
  textOf,
  useBefore,
  useLongText,
  useThreadId,
  wholeAnswer,
  wholeText,
} from "@loft/client/thread/longParts";
import type { LongText } from "@loft/client/thread/longParts";
import {
  Action,
  changeEntries,
  forkEntry,
  ForwardAction,
  MessageActions,
  TAKE_BACK,
  VersionSwitch,
} from "#/components/timeline/MessageActions.tsx";
import { WorkBelow } from "#/components/timeline/TurnFold.tsx";
import { NAMED } from "#/components/view/aim.ts";
import { useMark } from "#/components/view/viewHere.ts";
import { Markdown } from "@loft/ui/Markdown";
import { CopyButton, exactly, Timestamp } from "@loft/ui/parts";
import { Button } from "@loft/ui/button";
import { within } from "@loft/ui/kept";
import { OPENS } from "@loft/ui/opens";
import { cn } from "@loft/ui/utils";
import { Fold } from "@loft/ui/Fold";
import { spentDetails, spentLabel } from "@loft/domain/usageWords";
import { onResize } from "@loft/ui/onResize";
import { Tip } from "@loft/ui/Tip";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import type { AgentAnswer } from "@loft/client/timeline/mail";
import { requestIn } from "@loft/client/timeline/rows";
import type { RowOf } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";

export function UserMessage({ row }: { readonly row: RowOf<"user"> }) {
  return row.fromAgent || row.access !== undefined || row.writer !== undefined || row.isReport ? (
    <ReceivedMessage row={row} />
  ) : (
    <OwnMessage row={row} />
  );
}

/** All of a message, to refer to. */
const wholeOf = (threadId: ReturnType<typeof useThreadId>, position: number | undefined, long: LongText) => ({
  source: position === undefined ? undefined : { place: { _tag: "Text", position } as const, path: "/text" },
  text: Effect.map(
    textFrom(() => wholeText(threadId, long)),
    withPlainMentions,
  ),
});

/** What there is to cite and forward: of a message that has more for others only what stands here. */
const partsOf = (whole: ReturnType<typeof wholeOf>, parts: ReadonlyArray<string> | undefined) =>
  parts?.map((words) => ({
    ...whole,
    selected: { words, nth: 0 },
    text: Effect.succeed(withPlainMentions(words)),
  })) ?? [whole];

function ReferenceActions({
  position,
  long,
  parts,
  isOwn,
}: {
  readonly position: number;
  readonly long: LongText;
  readonly parts?: ReadonlyArray<string> | undefined;
  readonly isOwn: boolean;
}) {
  const threadId = useThreadId();
  const refer = useReferring();
  const { changes } = useContext(TimelineContext);
  const whole = wholeOf(threadId, position, long);
  const { link } = refer([whole]);
  const { cite, forward, more } = refer(partsOf(whole, parts));
  return (
    <>
      <Action label="Reply" icon={ReplyIcon} onClick={cite.onSelect} />
      {forward !== false && <Action label={forward.label} icon={ForwardIcon} onClick={forward.onSelect} />}
      <MoreByTouch
        entries={[
          link,
          "separator",
          cite,
          forward,
          ...more,
          "separator",
          isOwn && changes !== undefined && forkEntry(changes, position),
        ]}
      />
    </>
  );
}

function MoreByTouch({
  className,
  entries,
}: Pick<Parameters<typeof MenuButton>[0], "entries"> & { className?: string }) {
  return (
    <MenuButton
      entries={entries}
      render={
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label="More for this message"
          title="More"
          className={cn("hidden pointer-coarse:inline-flex", className)}
        />
      }
    >
      <EllipsisIcon className="size-3" />
    </MenuButton>
  );
}

/** All that can be done with a message of the agent, in the corner of its text: a finger that stays there selects. */
function AllByTouch({
  position,
  long,
  parts,
}: {
  readonly position: number;
  readonly long: LongText;
  readonly parts: ReadonlyArray<string> | undefined;
}) {
  const threadId = useThreadId();
  const refer = useReferring();
  const { changes } = useContext(TimelineContext);
  const whole = wholeOf(threadId, position, long);
  const { link } = refer([whole]);
  const { cite, forward, more } = refer(partsOf(whole, parts));
  return (
    <MoreByTouch
      className="float-end ms-1 -me-1"
      entries={[
        {
          label: "Copy message",
          icon: CopyIcon,
          onSelect: () => {
            copyText(wholeText(threadId, long));
          },
        },
        link,
        "separator",
        cite,
        forward,
        ...more,
        ...changeEntries(changes, { position, isOwn: false }),
      ]}
    />
  );
}

function MessageMenu({
  position,
  long,
  parts: beside,
  more,
  part,
  className,
  children,
}: {
  /** None for what is still being said. */
  readonly position: number | undefined;
  readonly long: LongText;
  readonly parts?: ReadonlyArray<string> | undefined;
  /** Asked when it opens. */
  readonly more?: () => ReadonlyArray<MenuEntry>;
  /** Of the message, for its way there. */
  readonly part?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const threadId = useThreadId();
  const refer = useReferring();
  const { selected: selectedParts } = useContext(TimelineContext);
  const element = useRef<HTMLDivElement>(null);
  return (
    <ContextMenu
      render={<div ref={element} data-planned="" {...{ [PART]: part }} className={className} />}
      entries={() => {
        const selected = selectionIn(element.current);
        const whole = wholeOf(threadId, position, long);
        const parts = selected === "" ? [] : selectedParts();
        const { link } = refer(parts.length === 0 ? [whole] : parts);
        const { cite, forward, more: further } = refer(parts.length === 0 ? partsOf(whole, beside) : parts);
        return [
          selected !== "" && {
            label: "Copy selection",
            icon: CopyIcon,
            onSelect: () => {
              copyText(selected);
            },
          },
          long.text !== "" && {
            label: "Copy message",
            icon: CopyIcon,
            onSelect: () => {
              copyText(wholeText(threadId, long));
            },
          },
          link,
          "separator",
          cite,
          forward,
          ...further,
          ...(more?.() ?? []),
        ];
      }}
    >
      {children}
    </ContextMenu>
  );
}

const NOTHING_CITED: ReadonlyArray<Citation> = [];
const citedIn = ({ item }: Pick<RowOf<"assistant" | "user">, "item">): ReadonlyArray<Citation> =>
  (item !== undefined && "citations" in item.content ? item.content.citations : undefined) ?? NOTHING_CITED;

function OwnMessage({ row }: { readonly row: RowOf<"user"> }) {
  const { open, changes } = useContext(TimelineContext);
  const threadId = useThreadId();
  const request = RowId.request(row.id);
  const long = textOf(row.item, row.text);
  const isUnsent = useUnsent().has(row.id);
  // On its way to the agent it has no place yet, and nothing can be done with it but to copy it.
  const position = row.item?.position;
  const place = position === undefined ? undefined : { position, isOwn: !row.isAutomatic };
  const { recording } = row;
  const hasText = row.text !== "" || row.lineComments.length > 0;
  const versions = position === undefined ? undefined : changes?.versions.get(position);
  const held = row.waits !== undefined && canTakeBack(row.waits) ? row.waits : undefined;
  const takeBack = () => {
    if (held !== undefined) {
      changes?.takeBack(held);
    }
  };
  return (
    <div className="group @container flex flex-col items-end gap-1">
      {row.isAutomatic && (
        <div className="me-1 flex items-center justify-end gap-1 text-xs leading-none text-muted-foreground">
          <CalendarClockIcon aria-hidden className="size-3" />
          Automation
        </div>
      )}
      <Via row={row} />
      <ForwardedFrom row={row} />
      <Along row={row} />
      <GivenSecrets threadId={position === undefined ? undefined : threadId} credentials={row.credentials} />
      {/* Within a turn there is no room between it and what follows, so its actions are beside it, if they fit there. */}
      <div
        className={cn(
          "flex w-full gap-1",
          row.steer ? "flex-row-reverse flex-wrap items-center gap-x-2" : "flex-col items-end",
        )}
      >
        {(hasText || recording !== undefined) && (
          <MessageMenu
            position={position}
            long={long}
            more={() =>
              held !== undefined && changes !== undefined
                ? ["separator", { ...TAKE_BACK, onSelect: takeBack }]
                : place === undefined
                  ? []
                  : changeEntries(changes, place)
            }
            part={TEXT}
            className="relative max-w-[80%] min-w-0 rounded-2xl bg-message p-3 text-message-foreground"
          >
            <h3 className="sr-only select-none">{row.isAutomatic ? "Automation" : "You"}</h3>
            {recording !== undefined && <Recorded recording={recording} />}
            {hasText && (
              <CitedContext value={citedIn(row)}>
                <OfPersonContext value={!row.isAutomatic}>
                  <WithAttached
                    files={row.files}
                    captures={row.captures}
                    textOf={(index) => (
                      <CapturedText item={row.item} index={index} text={row.captures[index]?.text ?? ""} />
                    )}
                  >
                    <div className={cn(recording !== undefined && "mt-2")}>
                      <CollapsibleBody id={row.id} long={long} lineComments={row.lineComments} />
                    </div>
                  </WithAttached>
                </OfPersonContext>
              </CitedContext>
            )}
            {recording !== undefined && <Unwritten row={row} />}
            {row.request !== undefined && (
              <div className="mt-2 border-t border-foreground/10 pt-2 text-xs">
                <button
                  type="button"
                  aria-expanded={open.has(request)}
                  onClick={() => {
                    open.toggle(request);
                  }}
                  className="flex w-fit cursor-pointer items-center gap-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FoldChevron isOpen={open.has(request)} className="size-3 shrink-0" />
                  What came in
                </button>
                <Fold open={open.has(request)}>
                  <RequestText item={row.item} text={row.request} />
                </Fold>
              </div>
            )}
          </MessageMenu>
        )}
        <div
          className={cn(
            "flex max-w-full flex-wrap items-center justify-end gap-1 pe-1 text-xs tabular-nums",
            !row.steer && "w-full",
          )}
        >
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
            {row.steer && (
              <Tip says="Sent while the agent worked">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Redo2Icon aria-hidden className="size-3" />
                  Steer
                </span>
              </Tip>
            )}
            <Timestamp at={row.at} />
            <div className="flex items-center gap-0.5">
              {position !== undefined && !hasText && (
                <ForwardAction
                  position={position}
                  names={[...row.captures.map(({ title }) => title), ...row.files.map(({ name }) => name)]}
                />
              )}
              {place !== undefined && <MessageActions {...place} />}
              {held !== undefined && <Action {...TAKE_BACK} onClick={takeBack} />}
              {(hasText || recording === undefined) && (
                <CopyButton text={() => wholeText(threadId, long)} label="Copy message" />
              )}
              {position !== undefined && hasText && (
                <ReferenceActions position={position} long={long} isOwn={!row.isAutomatic} />
              )}
            </div>
          </div>
          <Waits row={row} />
          {isUnsent && <GoesLater />}
          {position !== undefined && <MessageMarks position={position} />}
          {versions !== undefined && <VersionSwitch versions={versions} />}
        </div>
      </div>
    </div>
  );
}

/** One that is only on its way to the agent is there within a moment as a rule, and would say so in passing. */
const Waits = ({ row: { waits } }: { readonly row: RowOf<"user"> }) =>
  waits !== undefined &&
  waits.unwritten === undefined && (
    <span
      className={cn(
        "shrink-0 text-xs text-muted-foreground transition-opacity",
        waits.isHeld === undefined && "delay-700 starting:opacity-0",
      )}
    >
      Waits
    </span>
  );

function GoesLater() {
  return useIsAway() && <span className="shrink-0 text-muted-foreground">Goes once there is a connection</span>;
}

/** All that is known of a message, also before an agent has it. */
const contentOf = ({ item, waits }: RowOf<"user">) => (item?.content._tag === "User" ? item.content : waits?.content);

/** Where a message was written, if that was not in Loft. */
function Via({ row }: { readonly row: RowOf<"user"> }) {
  const via = contentOf(row)?.via;
  return (
    via !== undefined && (
      <div className="me-1 flex items-center justify-end gap-1 text-xs leading-none text-muted-foreground">
        <MessagesSquareIcon aria-hidden className="size-3" />
        {via.url === undefined ? via.name : <WrittenAt name={via.name} url={via.url} />}
        {via.isEdited === true && <span>· Edited</span>}
        <Unanswered item={row.item} />
      </div>
    )
  );
}

/** Who had written a message that was only passed on, when, and in which channel. */
function ForwardedFrom({ row }: { readonly row: RowOf<"user"> }) {
  const forwarded = contentOf(row)?.forwarded;
  if (forwarded === undefined) {
    return null;
  }
  const { writer, name, from, at } = forwarded;
  return (
    <div className="me-1 flex max-w-[80%] flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
      <ForwardIcon aria-hidden className="size-3" />
      <span>Forwarded from</span>
      {writer !== undefined && <WrittenBy writer={writer} />}
      {name !== undefined && <span className="truncate font-medium">{showHidden(name)}</span>}
      {from !== undefined && (
        <span className="truncate">
          {from.url === undefined ? (
            showHidden(from.name ?? "")
          ) : (
            <WrittenAt name={showHidden(from.name ?? "Show original")} url={from.url} />
          )}
        </span>
      )}
      {at !== undefined && <time dateTime={Iso.of(at)}>{exactly(at)}</time>}
    </div>
  );
}

/** Leads to a message in the service that the person wrote it in. */
const WrittenAt = ({ name, url }: { readonly name: string; readonly url: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noreferrer"
    className="rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
  >
    {name}
  </a>
);

/** What others had written in a service above a message, which its agent was given to read. */
function Before({ row }: { readonly row: RowOf<"user"> }) {
  const { open } = useContext(TimelineContext);
  const id = RowId.before(row.id);
  const { before } = useBefore(row, open.has(id));
  if (before.length === 0) {
    return null;
  }
  return (
    <div className="flex max-w-[80%] flex-col items-end text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open.has(id)}
        onClick={() => {
          open.toggle(id);
        }}
        className="flex w-fit cursor-pointer items-center gap-1 rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FoldChevron isOpen={open.has(id)} className="size-3 shrink-0" />
        {row.isReport
          ? before.length === 1
            ? "The message itself"
            : `The ${before.length} messages themselves`
          : before.length === 1
            ? "The message above it"
            : `The ${before.length} messages above it`}
      </button>
      <Fold open={open.has(id)}>
        <SaidBefore before={before} className="border-e-2 pe-3" />
      </Fold>
    </div>
  );
}

/** The files and captures that came with a message, above it. */
function Along({ row }: { readonly row: RowOf<"user"> }) {
  return (
    <>
      <Before row={row} />
      {row.captures.length > 0 && (
        <ul aria-label="Captures" className={cn("flex max-w-[80%] flex-wrap gap-2", !row.fromAgent && "justify-end")}>
          {row.captures.map((capture, index) => (
            <li key={capture.id} {...{ [PART]: capture.id }}>
              <CaptureOf
                capture={capture}
                files={capture.files}
                body={<CapturedText item={row.item} index={index} text={capture.text} />}
              />
            </li>
          ))}
        </ul>
      )}
      {row.files.length > 0 && (
        <div className="max-w-[80%]">
          <Files files={row.files} end={!row.fromAgent} />
        </div>
      )}
      {row.folders.length > 0 && (
        <div className="max-w-[80%]">
          <MeantFolders folders={row.folders} />
        </div>
      )}
    </>
  );
}

function CapturedText({
  item,
  index,
  text,
}: {
  readonly item: Thread.ItemHead | undefined;
  readonly index: number;
  readonly text: string;
}) {
  const path = `/captures/${index}/text`;
  const pick = (content: Thread.ItemContent) => (content._tag === "User" ? content.captures?.[index]?.text : undefined);
  return <CaptureText text={useLongText({ item, path, text, pick }, true).text} />;
}

function RequestText({ item, text }: { readonly item: Thread.ItemHead | undefined; readonly text: string }) {
  const whole = useLongText({ item, path: "/request", text, pick: requestIn }, true);
  return (
    <pre
      data-partial={whole.isPartial ? "" : undefined}
      className="mt-1.5 max-h-64 overflow-auto font-mono wrap-anywhere whitespace-pre-wrap"
    >
      {showHidden(whole.text)}
    </pre>
  );
}

/** `11rem`, and what is not worth folding above it. */
const FOLDED_HEIGHT = 176;
const FOLD_SLACK = 48;
const FADE = "linear-gradient(to bottom, black calc(100% - 1.75rem), transparent)";

/** What somebody wrote, and below it what they cite. */
function CollapsibleBody({
  id,
  long,
  lineComments,
}: {
  readonly id: string;
  readonly long: LongText;
  readonly lineComments: RowOf<"user">["lineComments"];
}) {
  const { open } = useContext(TimelineContext);
  const expanded = open.has(RowId.full(id));
  const content = useRef<HTMLDivElement>(null);
  // Citations are at the end of the text, and are not folded with it.
  const cited = useContext(CitedContext);
  const isWanted = expanded || cited.length > 0;
  const { text, isPartial } = useLongText(long, isWanted);
  const { body, citations } = citedBelow(text);
  const [isTall, setTall] = useState(false);
  // The beginning of a long one may fit, but there is more.
  const tall = isTall || (isCut(long) && (!isWanted || isPartial));
  useLayoutEffect(() => {
    const element = content.current;
    if (element === null) {
      return undefined;
    }
    const measure = () => {
      setTall(element.offsetHeight > FOLDED_HEIGHT + FOLD_SLACK);
    };
    measure();
    return onResize([element], measure);
  }, []);
  const folded = tall && !expanded;
  return (
    <div data-partial={isPartial ? "" : undefined}>
      <Fold
        open={expanded}
        // One that is not worth folding has all of its height, and nothing to unfold.
        folded={tall ? "11rem" : "none"}
        className="relative"
        style={folded ? { maskImage: FADE, WebkitMaskImage: FADE } : undefined}
      >
        <div ref={content}>
          <Markdown text={body} lineBreaks wraps={within(open, id)} className="prose-typed text-message-foreground" />
        </div>
      </Fold>
      {tall && (
        <div className="mt-1.5 flex items-center justify-end gap-2">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            className="-ml-1"
            onClick={() => {
              open.toggle(RowId.full(id));
            }}
          >
            {expanded ? "Show less" : "Show full message"}
          </Button>
        </div>
      )}
      <Quotations citations={citations} lineComments={lineComments} hasText={body !== ""} />
    </div>
  );
}

const NO_LINES: RowOf<"user">["lineComments"] = [];

/** What a message quotes, each with what is said of it. */
function Quotations({
  citations,
  lineComments = NO_LINES,
  hasText,
}: {
  readonly citations: ReadonlyArray<CitedWords>;
  readonly lineComments?: RowOf<"user">["lineComments"];
  readonly hasText: boolean;
}) {
  const together = useQuotations(citations);
  // By their order, as the same place may be there twice.
  const blocks = [
    ...(together ?? []).map((quotation) => ({
      comment: "",
      draw: () => <QuotationBlock quotation={quotation} />,
    })),
    ...citedBlocks(together === undefined ? citations : [], lineComments),
  ].map(({ comment, draw }, index) => ({ key: `${index}`, comment, draw }));
  return (
    blocks.length > 0 && (
      <ul aria-label="Citations" className={cn("grid gap-3", hasText && "mt-2")}>
        {blocks.map(({ key, comment, draw }) => (
          <li key={key} className="min-w-0">
            {draw(
              comment !== "" && (
                <p data-find="" data-continues="" className="mt-1 wrap-anywhere whitespace-pre-wrap">
                  <WithMentions text={comment} />
                </p>
              ),
            )}
          </li>
        ))}
      </ul>
    )
  );
}

function AgentSender({ row }: { readonly row: RowOf<"user"> }) {
  const { asker, openThread } = useContext(TimelineContext);
  const from = row.by === undefined ? asker : { id: row.by.threadId, title: row.by.title };

  return (
    <>
      <MailIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      {/* A phone has room for the beginning of the question instead. */}
      <h3 className={cn("shrink-0 font-medium", row.mail?.state !== undefined && "max-sm:sr-only")}>Agent</h3>
      {from !== undefined && (
        <Tip whenCut says={from.title}>
          <button
            {...OPENS}
            type="button"
            className="relative z-1 max-w-[40%] shrink-0 cursor-pointer truncate rounded-sm text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => {
              openThread(from.id);
            }}
          >
            {from.title}
          </button>
        </Tip>
      )}
      {row.by !== undefined && (
        <span className="shrink-0 text-muted-foreground max-sm:sr-only">{row.by.isAwaited ? "asked" : "wrote"}</span>
      )}
    </>
  );
}

const STATES = { open: "Not answered yet", answered: "Answered" } as const;

/** What the agent told the one that asked, below its question. */
function AnswerToAgent({ answer }: { readonly answer: AgentAnswer }) {
  const { open, changes } = useContext(TimelineContext);
  const threadId = useThreadId();
  const long = answerTo(answer);
  const { text, parts, isPartial } = useLongText(long, true);
  const position = answer.item?.position;

  return (
    <div
      data-anchor={answer.id}
      data-partial={isPartial ? "" : undefined}
      className="group/assistant border-t border-border/60 pt-2 pb-1"
    >
      <p className="mb-1 text-xs text-muted-foreground select-none">Answer</p>
      <MessageMenu
        position={position}
        long={long}
        parts={parts}
        more={() => (position === undefined ? [] : changeEntries(changes, { position, isOwn: false }))}
      >
        <ItemReply isOff={position === undefined}>
          <CitedContext value={citedIn(answer)}>
            <Markdown text={text} streaming={position === undefined && "written"} wraps={within(open, answer.id)} />
          </CitedContext>
        </ItemReply>
      </MessageMenu>
      {position !== undefined && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums select-none">
          <div className="flex items-center gap-0.5">
            <CopyButton text={() => wholeText(threadId, long)} label="Copy answer" />
            <MessageActions position={position} isOwn={false} />
            <ReferenceActions position={position} long={long} parts={parts} isOwn={false} />
          </div>
          <Timestamp at={answer.at} />
          <MessageMarks position={position} />
        </div>
      )}
    </div>
  );
}

function OutsideSender({ row: { writer, access, isReport } }: { readonly row: RowOf<"user"> }) {
  const Icon = isReport ? FlagIcon : writer !== undefined ? UserRoundIcon : PlugIcon;

  return (
    <>
      <Icon className="size-4 shrink-0 stroke-2 text-muted-foreground" />
      {isReport ? (
        <span className="shrink-0 text-muted-foreground">Report</span>
      ) : writer !== undefined ? (
        <WrittenBy writer={writer} />
      ) : (
        <span className="max-w-1/2 shrink-0 truncate text-muted-foreground">{access}</span>
      )}
    </>
  );
}

function ReceivedMessage({ row }: { readonly row: RowOf<"user"> }) {
  const { open } = useContext(TimelineContext);
  const threadId = useThreadId();
  const { fromAgent, mail } = row;
  const answers = mail?.answers ?? [];
  const expanded = open.has(row.id);
  const long = textOf(row.item, row.text);
  const { text, isPartial } = useLongText(long, expanded);
  const { body, citations } = citedBelow(text);

  return (
    <div className={cn("flex flex-col gap-1", !fromAgent && "items-end")} data-partial={isPartial ? "" : undefined}>
      <Via row={row} />
      <ForwardedFrom row={row} />
      <Along row={row} />
      <MessageMenu
        position={row.item?.position}
        long={long}
        className={cn(
          "relative min-w-0",
          fromAgent ? "border-s-2 border-border ps-2" : "max-w-[80%] rounded-2xl bg-message text-message-foreground",
          expanded && "w-full",
        )}
      >
        <div className={cn("relative flex w-full min-w-0 items-center gap-1.5 text-sm", !fromAgent && "pl-3")}>
          {fromAgent ? <AgentSender row={row} /> : <OutsideSender row={row} />}
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={fromAgent && (expanded || row.text === "") ? "Agent message" : undefined}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-2xl py-2 pr-3 text-left text-sm before:absolute before:inset-0 focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => {
              open.toggle(row.id);
            }}
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                fromAgent && "text-muted-foreground",
                fromAgent && expanded && "invisible",
              )}
            >
              {Excerpt.line(withPlainMentions(row.text))}
            </span>
            <Waits row={row} />
            {row.mail?.state !== undefined && (
              <span className="shrink-0 text-xs text-muted-foreground">{STATES[row.mail.state]}</span>
            )}
            <FoldChevron isOpen={expanded} points="down" className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </div>
        <Fold open={expanded}>
          <div className="overflow-hidden rounded-b-2xl">
            <div className={cn("max-h-96 overflow-auto pb-3", !fromAgent && "px-3")}>
              <WithAttached
                files={row.files}
                captures={row.captures}
                textOf={(index) => (
                  <CapturedText item={row.item} index={index} text={row.captures[index]?.text ?? ""} />
                )}
              >
                <Markdown
                  text={body}
                  lineBreaks
                  wraps={within(open, row.id)}
                  className={cn("prose-typed", !fromAgent && "text-message-foreground")}
                />
                <CitedContext value={citedIn(row)}>
                  <Quotations citations={citations} hasText={body !== ""} />
                </CitedContext>
              </WithAttached>
              {fromAgent && (
                <div className="mt-1 flex items-center gap-2 text-xs">
                  <CopyButton text={() => wholeText(threadId, long)} label="Copy message" />
                  <Timestamp at={row.at} />
                </div>
              )}
            </div>
          </div>
        </Fold>
      </MessageMenu>
      {answers.length > 0 && (
        <Fold open={expanded} className="-mt-1 border-s-2 border-border ps-2">
          {answers.map((answer, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- One that is being written has no other name yet.
            <AnswerToAgent key={index} answer={answer} />
          ))}
        </Fold>
      )}
    </div>
  );
}

/** Each part of the row under an answer by itself, so that a narrow page has whole ones in a second line. */
const POINTED_AT =
  "opacity-0 transition-opacity duration-200 group-hover/assistant:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100";
/** Over the end of a message that the agent went straight on after. By touch there is `AllByTouch`. */
const OVER_THE_END =
  "pointer-events-none absolute end-0 -bottom-2 rounded-md bg-background opacity-0 transition-opacity duration-200 group-hover/assistant:pointer-events-auto group-hover/assistant:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 pointer-coarse:hidden";

export function AssistantMessage({ row }: { readonly row: RowOf<"assistant"> }) {
  const { changes } = useContext(TimelineContext);
  const threadId = useThreadId();
  const long = textOf(row.item, row.text, row.told);
  // It is shown with all that it says, so it is read as soon as it is near.
  const { text, parts, isPartial } = useLongText(long, true);
  // What is still being said has no place yet.
  const position = row.item?.position;
  const said = row.item?.content;
  const isOver = row.isBetween === true && row.work === undefined;
  const isBrokenOff = said?._tag === "Assistant" && (said.stopped === true || said.error !== null);
  return (
    <div
      className="relative min-w-0 px-1 py-0.5"
      data-partial={isPartial ? "" : undefined}
      // The room for the rest, so that what is below does not move much when it comes.
      style={isPartial ? { minHeight: probableHeight(row) } : undefined}
    >
      <h3 className="sr-only select-none">Agent</h3>
      {isOver && position !== undefined && <AllByTouch position={position} long={long} parts={parts} />}
      <MessageMenu
        position={position}
        long={long}
        parts={parts}
        more={() => (position === undefined ? [] : changeEntries(changes, { position, isOwn: false }))}
      >
        <ItemReply isOff={position === undefined}>
          <CitedContext value={citedIn(row)}>
            <SaidText
              id={row.id}
              text={text}
              position={position}
              streaming={row.streaming}
              isBrokenOff={isBrokenOff}
              isWhole={!isPartial}
            />
          </CitedContext>
        </ItemReply>
      </MessageMenu>
      {position !== undefined && <MessageMarks position={position} className="float-end mt-1.5" />}
      {row.final && (
        // Not selected with the answer by who draws over its end.
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums select-none",
            isOver ? OVER_THE_END : !row.isWithin && "mt-1.5",
          )}
        >
          {row.work !== undefined && <WorkBelow work={row.work} />}
          <div className={cn("peer/actions flex items-center gap-0.5 focus-within:opacity-100", POINTED_AT)}>
            <CopyButton text={() => wholeAnswer(threadId, row.answer)} label="Copy message" />
            {position !== undefined && <MessageActions position={position} isOwn={false} />}
            {position !== undefined && <ReferenceActions position={position} long={long} parts={parts} isOwn={false} />}
          </div>
          <Timestamp at={row.at} className={cn("peer-focus-within/actions:opacity-100", POINTED_AT)} />
          {row.spent !== undefined && <TurnCost {...row.spent} />}
        </div>
      )}
    </div>
  );
}

/** What the turn took that ends with an answer. */
function TurnCost({ first, usage, isShared }: NonNullable<RowOf<"assistant">["spent"]>) {
  const spent = spentOf(usage);
  const mark = useMark((ids) => ids.has(RowId.price(first)));
  if (tokensOf(spent) === 0) {
    return null;
  }
  return (
    <Tip
      says={[...spentDetails(spent), ...(isShared ? ["Counted in the thread this one was forked from"] : [])].join(
        "\n",
      )}
    >
      <span
        {...{ [NAMED]: RowId.price(first) }}
        data-mark={mark}
        className={cn(
          "rounded-sm whitespace-nowrap text-muted-foreground transition-[opacity,background-color] peer-focus-within/actions:opacity-100",
          POINTED_AT,
          mark !== undefined && "bg-primary/16 opacity-100 ring-3 ring-primary/16",
        )}
      >
        {spentLabel(spent)}
      </span>
    </Tip>
  );
}
