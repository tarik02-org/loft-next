import { calledIn } from "@loft/client/models/choicesOfOne";
import { attachmentUrl } from "@loft/client/queries/files";
import { useWriteAgain } from "@loft/client/queries/threads";
import { useThreadId } from "@loft/client/thread/longParts";
import type { RowOf } from "@loft/client/timeline/row";
import type { MessageRecording } from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Shimmer } from "@loft/ui/parts";
import { SoundPlayer } from "@loft/ui/SoundPlayer";
import { ChevronDownIcon } from "lucide-react";
import { useContext } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

const WRITING = "Writing it down…";

/** What somebody said in a message, to hear it again. */
export const Recorded = ({ recording: { attachmentId, seconds } }: { readonly recording: MessageRecording }) => (
  <SoundPlayer src={attachmentUrl(attachmentId)} name="Voice message" seconds={seconds} className="w-64 max-w-full" />
);

/** Says under it how it stands with the words, for as long as they are not there. */
export function Unwritten({ row: { item, waits } }: { readonly row: RowOf<"user"> }) {
  const unwritten = waits?.unwritten;
  if (unwritten?._tag === "Failed" && waits !== undefined) {
    return <Failed messageId={waits.id} detail={unwritten.detail} />;
  }
  // What the server does not tell of yet is not written down either.
  return (
    item === undefined &&
    (waits === undefined || unwritten !== undefined) && (
      <p role="status" className="relative mt-1.5 w-fit text-sm text-muted-foreground">
        {WRITING}
        <Shimmer>{WRITING}</Shimmer>
      </p>
    )
  );
}

function Failed({ messageId, detail }: { readonly messageId: string; readonly detail: string }) {
  const { speechModels } = useContext(TimelineContext);
  const { mutate, isPending, error } = useWriteAgain(useThreadId());
  return (
    <div role="alert" className="mt-1.5 max-w-prose text-sm">
      <p>Couldn't write it down, so the agent doesn't have it yet.</p>
      <p className="text-muted-foreground wrap-anywhere">{error?.message ?? detail}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={isPending}
          onClick={() => mutate({ messageId, model: undefined }, { failed: SHOWN_HERE })}
        >
          Try again
        </Button>
        {speechModels.length > 1 && (
          <MenuButton
            align="end"
            side="top"
            entries={speechModels.map((model) => ({
              label: calledIn(model),
              onSelect: () => {
                mutate({ messageId, model: model.id }, { failed: SHOWN_HERE });
              },
            }))}
            render={<Button size="xs" variant="ghost" disabled={isPending} />}
          >
            Another model
            <ChevronDownIcon />
          </MenuButton>
        )}
      </div>
    </div>
  );
}
