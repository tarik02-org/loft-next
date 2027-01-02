import { useThreadDraft } from "@loft/client/drafts/useThreadDrafts";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { SquarePenIcon } from "lucide-react";
import { useState } from "react";

import { HomeBeside } from "#/components/home/Home.tsx";
import { showThread } from "#/dock/opening.ts";
import { decodeDraftTab } from "@loft/client/tabs/tabParams";
import type { DraftTab } from "@loft/client/tabs/tabParams";
import { useProjectAlone } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody } from "#/components/dock/PanelBody.tsx";

function DraftPanel(props: PanelProps) {
  const project = useProjectAlone();
  const navigate = useNavigate();
  const [fresh] = useState(() => crypto.randomUUID());
  const { draftId } = decodeDraftTab(props.params);
  const id = draftId ?? fresh;
  return (
    <PanelBody {...props}>
      <InDock dock={props.dock}>
        <div className="flex size-full overflow-y-auto overscroll-y-contain">
          <HomeBeside
            key={id}
            id={id}
            project={project}
            onBegun={() => {
              if (draftId !== id) {
                props.api.updateParameters({ draftId: id } satisfies typeof DraftTab.Type);
                if (props.api.isActive) {
                  const to = { to: "/projects/$projectId", params: { projectId: project.id } } as const;
                  void navigate({ ...to, search: { draft: id }, replace: true });
                }
              }
            }}
            onStarted={(thread) =>
              Effect.sync(() => {
                showThread(props.dock, thread.id);
                props.api.close();
              })
            }
          />
        </div>
      </InDock>
    </PanelBody>
  );
}

function DraftTitle(props: TabProps) {
  const { draftId } = decodeDraftTab(props.params);
  const title = useThreadDraft(draftId)?.title ?? "";
  return <OwnTab {...props} title={title === "" ? "New thread" : title} icon={<SquarePenIcon />} />;
}

export const DRAFT: DockTab = { Panel: DraftPanel, Tab: DraftTitle, goesOn: true, mention: undefined };
