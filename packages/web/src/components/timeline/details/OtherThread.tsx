import { Button } from "@loft/ui/button";
import type { Toggles } from "@loft/ui/kept";
import { Markdown } from "@loft/ui/Markdown";
import { MessagesSquareIcon } from "lucide-react";
import { useContext } from "react";

import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { useOtherThread } from "@loft/client/conversation/otherThreads";
import { WorksWith } from "#/components/models/WorksWith.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";

/** What the agent names to hand it on. That somebody has said it is known only once the server has found it. */
const Named = ({ given }: { readonly given: string }) => (
  <p className="wrap-anywhere text-muted-foreground">{given.startsWith("loft:") ? "Message" : given}</p>
);

/** What the agent wrote to the one of another thread, there already or begun with it, and the way there. */
export function OtherThread({ content, wraps }: { readonly content: Call; readonly wraps: Toggles }) {
  const answer = content.result === undefined ? undefined : answerOf(content);
  const along = content.result?.along;
  const { openThread } = useContext(TimelineContext);
  const { text, forwarded, isNew, thread } = useOtherThread(content);
  return (
    <div className="grid gap-2 py-1 text-xs">
      {text !== undefined && <Markdown text={text} lineBreaks wraps={wraps} className="text-foreground" />}
      {along === undefined ? forwarded.map((given) => <Named key={given} given={given} />) : <HandedOn along={along} />}
      {content.result?.isError === true && <p className="text-muted-foreground">{answer}</p>}
      {thread !== undefined && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            className="w-fit max-w-full"
            onClick={() => {
              openThread(thread.id);
            }}
          >
            <MessagesSquareIcon />
            <span className="truncate">Open {thread.title}</span>
          </Button>
          {isNew && <WorksWith id={thread.id} isNamed />}
        </div>
      )}
    </div>
  );
}
