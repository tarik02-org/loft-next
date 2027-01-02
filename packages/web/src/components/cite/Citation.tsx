import { useStart } from "@loft/plugin/client/start";
import { AUTHORS } from "@loft/domain/Citation";
import { commentedLabel } from "@loft/domain/LineComment";
import type { Commented } from "@loft/domain/LineComment";
import { mentionsIn } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Fragment } from "@loft/domain/Reference";
import type { ZoneId } from "@loft/domain/Zone";
import { WithMentions } from "@loft/ui/MentionLink";
import { AloneContext } from "@loft/ui/MentionChip";
import { FewLines } from "@loft/ui/LineCommentField";
import { exactly, Timestamp } from "@loft/ui/parts";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as Excerpt from "@loft/utils/Excerpt";
import { useNavigate } from "@tanstack/react-router";
import { QuoteIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import { useBringThreads, useTitlesOf } from "@loft/client/queries/broughtThreads";
import { fromOf, useCited, useSaidAt } from "@loft/client/thread/cited";
import type { CitedPlace } from "@loft/client/thread/cited";
import { isSameThread, quotationsOf } from "@loft/client/thread/quotations";
import type { Quotation, Said, SaidBy } from "@loft/client/thread/quotations";
import { Files } from "#/components/timeline/Files.tsx";
import { CITED } from "@loft/ui/flight";
import { showReference } from "@loft/client/thread/showReference";
import { useZoneLeft } from "@loft/client/thread/useZoneLeft";

/** A tip is to be read, not to be scrolled. */
const LONGEST_TIP = 700;

function useOpen(fragment: Fragment | undefined): () => void {
  const navigate = useNavigate();
  const start = useStart();
  return () => {
    if (fragment !== undefined) {
      start(
        showReference(fragment, (threadId) => {
          void navigate({ to: "/threads/$threadId", params: { threadId }, search: { settings: undefined } });
        }),
      );
    }
  };
}

export const citationLook = (className?: string) =>
  cn(
    "rounded-md bg-foreground/[0.08] box-decoration-clone px-1.5 py-0.5 text-[0.93em] text-foreground wrap-anywhere",
    className,
  );

/** A place that a text speaks of, in its line: how the words there begin, which lead to them. */
export function Citation({ mention }: { readonly mention: Mention }) {
  const { words } = useCited(mention);
  const open = useOpen(parseFragmentId(mention.id));
  const comment = mention.plugin === undefined ? (mention.comment ?? "") : "";
  return (
    <>
      <Tip whenCut={words.length <= mention.label.length} says={Excerpt.start(words, LONGEST_TIP)}>
        <button
          type="button"
          className="inline-flex max-w-64 cursor-pointer items-center gap-1 rounded-sm align-bottom font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={open}
        >
          <QuoteIcon aria-hidden className="size-3 shrink-0 text-icon-muted" />
          <span className="truncate">{mention.label}</span>
        </button>
      </Tip>
      {comment !== "" && (
        <span className="whitespace-pre-wrap">
          {" "}
          <WithMentions text={comment} />
        </span>
      )}
    </>
  );
}

/** Words of somebody in a text. What leads to none is only what its writer calls it. */
function InText({ mention }: { readonly mention: Mention }) {
  const isAlone = useContext(AloneContext);
  const { isKnown } = useCited(mention);
  return isAlone && isKnown ? (
    <CitationBlock place={mention} />
  ) : isKnown ? (
    <span className={citationLook()}>
      <Citation mention={mention} />
    </span>
  ) : (
    mention.label
  );
}
export const renderCitation = (mention: Mention): ReactNode => <InText mention={mention} />;

/** Of more there is nothing to see, and a long output would make the page slow. */
const LONGEST_SHOWN = 1000;

interface QuotedProps {
  /** Whose it is or where from, and the words. */
  readonly children: ReactNode;
  /** What is said of it here. */
  readonly said: ReactNode;
}

/** Something quoted below a text, with what is said of it under it. */
const Quoted = ({ children, said }: QuotedProps) => (
  <div {...{ [CITED]: "" }} className="min-w-0 text-(length:--font-size-prose) leading-(--leading-prose)">
    <blockquote className="grid gap-2 border-s-2 border-foreground/20 ps-3 text-muted-foreground">
      {children}
    </blockquote>
    {said}
  </div>
);

interface QuotedWordsProps {
  /** All of it, for what is cut here. */
  readonly tip: string;
  /** None where there is nothing to lead to any more. */
  readonly onOpen: (() => void) | undefined;
  readonly isWithin?: boolean;
  readonly children: ReactNode;
}

/** The beginning of it, which leads to where it is. */
const QuotedWords = ({ tip, onOpen, isWithin = false, children }: QuotedWordsProps) => (
  <Tip whenCut says={tip}>
    <button
      type="button"
      disabled={onOpen === undefined}
      className={cn(
        "w-full cursor-pointer rounded-sm text-start wrap-anywhere whitespace-pre-line outline-none enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-text",
        isWithin ? "line-clamp-2" : "line-clamp-3",
      )}
      onClick={onOpen}
    >
      {children}
    </button>
  </Tip>
);

interface SaidByLineProps {
  readonly by: SaidBy;
  /** The line before it, whose thread is not named again. */
  readonly after?: SaidBy;
}

/** Whose words they are, from which thread, and when. Who only handed them on is in the tip. */
function SaidByLine({ by, after }: SaidByLineProps) {
  const { who, at, places, passedOn } = by;
  const there = useSaidAt(places);
  const open = useOpen(there);
  const threads = [places[0], ...passedOn.map(({ id }) => id)].map((id) => parseFragmentId(id ?? "")?.threadId ?? null);
  const isAsked = useBringThreads(threads);
  const titles = useTitlesOf(threads);
  const ifGone = (index: number) =>
    !isAsked && threads[index] !== null && titles[index] === undefined ? "\nThe thread was deleted" : "";

  const isNear = after !== undefined && isSameThread(by, after);
  const from = (isNear && who !== undefined ? [AUTHORS[who]] : fromOf(by)).join(" · ");
  const says = [
    `${from}${ifGone(0)}`,
    ...passedOn.map((step, index) => `Handed on: ${fromOf(step).join(" · ")}, ${exactly(step.at)}${ifGone(index + 1)}`),
  ].join("\n");

  return (
    <div className="flex min-w-0 items-center gap-x-1.5 text-xs">
      {from !== "" && (
        <Tip says={says}>
          <button
            type="button"
            disabled={there === undefined}
            className="min-w-0 cursor-pointer truncate rounded-sm outline-none enabled:hover:text-foreground enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-text"
            onClick={open}
          >
            {from}
          </button>
        </Tip>
      )}
      {at !== undefined && (
        <>
          {from !== "" && <span aria-hidden>·</span>}
          <Timestamp at={at} />
        </>
      )}
    </div>
  );
}

/** What somebody said of other words is there in full, as that is what they meant to say. */
function SaidWords({ said, isWithin = false }: { readonly said: Said; readonly isWithin?: boolean }) {
  const { words, places, isComment, files = [] } = said;
  const there = useSaidAt(places);
  const open = useOpen(there);

  return (
    <>
      {isComment ? (
        <div className="wrap-anywhere whitespace-pre-wrap">
          <WithMentions text={words} />
        </div>
      ) : (
        <QuotedWords
          tip={Excerpt.start(words, LONGEST_TIP)}
          onOpen={there === undefined ? undefined : open}
          isWithin={isWithin}
        >
          {Excerpt.clip(words, LONGEST_SHOWN)}
        </QuotedWords>
      )}
      {files.length > 0 && (
        <div className="pt-1.5 text-foreground [&_img]:max-h-40">
          <Files files={files} />
        </div>
      )}
    </>
  );
}

/**
 * Words that somebody said elsewhere, as they stand in a message, a report, a call, a question or an answer. What they
 * had quoted is one step further in, and so is all that this had quoted in turn.
 */
export function QuotationBlock({
  quotation: { from, parts },
  children,
}: {
  readonly quotation: Quotation;
  readonly children?: ReactNode;
}) {
  return (
    <Quoted said={children}>
      {parts.map(({ said, quoted }, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- The same may have been quoted twice.
        <div key={index} className="min-w-0">
          {index === 0 && <SaidByLine by={from} />}
          {said !== undefined && <SaidWords said={said} />}
          {quoted.length > 0 && (
            <div className="mt-1">
              <blockquote className="grid gap-1 border-s-2 border-foreground/20 ps-3 text-[0.9em]">
                {quoted.map((one, nth) => (
                  // oxlint-disable-next-line react/no-array-index-key -- They have nothing but their order.
                  <div key={nth} className="min-w-0">
                    <SaidByLine by={one} after={quoted[nth - 1] ?? from} />
                    <SaidWords said={one} isWithin />
                  </div>
                ))}
              </blockquote>
            </div>
          )}
        </div>
      ))}
    </Quoted>
  );
}

/** One of them alone, with what is said of it here. */
export function CitationBlock({ place, children }: { readonly place: CitedPlace; readonly children?: ReactNode }) {
  const cited = useCited(place);
  return quotationsOf([{ ...cited, id: place.id }]).map((quotation) => (
    <QuotationBlock key={place.id} quotation={quotation}>
      {children}
    </QuotationBlock>
  ));
}

/** That words go where their zone does not reach, if they do. */
function LeavesZone({ place, to }: { readonly place: CitedPlace; readonly to: ZoneId }) {
  const left = useZoneLeft(place.id, to);
  return left !== undefined && <p className="text-xs text-warning-foreground">{left}</p>;
}

/** Leads to lines of changes, or to a file in them, where there are tabs that show them. */
export const ShowLinesContext = createContext<(lines: Commented) => void>(() => undefined);

/** Lines of changes below a text, as the diff had them, or the file that is meant. */
function LinesBlock({ lines, children }: { readonly lines: Commented; readonly children?: ReactNode }) {
  const show = useContext(ShowLinesContext);
  const [page] = lines.of._tag === "Mentioned" ? mentionsIn(lines.of.mention) : [];
  const where = [commentedLabel(lines), ...(page === undefined ? [] : [page.label])].join(" · ");
  const open = () => {
    show(lines);
  };
  return (
    <Quoted said={children}>
      <div className="min-w-0">
        <Tip whenCut says={where}>
          <button
            type="button"
            className="block max-w-full cursor-pointer truncate rounded-sm text-xs tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={open}
          >
            {where}
          </button>
        </Tip>
        <QuotedWords
          tip={
            lines._tag === "Lines"
              ? Excerpt.start(lines.lines.map(({ text }) => text).join("\n"), LONGEST_TIP)
              : lines.path
          }
          onOpen={open}
        >
          {lines._tag === "Lines" ? (
            <FewLines {...lines} />
          ) : lines._tag === "Place" ? (
            "A place in the picture"
          ) : (
            "The whole file"
          )}
        </QuotedWords>
      </div>
    </Quoted>
  );
}

interface WithComment {
  /** What is said of it. */
  readonly comment: string;
}

/** What a message quotes below its text, in the order that it is there. Each is drawn with what goes under it. */
export const citedBlocks = <Words extends CitedPlace & WithComment, Lines extends Commented & WithComment>(
  citations: ReadonlyArray<Words>,
  lineComments: ReadonlyArray<Lines>,
  /** Of one that is being written, the zone that it goes to. */
  zoneId?: ZoneId,
) => [
  ...citations.map((of) => ({
    of,
    label: of.label,
    comment: of.comment,
    draw: (said: ReactNode) => (
      <CitationBlock place={of}>
        {zoneId !== undefined && <LeavesZone place={of} to={zoneId} />}
        {said}
      </CitationBlock>
    ),
  })),
  ...lineComments.map((of) => ({
    of,
    label: commentedLabel(of),
    comment: of.comment,
    draw: (said: ReactNode) => <LinesBlock lines={of}>{said}</LinesBlock>,
  })),
];
