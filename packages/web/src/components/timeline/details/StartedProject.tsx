import { ProjectId } from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import type { Toggles } from "@loft/ui/kept";
import { Markdown } from "@loft/ui/Markdown";
import { useNavigate } from "@tanstack/react-router";
import { FolderKanbanIcon } from "lucide-react";

import { useStartedProject } from "@loft/client/conversation/otherThreads";
import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { WorksWith } from "#/components/models/WorksWith.tsx";
import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { textIn } from "@loft/client/timeline/toolCalls";

/** A project that an agent started: what it was told, and the way there. */
export function StartedProject({ content, wraps }: { readonly content: Call; readonly wraps: Toggles }) {
  const task = textIn(content.call, "task") ?? "";
  const answer = content.result === undefined ? undefined : answerOf(content);
  const navigate = useNavigate();
  const project = useStartedProject(content);
  const thread = project?.thread;
  return (
    <div className="grid gap-2 py-1 text-xs">
      <Markdown text={task} lineBreaks wraps={wraps} className="text-foreground" />
      <HandedOn along={content.result?.along} />
      {project !== undefined && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            className="w-fit max-w-full"
            onClick={() => {
              if (thread === undefined) {
                void navigate({ to: "/projects/$projectId", params: { projectId: ProjectId.make(project.id) } });
              } else {
                void navigate({ to: "/threads/$threadId", params: { threadId: thread.id } });
              }
            }}
          >
            <FolderKanbanIcon />
            <span className="truncate">Open {project.name}</span>
          </Button>
          {thread !== undefined && <WorksWith id={thread.id} isNamed />}
        </div>
      )}
      {project === undefined && answer !== undefined && <p className="text-muted-foreground">{answer}</p>}
    </div>
  );
}
