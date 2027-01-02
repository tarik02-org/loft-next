import { EFFORTS, SPEEDS } from "@loft/client/models/efforts";
import { useEngineNames } from "@loft/client/queries/engineNames";
import { useModels, useOfThreads } from "@loft/client/queries/lists";
import { modelFor } from "@loft/client/models/modelChoice";
import { partsOf, speedFor } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";

/** What runs a thread that an agent started: its model or profile, the harness and how it works. */
export function WorksWith({
  id,
  isNamed = false,
  className,
}: {
  readonly id: ThreadId;
  /** Whether it also says which agent that is. */
  readonly isNamed?: boolean;
  readonly className?: string;
}) {
  const thread = useOfThreads((threads) => threads.find((one) => one.id === id));
  const models = useModels();
  const engineName = useEngineNames();
  if (thread === undefined) {
    return null;
  }
  const { profile, model, engine, effort } = thread;
  const current = modelFor(models, model, engine ?? undefined);
  const speed = speedFor(current, thread.speed);
  const words = [
    ...(isNamed && thread.agent !== undefined ? [thread.agent.name] : []),
    profile?.name ?? current?.name ?? partsOf(model).name,
    ...(engine === null ? [] : [engineName(engine)]),
    ...(profile !== undefined || effort === null ? [] : [EFFORTS[effort]]),
    ...(speed === "normal" ? [] : [SPEEDS[speed]]),
  ];
  return <span className={cn("truncate text-muted-foreground", className)}>{words.join(" · ")}</span>;
}
