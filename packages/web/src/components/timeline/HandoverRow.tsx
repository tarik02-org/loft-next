import { ArrowRightIcon, SquareIcon, Undo2Icon } from "lucide-react";
import { useContext, useState } from "react";

import { cn } from "@loft/ui/utils";
import { Button } from "@loft/ui/button";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";
import { ElapsedTime } from "@loft/ui/parts";
import { Spinner } from "@loft/ui/spinner";
import * as Elapsed from "@loft/utils/Elapsed";
import { HandoverWays } from "#/components/handover/HandoverWays.tsx";
import { Looked } from "#/components/handover/Looked.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { PENDING } from "#/components/timeline/pendingLook.ts";
import { useOpenedAtEnd } from "#/components/timeline/useOpenedAtEnd.ts";
import { awayName } from "@loft/client/models/handoverWays";
import { useStop, useUpdateThread } from "@loft/client/queries/threads";
import { useThreadId } from "@loft/client/thread/longParts";
import { fromTo, takesOf } from "@loft/client/timeline/handoverWords";
import { wayBack } from "@loft/client/timeline/pendingHandover";
import type { RowOf } from "@loft/client/timeline/row";
import { usePlugins } from "#/plugins/plugins.ts";

type HandoverRowOf = RowOf<"handover">;

/** What goes to another engine with the next message, until the note of it is in its place. */
export const HandoverRow = ({ row }: { readonly row: HandoverRowOf }) =>
  row.since === undefined ? <Chosen row={row} /> : <Making row={row} since={row.since} />;

function Chosen({ row }: { readonly row: HandoverRowOf }) {
  const { preview, how } = row;
  const { offered } = useContext(TimelineContext);
  const threadId = useThreadId();
  const update = useUpdateThread(threadId);
  const { infos } = usePlugins();
  const [isOpen, setIsOpen] = useState(false);
  const opens = useOpenedAtEnd(isOpen);
  const back = preview && wayBack(preview, offered);
  const missing = preview?.missing ?? undefined;
  const takes = takesOf(row);
  return (
    <>
      <LogRow
        wrapLabel
        icon={<ArrowRightIcon aria-hidden className={cn("size-4 text-icon-muted", PENDING)} />}
        label={
          <span className="text-muted-foreground">
            <span className={PENDING}>
              {fromTo(row)} · {how}
            </span>
            {missing !== undefined && (
              <span className="text-warning-foreground"> · {awayName(missing, infos).name} is off</span>
            )}
            {takes !== undefined && <span className={cn("tabular-nums", PENDING)}> · {takes}</span>}
          </span>
        }
        beside={
          back && (
            <Button
              size="xs"
              variant="ghost-muted"
              title={`Back to ${row.from ?? "the previous harness"}`}
              disabled={update.isPending}
              onClick={(event) => {
                event.stopPropagation();
                update.mutate(back, { failed: `Couldn't go back to ${row.from ?? "the previous harness"}` });
              }}
            >
              <Undo2Icon />
              <span className="@max-xl:sr-only">Back to {row.from}</span>
            </Button>
          )
        }
        trailing={
          <span className="flex h-lh items-center">
            <RowChevron isOpen={isOpen} />
          </span>
        }
        expanded={isOpen}
        onPress={() => {
          opens();
          setIsOpen(!isOpen);
        }}
      />
      <RowDetails isOpen={isOpen}>
        {preview && (
          <div className="ms-6 max-w-md rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
            <HandoverWays threadId={threadId} preview={preview} models={offered.models} isPriced />
          </div>
        )}
      </RowDetails>
    </>
  );
}

function Making({ row, since }: { readonly row: HandoverRowOf; readonly since: number }) {
  const { engine, how, way, details } = row;
  const stop = useStop(useThreadId());
  return (
    <LogRow
      wrapLabel
      icon={<Spinner size="sm" tone="muted" aria-hidden />}
      label={
        <span aria-live="polite">
          {fromTo(row)} ·{" "}
          <Looked way={way} plain={how}>
            {({ Working }) => Working && <Working engine={engine} details={details} />}
          </Looked>
        </span>
      }
      beside={
        <span className="flex h-lh items-center gap-1 text-muted-foreground">
          <span className="text-xs">
            <ElapsedTime since={since} format={Elapsed.bySecond} />
          </span>
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Stop the handoff"
            title="Stop"
            disabled={stop.isPending}
            onClick={() => {
              stop.mutate(undefined, { failed: "Couldn't stop the handoff" });
            }}
          >
            <SquareIcon />
          </Button>
        </span>
      }
    />
  );
}
