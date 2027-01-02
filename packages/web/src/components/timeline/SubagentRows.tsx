import {
  BotIcon,
  CheckIcon,
  CirclePauseIcon,
  CircleStopIcon,
  FolderKanbanIcon,
  HourglassIcon,
  MessagesSquareIcon,
  XIcon,
} from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { citedBelow } from "@loft/domain/Mention";
import { wordsSaid } from "@loft/domain/wordsSaid";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Fold } from "@loft/ui/Fold";
import { OPENS } from "@loft/ui/opens";
import { ElapsedTime, RowTimestamp } from "@loft/ui/parts";
import * as Elapsed from "@loft/utils/Elapsed";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import { AgentName } from "#/components/agents/AgentName.tsx";
import { WorksWith } from "#/components/models/WorksWith.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { MARKED, useMark } from "#/components/view/viewHere.ts";
import { LogButton, LogRow } from "@loft/ui/LogRow";

import type { RowOf, Subagent } from "@loft/client/timeline/row";
import { OUTCOMES, plainLine } from "@loft/client/timeline/rowWords";

const INLINE_SUBAGENTS = 3;

function Listed({ subagent }: { readonly subagent: Subagent }) {
  const mark = useMark((ids) => ids.has(subagent.id));
  return (
    <div data-anchor={subagent.id} data-mark={mark} className={MARKED}>
      <SubagentRow subagent={subagent} />
    </div>
  );
}
const drawSubagent = (subagent: Subagent) => <Listed key={subagent.id} subagent={subagent} />;

/** The subagents started together, each with how it does. */
export function Subagents({ row }: { readonly row: RowOf<"subagents"> }) {
  const { open } = useContext(TimelineContext);
  const all = open.has(row.id);
  const more = row.subagents.length - INLINE_SUBAGENTS;
  return (
    <>
      {row.subagents.slice(0, INLINE_SUBAGENTS).map(drawSubagent)}
      <Fold open={all}>{row.subagents.slice(INLINE_SUBAGENTS).map(drawSubagent)}</Fold>
      {more > 0 && (
        <button
          type="button"
          aria-expanded={all}
          className="ms-7 flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset"
          onClick={() => {
            open.toggle(row.id);
          }}
        >
          {all ? "Show less" : `Show ${more} more`}
          <FoldChevron isOpen={all} className="size-3.5 shrink-0" />
        </button>
      )}
    </>
  );
}

interface SubagentLabelProps {
  readonly title: string;
  /** Who does it, where that is somebody in particular. */
  readonly as?: ReactNode;
  /** Its latest answer. */
  readonly text: string | undefined;
  readonly failed: boolean;
}

function SubagentLabel({ title, as, text, failed }: SubagentLabelProps) {
  const { body } = citedBelow(text ?? "");
  const line = plainLine(wordsSaid(body));
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="min-w-0 truncate font-medium text-foreground" data-find="">
        {title}
      </span>
      {as}
      {line !== "" && (
        <>
          <span aria-hidden>·</span>
          <span className={cn("min-w-0 flex-1 truncate", failed && "text-destructive-foreground")} data-find="">
            {line}
          </span>
        </>
      )}
    </span>
  );
}

function SubagentRow({ subagent }: { readonly subagent: Subagent }) {
  const { openThread } = useContext(TimelineContext);
  const { title, state, startedAt, endedAt } = subagent;
  const failed = state === "failed";
  return (
    <LogButton
      {...OPENS}
      aria-label={`Open ${title}`}
      onClick={() => {
        openThread(subagent.threadId);
      }}
      icon={<BotIcon className="size-4 text-icon-muted" />}
      label={
        <SubagentLabel
          title={title}
          as={<AgentName id={subagent.threadId} className="max-w-40 shrink-0 before:me-2 before:content-['·']" />}
          text={subagent.text}
          failed={failed}
        />
      }
      trailing={
        <span
          data-now={state === "running" ? "" : undefined}
          className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums"
        >
          <WorksWith id={subagent.threadId} className="max-w-56 max-sm:hidden" />
          {endedAt !== undefined
            ? Elapsed.bySecond(endedAt - startedAt)
            : state === "running" && <ElapsedTime since={startedAt} format={Elapsed.bySecond} />}
          {
            {
              running: <Spinner size="sm" tone="muted" aria-label="Running" />,
              done: <CheckIcon aria-label="Completed" className="size-3.5 text-success" />,
              failed: <XIcon aria-label="Failed" className="size-3.5 text-destructive" />,
              stopped: <CircleStopIcon aria-label="Stopped" className="size-3.5" />,
              blocked: <CirclePauseIcon aria-label="Blocked" className="size-3.5 text-warning" />,
              waiting: <HourglassIcon aria-label="Waiting" className="size-3.5" />,
            }[state]
          }
        </span>
      }
    />
  );
}

/** An answer of a subagent this part of the thread did not start, of a project that its agent did, or of another thread. */
export function Report({
  row: { report, at },
  more,
}: {
  readonly row: RowOf<"report">;
  /** The arrow that opens what is behind it. */
  readonly more?: ReactNode;
}) {
  const { openThread } = useContext(TimelineContext);
  const failed = report.state === "failed";
  const name = `Open ${report.title}`;
  const open = () => {
    openThread(report.threadId);
  };
  const line = {
    icon:
      report.isThread === true ? (
        <MessagesSquareIcon className="size-4 text-icon-muted" />
      ) : report.project === undefined ? (
        <BotIcon className="size-4 text-icon-muted" />
      ) : (
        <FolderKanbanIcon className="size-4 text-icon-muted" />
      ),
    label: <SubagentLabel title={report.title} text={report.text} failed={failed} />,
    trailing: (
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <span className={cn(failed && "text-destructive-foreground")}>{OUTCOMES[report.state]}</span>
        <RowTimestamp at={at} />
        {more}
      </span>
    ),
  };
  return more === undefined ? (
    <LogButton {...OPENS} {...line} aria-label={name} onClick={open} />
  ) : (
    // Outside of the button that the row is.
    <LogRow {...line} name={name} onPress={open} beside={<span />} />
  );
}
