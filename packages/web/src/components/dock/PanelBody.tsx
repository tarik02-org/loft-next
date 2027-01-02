import type { IDockviewPanelProps } from "dockview-react";
import { Suspense, useMemo } from "react";
import type { ReactNode } from "react";

import { CodeOutline, ListOutline } from "@loft/ui/Outline";
import { InFrontContext, useIsHere } from "@loft/ui/here";

import { useProject } from "#/components/dock/DockContext.tsx";
import type { OfDock } from "#/components/dock/DockContext.tsx";
import { FileOpening } from "#/dock/fileOpening.tsx";
import { MentionOpening } from "#/components/dock/mentionOpening.tsx";
import { TabHereContext } from "@loft/plugin/host/clientContexts";
import { focusPanel, PanelContext, useVisible } from "#/dock/panel.ts";
import { ThreadOutline } from "#/components/thread/ThreadOutline.tsx";
import { TabViews } from "@loft/client/views/provided";

/** What a tab shows while its code is still on the way. */
const TabOutline = ({ component }: { readonly component: string }) => (
  <div className="flex size-full flex-col bg-background">
    {component === "thread" ? (
      <ThreadOutline />
    ) : component === "file" ? (
      <CodeOutline />
    ) : (
      component !== "terminal" && (
        <>
          {/* Over the files is the field that filters them: `FilesHead`. */}
          {component === "files" && <div className="wait h-9 shrink-0 border-b max-md:h-12" />}
          <ListOutline className="pt-2" />
        </>
      )
    )}
  </div>
);

export function PanelBody({ api, dock, children }: IDockviewPanelProps & OfDock & { readonly children: ReactNode }) {
  const panel = useMemo(() => ({ api, dock }), [api, dock]);
  const here = useMemo(
    () => ({
      isActive: () => dock.api.activePanel?.id === api.id,
      focus: () => {
        focusPanel(api);
      },
    }),
    [api, dock],
  );
  const { id: projectId } = useProject();
  return (
    <PanelContext value={panel}>
      <TabHereContext value={here}>
        <TabViews tab={api.id}>
          {/* Whoever writes in a tab works in it. */}
          <div
            role="presentation"
            className="contents"
            onInputCapture={() => {
              dock.keep(api.id);
            }}
          >
            <FileOpening dock={dock} projectId={projectId}>
              <MentionOpening dock={dock} projectId={projectId}>
                <InFrontContext value={useVisible(api)}>
                  <Suspense fallback={<TabOutline component={api.component} />}>{children}</Suspense>
                </InFrontContext>
              </MentionOpening>
            </FileOpening>
          </div>
        </TabViews>
      </TabHereContext>
    </PanelContext>
  );
}

/** Whether a tab is in sight, and neither behind another one nor in a project that was left. */
export const useShown = (api: IDockviewPanelProps["api"]): boolean => [useVisible(api), useIsHere()].every(Boolean);
