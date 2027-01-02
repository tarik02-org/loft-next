import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { offerOf, useCommands } from "@loft/client/commands/offers";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { useDraftsForList, useHasThreadDraft } from "@loft/client/drafts/useThreadDrafts";
import { useUnfoldAncestors } from "@loft/client/finding/folds";
import { namingNow, NOT_ASKED } from "@loft/client/finding/renaming";
import { useOutOfTheWay } from "@loft/client/finding/outOfTheWay";
import { sidebarOrder, sidebarTree } from "@loft/client/projects/sidebarTree";
import { useHasNewer, useIsDeveloperMode } from "@loft/client/queries/updates";
import { needsPerson } from "@loft/client/timeline/awaited";
import { useShownZone } from "@loft/client/finding/shownZone";
import { homesIn } from "@loft/client/projects/homes";
import { pinsOf } from "@loft/client/projects/pins";
import { useOfThreads, useProjects, useRequests } from "@loft/client/queries/lists";
import { useOfWork } from "@loft/client/queries/together";
import { isAwaited } from "@loft/domain/Request";
import { usePreference } from "@loft/plugin/client/view";
import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Slides } from "@loft/ui/Slides";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { atStart } from "@loft/ui/titleBar";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Link, useParams, useRouter, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CircleCheckIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";

import { ALL_SETTINGS, SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { isConnections, stepsOutOfConnections } from "#/components/phone/wayBack.ts";
import { useSteps } from "#/components/frame/steps.ts";
import { DragArea, DropPlace, PinnedEntry, PinnedPlace, Section, usePins } from "#/components/sidebar/SidebarDrag.tsx";
import { DraftRow, useDraftHere } from "#/components/sidebar/DraftRows.tsx";
import { AppRows } from "#/components/sidebar/AppRows.tsx";
import { LABEL, NAV_ROW } from "#/components/sidebar/rowLook.ts";
import { BranchRows, DraftAt, OtherRows } from "#/components/sidebar/BranchRows.tsx";
import type { Navigation } from "#/components/sidebar/BranchRows.tsx";
import { DesktopRow, FoldButton } from "#/components/sidebar/rows.tsx";
import { useAtList } from "#/components/projects/keepPlaces.ts";
import { TourChip } from "#/components/onboarding/TourChip.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { SectionHead } from "#/components/sidebar/Section.tsx";
import { ZoneSwitch } from "#/components/zones/ZoneSwitch.tsx";

/** The sidebar, the button that hides it and brings it back, and the arrows. */
export function Sidebar({ slot }: { readonly slot: Ref<HTMLDivElement> }) {
  const router = useRouter();
  const contextual = useRouterState({ select: ({ location }) => isConnections(location.pathname) });
  const back = useRef<HTMLButtonElement>(null);
  const [folded, fold] = useState(false);
  const [hidden, hide] = usePreference("sidebar/is-hidden", Schema.Boolean, false);
  const { labelOf } = useShortcuts();
  const isHidden = contextual ? folded : hidden;
  /** Whether the thread that is written here has a row of its own by now. */
  const isBegun = useHasThreadDraft(useDraftHere());
  const aside = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const toggle = () => {
    if (contextual) {
      fold(!folded);
    } else {
      hide(!hidden);
    }
  };
  useCommands({ "sidebar.toggle": toggle }, { standings: () => ({ "sidebar.toggle": { isChecked: !isHidden } }) });
  useLayoutEffect(() => {
    if (contextual) {
      back.current?.focus({ preventScroll: true });
      const corner = button.current;
      return () => {
        corner?.focus({ preventScroll: true });
        fold(false);
      };
    }
    return undefined;
  }, [contextual]);
  useLayoutEffect(() => {
    // Whoever was in it is then at the button that brings it back.
    if (isHidden && aside.current?.contains(document.activeElement) === true) {
      button.current?.focus();
    }
  }, [isHidden]);
  const hasNewer = useHasNewer();
  const isDeveloperMode = useIsDeveloperMode();

  return (
    <>
      <Corner ref={button} isHidden={isHidden} onToggle={toggle} />
      <aside
        ref={aside}
        data-app-sidebar=""
        className={cn(
          "grid grid-rows-1 shrink-0 overflow-hidden border-sidebar-border bg-sidebar text-sidebar-foreground duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none",
          // It is there until it has gone, and out of reach from then on. As it comes, it is there at once.
          isHidden ? "invisible w-0 transition-[width,visibility]" : "w-(--sidebar-width) border-e transition-[width]",
        )}
      >
        {contextual && (
          <div className="col-start-1 row-start-1 flex h-full w-(--sidebar-width) flex-col transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none">
            <SectionHead
              ref={back}
              onBack={() => {
                const steps = stepsOutOfConnections();
                if (steps !== undefined) {
                  router.history.go(steps);
                } else {
                  router.history.push("/");
                }
              }}
              onSearch={() => {
                offerOf("search.open", false)?.run();
              }}
            />
            <div className="flex min-h-0 flex-1 flex-col" ref={slot} />
            <TourChip className="m-2 shrink-0" />
          </div>
        )}
        {/* As wide as it is when open, so nothing in it moves with its border. */}
        <div
          ref={SPOTS.threads.ref}
          inert={contextual}
          className={cn(
            "col-start-1 row-start-1 flex h-full w-(--sidebar-width) flex-col transition-opacity duration-150 motion-reduce:transition-none",
            contextual && "invisible opacity-0",
          )}
        >
          {/* Beside what lies over it in the first corner. */}
          <div className="flex h-(--strip-height) shrink-0 items-center ps-[calc(var(--title-bar-start,0px)+var(--corner-start)+--spacing(20))] pe-1.5">
            <div className="@container flex min-w-0 flex-1">
              <ZoneSwitch anchor={isHidden || contextual ? button : undefined} />
            </div>
          </div>
          <div ref={pages} className="max-h-3/5 shrink-0 space-y-0.5 overflow-y-auto px-2">
            <Tip says={withKeys("New", labelOf("thread.new"))} side="right">
              <Link to="/" activeOptions={{ exact: true, includeSearch: isBegun }} className={NAV_ROW}>
                <PlusIcon className="size-4.5 shrink-0" />
                <span className={LABEL}>New</span>
              </Link>
            </Tip>
            <Tip says={withKeys("Search", labelOf("search.open"))} side="right">
              <button
                ref={SPOTS.search.ref}
                type="button"
                className={NAV_ROW}
                onClick={() => {
                  offerOf("search.open", false)?.run();
                }}
              >
                <SearchIcon className="size-4.5 shrink-0" />
                <span className={LABEL}>Search</span>
              </button>
            </Tip>
            <AppRows within={pages} />
          </div>
          <Projects />
          <div className="space-y-1.5 p-2">
            {!contextual && <TourChip />}
            <SettingsLink
              ref={SPOTS.settings.ref}
              section={ALL_SETTINGS}
              title={withKeys("Settings", labelOf("settings.open"))}
              className={NAV_ROW}
            >
              <SettingsIcon className="size-4.5 shrink-0" />
              <span className={LABEL}>Settings</span>
              {(isDeveloperMode || hasNewer) && (
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  {isDeveloperMode && (
                    <span className="bg-warning/15 px-1.5 text-2xs font-semibold text-warning-foreground">
                      Developer
                    </span>
                  )}
                  {hasNewer && (
                    <span
                      role="img"
                      aria-label="Updates are available"
                      className="size-2 shrink-0 rounded-full bg-primary"
                    />
                  )}
                </span>
              )}
            </SettingsLink>
          </div>
        </div>
      </aside>
    </>
  );
}

interface CornerProps {
  readonly ref: Ref<HTMLButtonElement>;
  readonly isHidden: boolean;
  readonly onToggle: () => void;
}

/**
 * What has one place on the screen, on every page and after the buttons of a window: over the head of the sidebar, which
 * comes and goes under it, and then before the first tab of whichever strip is there, or before the title. These keep
 * clear of it.
 */
function Corner({ ref, isHidden, onToggle }: CornerProps) {
  const requests = useRequests();
  const { threadId } = useParams({ strict: false });
  const { labelOf } = useShortcuts();
  // Whoever looks at the thread sees the question itself.
  const isTyped = useOfThreads((threads) => threads.some((thread) => thread.id !== threadId && needsPerson(thread)));
  const isAsked = isTyped || requests.some((request) => request.threadId !== threadId && isAwaited(request));
  const { back, forward } = useSteps();
  useCommands({ "page.back": back, "page.forward": forward });
  const label = isHidden ? "Show the sidebar" : "Hide the sidebar";
  return (
    <div
      ref={atStart}
      // What it does not cover is still of the strip.
      className="pointer-events-none fixed start-[calc(var(--title-bar-start,0px)+var(--corner-start))] top-(--safe-top) z-10 flex h-(--strip-height) items-center pe-1.5"
    >
      <Button
        ref={ref}
        size="icon-xs"
        variant="ghost-muted"
        aria-label={isHidden && isAsked ? `${label}. An agent needs you` : label}
        aria-expanded={!isHidden}
        title={withKeys(label, labelOf("sidebar.toggle"))}
        className="pointer-events-auto relative"
        onClick={onToggle}
      >
        <PanelLeftIcon />
        {isHidden && isAsked && <ButtonDot tone="asks" />}
      </Button>
      {(
        [
          { name: "Back", command: "page.back", go: back, Icon: ArrowLeftIcon },
          { name: "Forward", command: "page.forward", go: forward, Icon: ArrowRightIcon },
        ] as const
      ).map(({ name, command, go, Icon }) => (
        <Button
          key={name}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={name}
          title={withKeys(name, labelOf(command))}
          disabled={go === undefined}
          className="pointer-events-auto"
          onClick={go}
        >
          <Icon />
        </Button>
      ))}
    </div>
  );
}

function Projects() {
  const now = useNow();
  const list = useRef<HTMLElement>(null);
  const atList = useAtList();
  const projects = useProjects();
  const pins = usePins(pinsOf(projects));
  const { shown } = pins;
  const draftHere = useDraftHere();
  const { threadId, projectId } = useParams({ strict: false });
  useEffect(() => {
    // Who goes elsewhere leaves the name as it is.
    namingNow.setState((asked) => (asked.at === threadId ? asked : NOT_ASKED));
  }, [threadId]);

  const at = useMemo(
    () => (draftHere === undefined ? { threadId, projectId } : { projectId }),
    [draftHere, threadId, projectId],
  );
  const zone = useShownZone();
  const { begun, atTheTop, draftsAt } = useDraftsForList(projects, draftHere);
  const tree = useMemo(() => sidebarTree(zone, shown, begun, now), [zone, shown, begun, now]);
  const { outline, activeId, ancestors } = useOfWork((lists) => sidebarOrder(tree(lists), at));
  const activeAncestors = useMemo(() => new Set(ancestors), [ancestors]);
  const unfoldAncestors = useUnfoldAncestors();
  const previousActive = useRef(activeId);
  useEffect(() => {
    if (activeId !== undefined && activeId !== previousActive.current) {
      unfoldAncestors(activeAncestors);
    }
    previousActive.current = activeId;
  }, [activeId, activeAncestors, unfoldAncestors]);

  const navigation = useMemo<Navigation>(
    () => ({
      surface: "desktop",
      now,
      at,
      activeAncestors,
      shownZone: zone?.id,
      draftsAt,
      Row: DesktopRow,
      DraftRow,
      FoldRow: FoldButton,
    }),
    [now, at, activeAncestors, zone, draftsAt],
  );
  const { pinned, active } = outline;
  const { snoozed, settled } = useOfWork((lists) => {
    const sections = tree(lists);
    return { snoozed: sections.snoozed, settled: sections.settled };
  });
  const folds = useOutOfTheWay(settled);

  const view: ReadonlyArray<MenuEntry> = [
    {
      label: folds.settledOpen ? "Hide settled" : "Show settled",
      icon: CircleCheckIcon,
      onSelect: folds.toggleSettled,
    },
  ];
  return (
    <DragArea {...pins} list={list} inSight={pinned.map(({ project }) => project.id)}>
      <ContextMenu
        entries={() => view}
        render={
          <nav
            ref={list}
            aria-label="Projects"
            {...atList}
            className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-4 [overflow-anchor:none]"
          />
        }
      >
        <Slides list={list} homesOf={homesIn(outline)}>
          <PinnedPlace ids={pinned.map(({ project }) => project.id)}>
            <OpenRows tree={tree} list={navigation} section="pinned" />
          </PinnedPlace>
          <DropPlace id="threads">
            <Section title="Open">
              {atTheTop.map((id) => (
                <DraftAt key={id} id={id} list={navigation} />
              ))}
              {active.length + atTheTop.length === 0 && (
                <p className="px-2.5 py-1 text-xs text-sidebar-muted-foreground">Nothing open</p>
              )}
              <OpenRows tree={tree} list={navigation} section="active" />
            </Section>
          </DropPlace>
          <OtherRows list={navigation} snoozed={snoozed} settled={settled} folds={folds} />
        </Slides>
      </ContextMenu>
    </DragArea>
  );
}

interface OpenRowsProps {
  readonly tree: ReturnType<typeof sidebarTree>;
  readonly list: Navigation;
  readonly section: "active" | "pinned";
}

function OpenRows({ tree, list, section }: OpenRowsProps) {
  const branches = useOfWork((lists) => tree(lists)[section]);
  return branches.map((branch) =>
    section === "active" ? (
      <BranchRows key={branch.project.id} branch={branch} list={list} />
    ) : (
      <PinnedEntry key={branch.project.id} id={branch.project.id}>
        <BranchRows branch={branch} list={list} isApart />
      </PinnedEntry>
    ),
  );
}
