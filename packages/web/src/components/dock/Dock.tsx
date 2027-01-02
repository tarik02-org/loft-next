import type * as Project from "@loft/domain/Project";
import { Boundary, PartBoundary } from "@loft/ui/Boundary";
import { useIsHere, WhileHere } from "@loft/ui/here";
import { besideButtons } from "@loft/ui/titleBar";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import * as Effect from "effect/Effect";
import { DockviewReact, getPanelData } from "dockview-react";
import type { DockviewTheme, IDockviewHeaderActionsProps } from "dockview-react";
import * as Equal from "effect/Equal";
import * as Record from "effect/Record";
import { TriangleAlertIcon } from "lucide-react";
import { Activity, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";

import { allEnvironmentIds } from "@loft/client/equipment/ofThread";
import { useEnvironments, useOfThreads, useProjects } from "@loft/client/queries/lists";
import { connection, useIsAway } from "@loft/client/connection/connection";
import { showFolders } from "@loft/client/queries/lastLists";
import { knownNow, useSettingsFor } from "@loft/client/queries/together";
import { useSavedLayout } from "@loft/client/queries/projects";
import { useOpenShell } from "@loft/client/queries/terminals";
import { useFork } from "@loft/plugin/client/effects";
import { AddTab } from "#/components/addTab/AddTab.tsx";
import { DockCommands } from "#/components/commands/DockCommands.tsx";
import { HomeBeside } from "#/components/home/Home.tsx";
import { ProjectHead } from "#/components/dock/ProjectHead.tsx";
import { CornerButtons } from "#/components/dock/CornerButtons.tsx";
import { Maximize, OutOfSight } from "#/components/dock/OutOfSight.tsx";
import { ThreadsButton } from "#/components/phone/ThreadsButton.tsx";
import { TabOnPhone } from "#/components/phone/TabHead.tsx";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { PluginCompanions } from "#/components/plugins/PluginCompanions.tsx";
import { TabHeaderEnd } from "#/components/dock/tabHeader.tsx";
import { useSlidingTabs } from "#/components/dock/useSlidingTabs.ts";
import { closeMoved, showTerminal, showThread } from "#/dock/opening.ts";
import { useVisible } from "#/dock/panel.ts";
import { makeArrangement } from "#/dock/Arrangement.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { DockOutline } from "#/components/dock/DockOutline.tsx";
import { DockContext, inDock, ProjectContext, useProject, useProjectAlone } from "#/components/dock/DockContext.tsx";
import type { OfDock } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { holdTabs } from "#/components/dock/holdTabs.ts";
import { NotReadYet } from "#/components/frame/Away.tsx";
import { InDock } from "#/components/dock/InDock.tsx";
import { openTabMenu, TabFrame } from "#/components/dock/TabFrame.tsx";
import { tabNamed, TABS } from "#/components/dock/tabs.ts";
import { useAddress } from "#/components/dock/useAddress.ts";
import type { Addressed } from "#/components/dock/useAddress.ts";
import { useAwake } from "#/components/dock/useAwake.ts";
import { useClosedShells } from "#/components/dock/useClosedShells.ts";
import { useDockSize } from "#/components/dock/useDockSize.ts";
import { useKeptUntilClosed } from "#/components/dock/useKept.ts";
import { useMentionOfTab } from "#/components/dock/useMentionOfTab.ts";
import { useRoomInStrips } from "#/components/dock/useRoomInStrips.ts";
import { useSavedChanges } from "#/components/dock/useSavedChanges.ts";
import { TabMentionContext, tellDragged } from "#/dock/tabMentions.ts";
import { log } from "@loft/client/telemetry/log";
import { useBringOfProject } from "@loft/client/queries/broughtThreads";
import { useThreadTabs } from "#/components/dock/useThreadTabs.ts";
import { ProjectViews } from "@loft/client/views/provided";
import { useViewStore } from "@loft/client/views/ownedViews";

tellDragged(getPanelData);

const THEME: DockviewTheme = {
  name: "loft",
  className: "dockview-theme-light loft-dock",
  // The others make room for a tab that is dragged, and no line shows where it will go.
  tabAnimation: "smooth",
};

/** One that breaks leaves the others as they are. */
const inTab = ({ Panel, goesOn }: DockTab) =>
  inDock(function InThisTab(props: PanelProps) {
    const close = () => {
      props.api.close();
    };
    const isPhone = useIsPhone();
    const [isShown, isHere] = [useVisible(props.api), useIsHere()];
    const waking = useAwake(isShown, isHere || (goesOn && isShown));
    return waking === "new" ? null : (
      <Activity mode={waking === "awake" ? "visible" : "hidden"}>
        <TabOnPhone isPhone={isPhone} dock={props.dock} api={props.api}>
          <PartBoundary says="Something went wrong in this tab" actions={[{ name: "Close", onAct: close }]}>
            <Panel {...props} />
          </PartBoundary>
        </TabOnPhone>
      </Activity>
    );
  });

/** What the dock draws in each kind of tab. */
const PANELS = Record.map(TABS, inTab);

const NO_ENTRIES = () => [];

const Tab = inDock((props: TabProps) => {
  const { api, dock } = props;
  const Named = tabNamed(api.component)?.Tab;
  return Named === undefined ? null : (
    <Boundary
      instead={() => (
        <TabFrame
          api={api}
          dock={dock}
          title="Something went wrong in this tab"
          icon={<TriangleAlertIcon />}
          entries={NO_ENTRIES}
          // By hand: what belongs to it is only known from what cannot be read.
          onClose={() => {
            api.close();
          }}
        />
      )}
    >
      <Named {...props} />
    </Boundary>
  );
});

/** With all tabs closed, a thread can be started beside those there are. */
const Empty = inDock(function Empty({ dock }: { readonly dock: Arrangement }) {
  const project = useProjectAlone();
  const [id] = useState(() => crypto.randomUUID());
  return (
    <InDock dock={dock}>
      <div className="flex size-full flex-col overflow-y-auto overscroll-y-contain">
        {useIsPhone() ? (
          <header className="flex cramped:hidden h-(--strip-height) shrink-0 items-center ps-13">
            <ThreadsButton />
          </header>
        ) : (
          <div
            ref={besideButtons}
            className="h-(--strip-height) shrink-0 ps-(--room-start) pe-(--room-end) empty:hidden"
          >
            <ProjectHead dock={dock} group={undefined} />
          </div>
        )}
        <HomeBeside
          id={id}
          project={project}
          onStarted={(thread) =>
            Effect.sync(() => {
              showThread(dock, thread.id);
            })
          }
        />
      </div>
    </InDock>
  );
});

const StripEnd = inDock(({ dock, group }: IDockviewHeaderActionsProps & OfDock) =>
  // There is no strip on a phone, and each tab has what is at the end of it.
  useIsPhone() ? null : (
    <div className="flex h-full items-center pe-2">
      <OutOfSight dock={dock} group={group} />
      <Maximize dock={dock} group={group} />
      {/* Right of what comes and goes with other panels, so that it stays where it is. */}
      <TabHeaderEnd group={group} />
      <CornerButtons dock={dock} group={group} />
    </div>
  ),
);

const BeforeTabs = inDock(({ dock, group }: IDockviewHeaderActionsProps & OfDock) =>
  useIsPhone() ? null : (
    <InDock dock={dock} from={group.id}>
      <ProjectHead dock={dock} group={group} />
    </InDock>
  ),
);

const AddTabHere = inDock(({ dock, group }: IDockviewHeaderActionsProps & OfDock) => {
  const project = useProject();
  return (
    <InDock dock={dock} from={group.id}>
      <AddTab dock={dock} group={group} project={project} />
    </InDock>
  );
});

function restore(dock: Arrangement, layout: Project.Layout) {
  if (layout === null) {
    return;
  }
  try {
    dock.restore(layout);
  } catch (error) {
    log.warn("The saved layout could not be read", { error });
    dock.api.clear();
  }
}

/** A project's threads and terminals in tabs, arranged as they were left. Must be keyed by the project: `Docks` has one for each. */
export function Dock(props: Addressed) {
  const { layout, isSaid, error } = useSavedLayout(props.project.id);
  const isAway = useIsAway();
  const { store: views, isWhole } = useViewStore(props.project.id);
  const isAsked = useStore(connection, ({ isConnected }) => isConnected);
  const projectId = props.project.id;
  useFork(() => showFolders(projectId), [projectId]);
  if (error !== null) {
    // Not an empty dock, which would be saved over the layout.
    return <p className="m-auto text-sm text-error-foreground">Couldn't load the layout: {error.message}</p>;
  }
  if (layout === undefined && isAway) {
    return <NotReadYet what={props.threadId === undefined ? "project" : "thread"} />;
  }
  // Not before all is known, or it would be drawn as new and then jump.
  return layout === undefined || views === undefined ? (
    <DockOutline />
  ) : (
    <ProjectViews store={views}>
      <ArrangedDock {...props} layout={layout} isSaid={isSaid} />
      {/* A message that was begun is not there yet, and its field would be seen empty first. */}
      {!isWhole && isAsked && <span hidden data-coming="" />}
    </ProjectViews>
  );
}

function ArrangedDock({
  project: alone,
  threadId,
  draft,
  file,
  terminal,
  layout,
  isSaid,
}: Addressed & { readonly layout: Project.Layout; readonly isSaid: boolean }) {
  const environments = useEnvironments();
  const projects = useProjects();
  const environmentIds = useOfThreads((threads) => allEnvironmentIds(alone, { threads, projects, environments }));
  const project = { ...alone, environmentIds };
  const { panels } = useSettingsFor(project);
  const preferences = useRef(panels);
  useLayoutEffect(() => {
    preferences.current = panels;
  }, [panels]);
  const [dock, setDock] = useState<Arrangement>();
  const [isSeen, setIsSeen] = useState(false);
  useLayoutEffect(() => {
    if (dock === undefined || isSeen) {
      return undefined;
    }
    // Dockview has asked for the same frame before, and shows its tabs in it.
    const frame = window.requestAnimationFrame(() => {
      flushSync(() => {
        setIsSeen(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [dock, isSeen]);
  /** What it began with, or was arranged as since, here or elsewhere. */
  const arranged = useRef(layout);
  const isHere = useIsHere();
  useLayoutEffect(() => {
    if (dock === undefined || !isHere || arranged.current === layout) {
      return;
    }
    const isSame = Equal.equals(arranged.current, layout);
    arranged.current = layout;
    if (!isSame && layout !== null) {
      // Somebody has arranged it elsewhere, since this device had it.
      dock.rearrange(layout);
      closeMoved(dock, project.id, knownNow().threads);
      if (threadId !== undefined) {
        showThread(dock, threadId);
      }
    }
  }, [dock, layout, threadId, isHere, project.id]);
  useSavedChanges(dock, {
    projectId: project.id,
    isSaid,
    onSave: (saved) => {
      arranged.current = saved;
    },
  });
  const start = useStart();
  const openShell = useOpenShell(project.id);
  useAddress(dock, {
    project,
    threadId,
    draft,
    file,
    terminal,
    onOpenTerminal: (arrangement, environmentId) => {
      // Per-call onSuccess would only open the last tab if two sandboxes wake together.
      start(
        openShell.run({ environmentId }).pipe(
          Effect.map((opened) => {
            showTerminal(arrangement, opened);
          }),
          orTell("Couldn't open the terminal"),
        ),
      );
    },
  });
  const isBringing = useBringOfProject(project.id);
  useThreadTabs(isBringing ? undefined : dock, project.id, threadId);
  useClosedShells(dock, project.id);
  useKeptUntilClosed(dock);
  const mentionOfTab = useMentionOfTab(dock, project.id);
  const frame = useRef<HTMLDivElement>(null);
  useSlidingTabs(frame, dock !== undefined);
  const isPhone = useIsPhone();
  useLayoutEffect(() => {
    dock?.setNarrow(isPhone);
  }, [dock, isPhone]);
  useDockSize(frame, dock);
  useRoomInStrips(frame, dock);
  return (
    <ProjectContext value={project}>
      <TabMentionContext value={mentionOfTab}>
        {/* Its own stacking context keeps the dock's layers under the app's popups. Clipped, as a tab in the back may be
          laid out below the window, which would make the page scroll. */}
        <div
          ref={frame}
          data-phone={isPhone ? "" : undefined}
          className="relative isolate min-w-0 flex-1 overflow-clip"
          role="presentation"
          // Before dockview hears of it.
          onPointerDownCapture={({ button, target }) => {
            if (button === 0) {
              holdTabs(target);
            }
          }}
          onContextMenu={(event) => {
            if (openTabMenu(event.target)) {
              event.preventDefault();
            }
          }}
          onDoubleClick={({ target }) => {
            const strip = target instanceof Element ? target.closest(".dv-void-container") : null;
            const group = dock?.api.groups.find(({ element }) => strip !== null && element.contains(strip));
            if (dock !== undefined && group?.activePanel !== undefined && dock.maximizedIn(group) !== undefined) {
              dock.maximize(group.activePanel);
            }
          }}
        >
          <DockContext value={dock}>
            <DockviewReact
              theme={THEME}
              components={PANELS}
              defaultTabComponent={Tab}
              watermarkComponent={Empty}
              prefixHeaderActionsComponent={BeforeTabs}
              leftHeaderActionsComponent={AddTabHere}
              rightHeaderActionsComponent={StripEnd}
              // Keeps what is typed and where it is scrolled while another tab is in front.
              defaultRenderer="always"
              // They name a tab by its ID, as it has no title yet when it is opened.
              announcements={false}
              // It follows some frames late, and the text sways while the sidebar opens.
              disableAutoResizing
              onReady={({ api }) => {
                const made = makeArrangement(api, () => preferences.current?.value ?? {});
                restore(made, layout);
                closeMoved(made, project.id, knownNow().threads);
                setDock(made);
              }}
            />
          </DockContext>
          {!isSeen && (
            // It is empty until its tabs are made, which it does only once it is in the page, and are shown.
            <div className="absolute inset-0">
              <DockOutline />
            </div>
          )}
          {dock !== undefined && (
            <InDock dock={dock}>
              <WhileHere>
                <DockCommands dock={dock} project={project} onTabMenu={openTabMenu} />
                <PluginCompanions project={project} />
              </WhileHere>
            </InDock>
          )}
        </div>
      </TabMentionContext>
    </ProjectContext>
  );
}
