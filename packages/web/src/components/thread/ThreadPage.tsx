import { useStart } from "@loft/plugin/client/start";
import { withWords, wordsOf } from "@loft/client/equipment/ofThread";
import { useBringAround } from "@loft/client/queries/broughtThreads";
import { useAgents, useEnvironments, useOfThreads, useProjects, useThreadFamily } from "@loft/client/queries/lists";
import { useChosen } from "#/appearance/appearance.ts";
import { NotReadYet } from "#/components/frame/Away.tsx";
import type { EquipmentWord } from "@loft/domain/Equipment";
import { useSpeechModels } from "@loft/client/queries/models";
import { useThreadRequests } from "@loft/client/queries/requests";
import { useCompact } from "@loft/client/queries/threads";
import { useSettingsFor } from "@loft/client/queries/together";
import { useUsage } from "@loft/client/glance/useUsage";
import type { CallId } from "@loft/domain/CallId";
import type * as Project from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import { speechModelsIn } from "@loft/domain/speechModels";
import type { TerminalId } from "@loft/domain/Terminal";
import type * as Thread from "@loft/domain/Thread";
import { useViewRef, useViewSet } from "@loft/plugin/client/view";
import { useWanted } from "@loft/plugin/client/wanted";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { OpenMentionContext } from "@loft/ui/MentionChip";
import { foldAtOnce } from "@loft/ui/foldMotion";
import type { Toggles } from "@loft/ui/kept";
import { cn } from "@loft/ui/utils";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useContext, useLayoutEffect, useRef, useState } from "react";

import { CiteButton } from "#/components/cite/CiteButton.tsx";
import { useCiting } from "#/components/cite/useCiting.ts";
import { SkillCalls } from "#/components/editor/SkillCalls.tsx";
import { FindBar } from "@loft/ui/FindBar";
import { Glance } from "#/components/glance/Glance.tsx";
import { BESIDE_GLANCE, useGlance } from "#/components/glance/useGlance.ts";
import { Outline } from "#/components/outline/Outline.tsx";
import { ThumbContext } from "#/components/requests/ThumbContext.ts";
import { waitingIn } from "@loft/client/notices/asked";
import { SightContext, useSight } from "@loft/client/requests/inSight";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useOver } from "#/components/phone/useOver.ts";
import { AsksSigns } from "#/components/plugins/AsksElsewhere.tsx";
import { PluginsOfThread } from "#/components/plugins/PluginControls.tsx";
import { FIELD_ROOM } from "#/components/thread/fieldLook.ts";
import { ThreadComposer } from "#/components/thread/ThreadComposer.tsx";
import { ThreadViewCard } from "#/components/view/ThreadViewCard.tsx";
import { useViewing } from "#/components/view/useViewing.ts";
import { ViewContext } from "#/components/view/viewHere.ts";
import { ThreadOutline } from "#/components/thread/ThreadOutline.tsx";
import { useSeen } from "#/components/thread/useSeen.ts";
import { useThreadCommands } from "@loft/client/thread/useThreadCommands";
import { useThreadOpening } from "#/components/thread/useThreadOpening.ts";
import { useThreadRun } from "@loft/client/thread/useThreadRun";
import { useForwardMenu } from "#/components/timeline/ForwardMenu.tsx";
import { BackToSummary, VersionSwitch } from "#/components/timeline/MessageActions.tsx";
import { ThreadMedia } from "#/components/timeline/ThreadMedia.tsx";
import { START, Timeline } from "#/components/timeline/Timeline.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import type { TimelineActions } from "#/components/timeline/context.ts";
import { useFind } from "#/components/timeline/useFind.ts";
import { usePassageDialogs } from "#/components/timeline/usePassageDialogs.tsx";
import { useVersions } from "@loft/client/drafts/useVersions";
import { useOffered } from "@loft/client/choosing/useModelChoice";
import { ThreadIdContext } from "@loft/client/thread/longParts";
import { goToCall, openCommand } from "@loft/client/thread/openCommand";
import { useOpenThread } from "@loft/client/thread/OpenThreads";
import { useThreadView } from "@loft/client/thread/openThread";
import { commandsIn, leftIn } from "@loft/client/thread/running";
import { WaitsLine } from "#/components/waits/WaitsLine.tsx";
import { useIsAway, useIsUnsure } from "@loft/client/connection/connection";
import { betweenTurns, failureIn } from "@loft/client/timeline/failure";
import { useConversation } from "#/dock/panel.ts";
import { wantedThread } from "#/dock/wanted.ts";
import { VersionDialog } from "#/components/timeline/VersionDialog.tsx";
import { TOASTS } from "#/message/telling.ts";

const NO_REQUESTS: ReadonlyArray<Request> = [];

interface ThreadPageProps {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
}

/** Names that are on, as they are now: who asks when something is pressed need not be drawn again for each of them. */
function useStable(toggles: Toggles): Toggles {
  const latest = useRef(toggles);
  useLayoutEffect(() => {
    latest.current = toggles;
  });
  return {
    has: (name) => latest.current.has(name),
    toggle: (name) => {
      latest.current.toggle(name);
    },
  };
}

export function ThreadPage({ thread, project }: ThreadPageProps) {
  const environments = useEnvironments();
  const projects = useProjects();
  const words = useOfThreads((threads) => wordsOf(thread, { threads, projects, environments }));
  const asHere = withWords(project, words, environments);
  return (
    <SkillCalls at={asHere}>
      <Page thread={thread} project={asHere} words={words} />
    </SkillCalls>
  );
}

interface PageProps extends ThreadPageProps {
  /** What is said for the thread alone of what it works with, which `project` has in it. */
  readonly words: ReadonlyArray<EquipmentWord>;
}

function Page({ thread, project, words }: PageProps) {
  const openMention = useContext(OpenMentionContext);
  const beginsAt = useViewRef(START, Schema.Finite);
  const open = useOpenThread(thread.id, beginsAt.read());
  // Not what is live: that changes with each word, and only the timeline shows it.
  const said = useThreadView(open, (view) => view.state);
  const isKept = useThreadView(open, (view) => view.isKept === true);
  const isRunning = said === "running";
  // Whether it still works, only the server knows.
  const state = isKept && isRunning ? "idle" : said;
  const turns = useThreadView(open, (view) => view.turns);

  // Between turns, reserve a banner's error but leave one already in history where it was.
  const [inHistory, setInHistory] = useState<string>();
  const failure = failureIn(turns)?.row;
  const saidBelow =
    state === "failed" || (betweenTurns(thread, state, turns.at(-1)) && failure !== inHistory) ? failure : undefined;
  const visible = saidBelow === undefined ? failure : undefined;
  if (visible !== inHistory) {
    setInHistory(visible);
  }

  const isRead = useThreadView(open, ({ branchId }) => branchId !== undefined);
  const isAway = useIsAway();
  const isMissed = useThreadView(open, (view) => view.isMissed === true) && isAway;
  const isUnsure = useIsUnsure();
  const opening = useThreadOpening(open);
  const { isInSight } = useConversation();
  const start = useStart();
  const openTerminal = (callId: CallId) => {
    start(openCommand(thread.id, open.view.getState().turns, callId, opening.openTerminal));
  };
  /** Calls that the agent went on without. */
  const left = useThreadView(open, ({ live }) => leftIn(live), Equal.equals);
  const timeline = useRef<AnchoredScrollHandle>(null);
  const rows = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const glance = useGlance(page);
  const isPhone = useIsPhone();
  const kept = useViewSet("open");
  const field = useRef<HTMLDivElement>(null);
  const [viewSheet, setViewSheet] = useState<HTMLDivElement | null>(null);
  const under = useOver(page, field, viewSheet, isPhone);
  const compact = useCompact(thread.id);
  const known = useThreadRequests(thread.id);
  const requests = known ?? NO_REQUESTS;
  const { sightOf, report, lookAgain } = useSight();
  useSeen(thread, project, requests);
  useBringAround(thread.id);

  const { parent, startedBy, forkedFrom, subagents } = useThreadFamily(thread);
  const agents = useAgents();
  const settings = useSettingsFor(
    project,
    undefined,
    agents.find(({ id }) => id === thread.agent?.id),
  );
  const viewing = useViewing({
    project,
    resolved: settings.view,
    inputNow: () => {
      const { gaps, later, live } = open.view.getState();
      return { turns, gaps, later, live, running: isRunning, children: subagents, requests };
    },
    open: kept,
    root: rows,
    scroll: timeline,
  });
  const { answers } = useChosen();
  const look = { view: viewing.view, answers, now: viewing.now };
  // They stand in the same place.
  const leaveView = () => {
    viewing.setIsOpen(false);
    if (!glance.isOpen) {
      glance.toggle();
    }
  };
  /** Whose agent it works for. */
  const asker = parent ?? startedBy;
  const cameFrom = parent ?? forkedFrom;
  const hasUsage = turns.some(({ ordinal }) => ordinal > 0);
  const usage = useUsage({ thread, settings, turns: isRead ? turns : undefined, subagents });
  const working = state === "running" || (!isUnsure && subagents.some((subagent) => subagent.state === "running"));
  const { first, seen: asked, unseen: ofUnseen } = waitingIn({ requests, sightOf, subagents });
  const unseen = ofUnseen && {
    of: ofUnseen,
    goTo: () => {
      const card = rows.current?.querySelector(`[data-anchor="${CSS.escape(ofUnseen.first.id)}"]`);
      if (ofUnseen.count === 1 || card === null || card === undefined) {
        timeline.current?.toEnd();
      } else {
        timeline.current?.showTop(card);
      }
    },
  };
  const offered = useOffered(settings);
  const speechModels = speechModelsIn(settings, useSpeechModels());
  const run = useThreadRun({
    thread,
    isWorking: working,
    isCutOff:
      isRead &&
      (state === "failed" ||
        turns.at(-1)?.state === "failed" ||
        turns.at(-1)?.state === "stopped" ||
        thread.held !== undefined),
    offered,
  });
  useThreadCommands({
    stop: run.stop,
    goOn: run.goOn,
    usage,
    compact,
    cameFrom,
    opening,
    toggleView: () => {
      viewing.setIsOpen(!viewing.isOpen);
    },
    tell: TOASTS,
    isInSight,
  });
  const { changes, editing, asking, troubles } = useVersions({
    thread,
    open,
    working,
    isInSight,
    onOpenThread: opening.openThread,
    // Who looks at the versions of a message wants to see that, and not the end of what came of it.
    onChoose: () => timeline.current?.stay(),
  });
  // The agent was stopped before it had the message, so there is no row to go back from.
  const untaken = state === "running" ? undefined : changes.versions.get(undefined);
  const find = useFind({
    kept,
    threadId: thread.id,
    thread: open,
    turns,
    running: isRunning,
    subagents,
    requests,
    look,
    scroll: timeline,
    root: rows,
  });
  const led = useWanted(wantedThread, thread.id);
  const [isKnown, isAsked] = [known !== undefined, first !== undefined];
  useLayoutEffect(() => {
    if (led === undefined || !isRead || !isKnown) {
      return;
    }
    // Who follows a link to a place in it wants to see that.
    if (isAsked && find.goal === undefined) {
      timeline.current?.toEnd(true);
      // The line that leads there goes at once too, or all would go down by that.
      foldAtOnce();
      lookAgain();
    }
    wantedThread.done(thread.id, led);
  }, [led, isRead, isKnown, isAsked, find.goal, lookAgain, thread.id]);
  const { dialog: passageDialog, goOnWith, openMarked } = usePassageDialogs(thread, project);
  const { forward, menu: forwardMenu } = useForwardMenu(thread);
  const { cite, selected } = useCiting(thread.id, open, rows);
  const actions: TimelineActions = {
    open: useStable(find.open),
    hasEnvironments: project.environmentIds.length > 0,
    openTerminal,
    goToCall: (callId) => {
      goToCall(thread.id, open.view.getState().turns, callId);
    },
    openFiles: opening.openFiles,
    openChanges: opening.openChanges,
    openThread: opening.openThread,
    toEnd: () => timeline.current?.toEnd(),
    cite,
    selected,
    forward,
    goOnWith,
    openMarked,
    offered,
    speechModels,
    changes,
    asker,
  };

  /** From the card, which lies over what it leads to where there is no room beside the text. */
  const leaving =
    <Of extends ReadonlyArray<unknown>>(go: (...of: Of) => void) =>
    (...of: Of) => {
      glance.close();
      go(...of);
    };
  const beside = {
    usage,
    isUsageComing: hasUsage && !isAway,
    compact,
    commands: commandsIn(turns, left),
    openThread: leaving(opening.openThread),
    openContext: leaving(opening.openContext),
    openCommand: leaving(openTerminal),
    openShell: leaving((id: TerminalId) => {
      openMention?.({ kind: "terminal", id });
    }),
  };

  return (
    <div
      ref={page}
      className={cn(
        "relative flex size-full min-w-0 flex-col [container-type:size] has-data-waits-line:[--waits-line:--spacing(6)]",
        // Its head and the message field lie over it.
        isPhone && "[--over-top:var(--strip-height)] cramped:[--over-top:0px]",
        // It goes there with the card, but not while the window gets another size.
        glance.isMoving &&
          "**:data-beside-glance:transition-[padding] **:data-beside-glance:duration-(--fold-duration) **:data-beside-glance:ease-(--fold-ease) motion-reduce:**:data-beside-glance:transition-none",
        (viewing.isOpen ? glance.isViewBeside : glance.isBeside && glance.isOpen) && BESIDE_GLANCE,
      )}
    >
      <Glance
        state={viewing.isOpen ? { ...glance, isOpen: false, toggle: leaveView } : glance}
        thread={thread}
        project={project}
        about={beside}
        isBelowBar={find.bar !== undefined}
      />
      <ThreadViewCard
        viewing={viewing}
        isBeside={glance.isViewBeside}
        isBelowBar={find.bar !== undefined}
        sheet={setViewSheet}
      />
      <TimelineContext value={actions}>
        <SightContext value={{ report, asked: asked?.id, under, isOpening: () => !open.isUpToDate(), isKept }}>
          <ThreadIdContext value={thread.id}>
            {isRead ? (
              <ThumbContext value={isPhone}>
                <ViewContext value={viewing.here}>
                  <ThreadMedia>
                    <Timeline
                      thread={open}
                      turns={turns}
                      running={isRunning}
                      isStill={isKept || isUnsure}
                      ended={thread.endedCalls}
                      subagents={subagents}
                      requests={requests}
                      expanded={find.open.names}
                      look={look}
                      goal={find.goal}
                      saidBelow={saidBelow}
                      bar={find.bar === undefined ? null : <FindBar {...find.bar} />}
                      outline={<Outline thread={open} root={rows} />}
                      root={rows}
                      handle={timeline}
                      hasMissed={ofUnseen !== undefined}
                    />
                  </ThreadMedia>
                </ViewContext>
              </ThumbContext>
            ) : isMissed ? (
              <NotReadYet what="thread" />
            ) : (
              <ThreadOutline />
            )}
            <CiteButton root={rows} selected={selected} cite={cite} />
          </ThreadIdContext>
        </SightContext>
      </TimelineContext>
      <div
        ref={field}
        data-beside-glance=""
        className={cn(
          FIELD_ROOM,
          // The list of a sign lies over the conversation with all that lies over that.
          "group/field relative has-data-suggestions:z-40",
          isPhone && "absolute inset-x-0 bottom-0 z-20 bg-linear-to-t from-background from-60% to-transparent pt-4",
        )}
      >
        <div className="pointer-events-none absolute inset-x-0 bottom-full z-10 ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))]">
          <div className="mx-auto flex max-w-(--chat-content-max-width) gap-2 *:pointer-events-auto">
            <WaitsLine
              threadId={thread.id}
              state={state}
              isSeenBeside={glance.isOpen}
              silences={left}
              ways={{ openThread: opening.openThread, openCommand: openTerminal }}
            />
            {/* The row under the field is behind a button there. */}
            {isPhone && (
              <div className="ms-auto flex h-6 shrink-0 items-center rounded-md bg-background empty:hidden [&_button]:h-6 [&_button]:text-xs">
                <AsksSigns threadId={thread.id} />
              </div>
            )}
          </div>
        </div>
        <PluginsOfThread thread={thread} project={project} />
        <ThreadComposer
          unseen={unseen}
          thread={thread}
          project={project}
          words={words}
          state={state}
          turns={turns}
          usage={usage}
          settings={settings}
          offered={offered}
          run={run}
          editing={editing}
          troubles={troubles}
          untaken={
            untaken && {
              versions: untaken,
              leads: (
                <TimelineContext value={actions}>
                  {untaken.isWholeEmpty ? <BackToSummary versions={untaken} /> : <VersionSwitch versions={untaken} />}
                </TimelineContext>
              ),
            }
          }
          // Who writes wants to see the answer, wherever they were reading.
          onSend={() => timeline.current?.toEnd()}
        />
      </div>
      <VersionDialog asking={asking} />
      {passageDialog}
      {forwardMenu}
    </div>
  );
}
