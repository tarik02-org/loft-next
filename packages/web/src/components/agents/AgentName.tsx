import { useOfThreads } from "@loft/client/queries/lists";
import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";

/** Who does the work of a thread, where that is somebody in particular. */
export function AgentName({ id, className }: { readonly id: ThreadId; readonly className?: string }) {
  const name = useOfThreads((threads) => threads.find((one) => one.id === id)?.agent?.name);
  return name === undefined ? null : <span className={cn("truncate", className)}>{name}</span>;
}
