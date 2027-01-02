import type { ThreadId } from "@loft/domain/Thread";
import { useBringThreads, useThreads } from "@loft/plugin/client/known";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Fact, FactButton } from "@loft/ui/article";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { BellRingIcon } from "lucide-react";

import { useLinksTo, useSpeakers } from "../client/coding.ts";
import type { ItemRef } from "../contract/Forge.ts";

const MOST = 8;

/** The threads that are about it, and then those that spoke of it. What a subagent said is its parent's. */
export function Speakers({ of }: { readonly of: ItemRef }) {
  const threads = useThreads();
  const goTo = useGoTo();
  const start = useStart();
  const links = useLinksTo(of);
  const speakers = useSpeakers(of);
  const now = useNow();
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const spoke = [...links, ...speakers].map(({ threadId }) => threadId);
  useBringThreads([...spoke, ...spoke.map((id) => byId.get(id)?.parent?.threadId)]);
  const spokeAt = new Map<ThreadId, number>();
  for (const { threadId, at } of speakers) {
    const id = byId.get(threadId)?.parent?.threadId ?? threadId;
    spokeAt.set(id, Math.max(at, spokeAt.get(id) ?? 0));
  }
  const ids = [...new Set([...links.map(({ threadId }) => threadId), ...spokeAt.keys()])];
  const shown = ids.flatMap((id) => byId.get(id) ?? []);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Fact label="Threads">
      {shown.slice(0, MOST).map(({ id, title }) => {
        const link = links.find(({ threadId }) => threadId === id);
        const at = spokeAt.get(id);
        const says = [
          title,
          link === undefined ? "Mentioned it" : "Linked to it",
          at === undefined ? "" : `Last ${Elapsed.ago(at, now)}`,
        ];
        return (
          <FactButton
            key={id}
            tip={says.filter((line) => line !== "").join("\n")}
            onPress={() => {
              start(goTo.thread(id));
            }}
          >
            <span className="truncate">{title}</span>
            {link?.isWatched === true && (
              <BellRingIcon aria-label="Woken by it" className="size-3 shrink-0 text-muted-foreground" />
            )}
          </FactButton>
        );
      })}
      {shown.length > MOST && <span className="text-muted-foreground">and {shown.length - MOST} more</span>}
    </Fact>
  );
}
