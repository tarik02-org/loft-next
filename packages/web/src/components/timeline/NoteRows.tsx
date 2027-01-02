import { inWords } from "@loft/domain/providerWords";
import { RECORD } from "@loft/domain/Handover";
import { useEngineNames } from "@loft/client/queries/engineNames";
import { EngineMark, ProviderMark } from "#/components/models/marks.tsx";
import type * as Thread from "@loft/domain/Thread";
import { ArrowRightIcon, CircleAlertIcon, CircleStopIcon, FileTextIcon, InfoIcon, Minimize2Icon } from "lucide-react";
import { useContext, useState } from "react";
import type { ReactNode } from "react";

import { PENDING, TAKEN } from "#/components/timeline/pendingLook.ts";
import { useOpenedAtEnd } from "#/components/timeline/useOpenedAtEnd.ts";
import { within } from "@loft/ui/kept";
import { cn } from "@loft/ui/utils";
import { Button } from "@loft/ui/button";
import { Markdown } from "@loft/ui/Markdown";
import { CopyButton, RowTimestamp } from "@loft/ui/parts";
import { SaidBefore } from "@loft/ui/SaidBefore";
import { Looked } from "#/components/handover/Looked.tsx";
import { MakerMark } from "@loft/ui/MakerMark";
import { TimelineContext } from "#/components/timeline/context.ts";
import { Files } from "#/components/timeline/Files.tsx";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";
import { reasonIn } from "@loft/client/timeline/failure";
import { useBefore, useLongText } from "@loft/client/thread/longParts";
import type { ChoiceWord } from "@loft/client/timeline/handoverWords";
import { cameTo, plainHandover } from "@loft/client/timeline/handoverWords";
import type { RowOf } from "@loft/client/timeline/row";
import { moreIn } from "@loft/client/timeline/rowWords";

export const Interrupted = () => (
  <LogRow
    wrapLabel
    icon={
      <span className="flex size-4 items-center justify-center text-icon-muted">
        <CircleStopIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
      </span>
    }
    label="Run interrupted"
  />
);

interface SummaryProps {
  readonly id: string;
  readonly item: Thread.ItemHead | undefined;
  readonly text: string;
}

function Summary({ id, item, text }: SummaryProps) {
  const { open } = useContext(TimelineContext);
  const path = item?.content._tag === "Compaction" ? "/summary" : "/text";
  const whole = useLongText({ item, path, text, pick: moreIn }, true);
  // What was pending had all of it, and does not shrink to its beginning while that is read again.
  const [first] = useState(text);
  return (
    <div className="max-h-96 overflow-auto ps-6 pe-2 pt-1 text-sm" data-partial={whole.isPartial ? "" : undefined}>
      <Markdown text={whole.isPartial && first.startsWith(whole.text) ? first : whole.text} wraps={within(open, id)} />
    </div>
  );
}
/** What was said in a channel, for which the agent was woken. The text beside it is for the agent alone. */
function Heard({ item }: { readonly item: Thread.ItemHead }) {
  const { before, isPartial } = useBefore({ item }, true);
  const attachments = item.content._tag === "User" ? (item.content.attachments ?? []) : [];
  return (
    <div className="max-h-96 overflow-auto ps-6 pe-2 pt-1 text-sm" data-partial={isPartial ? "" : undefined}>
      <SaidBefore
        before={before}
        drawn={(files) => <Files files={attachments.filter((file) => files.has(file.id))} />}
        className="border-s-2 ps-3"
      />
    </div>
  );
}

function ChoiceWords({ words }: { readonly words: ReadonlyArray<ChoiceWord> }) {
  const nameOf = useEngineNames();
  return words.map((word) => {
    if (typeof word === "string") {
      return word;
    }
    const icon =
      word._tag === "Model" ? (
        <MakerMark vendor={word.vendor} />
      ) : word._tag === "Provider" ? (
        <ProviderMark provider={word.name} />
      ) : (
        <EngineMark engine={word.engine} />
      );
    return (
      <span
        key={word._tag === "Provider" ? `provider:${word.name}` : `${word._tag}:${word.side}`}
        className="inline-flex max-w-full items-center gap-1 align-bottom"
      >
        {icon}
        <span>{word._tag === "Harness" && word.side === "from" ? nameOf(word.engine) : word.name}</span>
      </span>
    );
  });
}

function HandedOver({ item, choice }: { readonly item: Thread.HandoverItem; readonly choice: ReactNode }) {
  const { engine, because, way, details } = item;
  const combined = way === RECORD && choice !== undefined;
  return (
    <>
      {combined ? (
        because === "lost" && `${engine} lost its session · `
      ) : (
        <Looked way={way} plain={plainHandover(item)}>
          {({ Note: Look }) => Look && <Look engine={engine} because={because} details={details} />}
        </Looked>
      )}
      {!combined && choice !== undefined && " · "}
      {choice}
      {cameTo(item).map((said) => ` · ${said}`)}
    </>
  );
}

/** Something that happened to the conversation, with more to read if there is any. */
export function Note({ row }: { readonly row: RowOf<"note"> }) {
  const { id, at, label, text, item, choice, expanded, isPending = false } = row;
  const { open, changes } = useContext(TimelineContext);
  const opens = useOpenedAtEnd(expanded);
  const content = item?.content;
  const first = choice?.[0];
  const leading =
    typeof first === "object" &&
    first._tag === "Model" &&
    (content?._tag !== "Handover" || (content.way === RECORD && content.because !== "lost"))
      ? first
      : undefined;
  const words = choice && <ChoiceWords words={leading === undefined ? choice : [leading.name, ...choice.slice(1)]} />;
  if (text === undefined) {
    const icon =
      leading !== undefined ? (
        <MakerMark vendor={leading.vendor} />
      ) : content?._tag === "Instructions" ? (
        <FileTextIcon aria-hidden className="size-4 text-icon-muted" />
      ) : (
        <ArrowRightIcon aria-hidden className="size-4 text-icon-muted" />
      );
    return (
      <LogRow
        wrapLabel={content?._tag !== "Outcome" || (content.name !== "bash" && content.name !== "codemode")}
        icon={icon}
        label={content?._tag === "Handover" ? <HandedOver item={content} choice={words} /> : (words ?? label)}
        trailing={<RowTimestamp at={at} />}
      />
    );
  }
  // A summary, updated instructions, what a plugin told the agent, or why something else goes on.
  const isReason = content?._tag === "Assistant" || content?._tag === "Failure";
  const isHeard = content?._tag === "User" && (content.before ?? []).length > 0;
  const Icon = isReason
    ? ArrowRightIcon
    : item === undefined || content?._tag === "Instructions"
      ? FileTextIcon
      : content?._tag === "User"
        ? InfoIcon
        : Minimize2Icon;
  const icon = <Icon aria-hidden className={cn("size-4 text-icon-muted", TAKEN, isPending && PENDING)} />;
  const whole = item !== undefined && changes?.whole?.position === item.position ? changes.whole : undefined;
  return (
    <>
      <LogRow
        expanded={expanded}
        onPress={() => {
          if (isPending) {
            opens();
          }
          open.toggle(id);
        }}
        icon={icon}
        wrapLabel={choice !== undefined}
        label={<span className={cn(TAKEN, isPending && PENDING)}>{words ?? label}</span>}
        beside={
          whole && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={(event) => {
                event.stopPropagation();
                whole.goOn();
              }}
            >
              Continue from the full thread
            </Button>
          )
        }
        trailing={
          <>
            {item === undefined && (
              <span
                aria-hidden={!isPending}
                className={cn("shrink-0 text-xs text-muted-foreground", TAKEN, isPending ? PENDING : "opacity-0")}
              >
                With your next message
              </span>
            )}
            {item !== undefined && <RowTimestamp at={at} />}
            <RowChevron isOpen={expanded} />
          </>
        }
      />
      <RowDetails isOpen={expanded}>
        {isReason && item !== undefined ? (
          <Reason item={item} text={text} />
        ) : isHeard && item !== undefined ? (
          <Heard item={item} />
        ) : (
          <Summary id={id} item={item} text={text} />
        )}
      </RowDetails>
    </>
  );
}

/** In the words of whoever failed. */
function Reason({ item, text }: { readonly item: Thread.ItemHead; readonly text: string }) {
  const path = item.content._tag === "Assistant" ? "/error" : "/text";
  const whole = useLongText({ item, path, text, pick: reasonIn }, true);
  return (
    <p
      data-find=""
      data-partial={whole.isPartial ? "" : undefined}
      className="ms-7.5 py-1 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground/80"
    >
      {inWords(whole.text)}
      {!whole.isPartial && <CopyButton text={whole.text} label="Copy error" size="icon-xs" />}
    </p>
  );
}

export function RunError({ row: { at, title, text, item } }: { readonly row: RowOf<"error"> }) {
  return (
    <LogRow
      wrapLabel
      icon={<CircleAlertIcon className="size-4 text-destructive" />}
      label={<span className="text-sm font-medium text-destructive-foreground select-text!">{title}</span>}
      trailing={<RowTimestamp at={at} />}
    >
      <Reason item={item} text={text} />
    </LogRow>
  );
}
