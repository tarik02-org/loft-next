import { useFork } from "@loft/plugin/client/effects";
import { SignInEnd } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { AgentId } from "@loft/domain/AgentId";
import { EnvironmentId } from "@loft/domain/Environment";
import { McpSignInEnd } from "@loft/domain/McpServer";
import { ThreadId } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { byItself, makeRunning } from "@loft/utils/byItself";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
  Navigate,
  Outlet,
  RouterProvider,
  retainSearchParams,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Suspense, useEffect, useLayoutEffect } from "react";
import type { ReactNode } from "react";

import { threadNow, useThread } from "@loft/client/queries/broughtThreads";
import { useAllLists, useProjects } from "@loft/client/queries/lists";
import { followChanges } from "@loft/client/queries/followChanges";
import { queryClient } from "@loft/client/connection/client";
import { keepLists, openFromLast } from "@loft/client/queries/lastLists";
import { knownNow } from "@loft/client/queries/together";
import { dialogLater, DialogPresence, UnsavedAsked } from "@loft/ui/dialogs";
import { later, loadParts } from "@loft/ui/later";
import { Waiting } from "@loft/ui/Waiting";
import { showFailure, Toasts } from "@loft/ui/toasts";
import { bringDock, Docks } from "#/components/dock/Docks.tsx";
import { ProjectDialogs } from "#/components/projects/ProjectDialogs.tsx";
import { CommandsRunning } from "#/components/commands/CommandsRunning.tsx";
import { AwayNote, UpdatedNote } from "#/components/frame/Away.tsx";
import { Connecting } from "#/components/frame/Connecting.tsx";
import { LinkMenu } from "@loft/ui/LinkMenu";
import { NotificationsFollowed } from "#/components/frame/NotificationsFollowed.tsx";
import { UnsentGoing } from "#/components/frame/UnsentGoing.tsx";
import { Missing, PageTrouble } from "#/components/frame/PageTrouble.tsx";
import { MissingPlace } from "#/components/projects/MissingPlace.tsx";
import { isProgramPage, ProgramPage } from "#/components/programs/ProgramPage.tsx";
import { KeptTabs } from "#/components/plugins/KeptTabs.tsx";
import { AppCompanions } from "#/components/plugins/PluginCompanions.tsx";
import { PluginsRunning } from "#/components/plugins/PluginsRunning.tsx";
import { AgentToCome } from "#/components/agents/AgentToCome.tsx";
import { SettingsToCome } from "#/components/settings/SettingsToCome.tsx";
import { Frame } from "#/components/frame/Frame.tsx";
import { Onboarding } from "#/components/onboarding/Onboarding.tsx";
import { PageOutline } from "#/components/frame/PageOutline.tsx";
import { OPENED } from "#/components/frame/listed.ts";
import { ListOrOne, OpenedOver } from "#/components/frame/overList.tsx";
import { toSettings } from "#/components/frame/SettingsLink.tsx";
import { followSteps } from "#/components/frame/steps.ts";
import { SwipeArrows } from "#/components/frame/SwipeArrows.tsx";
import { followZone } from "#/components/zones/shownZone.ts";
import { AppearanceFollowed } from "#/appearance/appearance.ts";
import { AppearanceCommands } from "#/components/settings/appearance/AppearanceCommands.tsx";
import { SignInBeside } from "#/components/frame/SignInBeside.tsx";
import { isPhoneNow, useIsPhone } from "@loft/ui/useIsPhone";
import { drawPage } from "#/components/phone/turning.ts";
import { followWayBack, isOpenedOver, makeHistory, THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { watchActing } from "#/host/acting.ts";
import { host } from "#/host/here.ts";
import { TextMenu } from "#/components/frame/TextMenu.tsx";
import { SignInEnded } from "#/components/frame/SignInEnded.tsx";
import { comeBackTo } from "@loft/client/connection/signingIn";
import { isWayBack } from "@loft/domain/wayBack";
import { followGone, retainKeptThreads } from "@loft/client/auth/gone";
import { OpenThreads } from "@loft/client/thread/OpenThreads";
import { uploadsHere } from "@loft/client/message/uploads";
import { unsavedHere } from "@loft/client/unsaved/unsaved";
import { UnsavedContext } from "@loft/ui/unsaved";
import { WaysHeld } from "#/components/frame/WaysHeld.tsx";
import { docks } from "#/dock/docks.ts";
import type { DockAddress } from "#/dock/docks.ts";
import { followPointing } from "#/dock/lookAhead.ts";
import { followPresses } from "#/dock/press.ts";
import { copyPictureHere, keepSelectionsIn, selectAllHere } from "#/dock/selectingIn.ts";
import { placeIn } from "@loft/client/thread/references";
import { showReference } from "@loft/client/thread/showReference";
import { keeping } from "@loft/client/connection/lastRead";
import { sendTelemetry } from "@loft/client/connection/sendTelemetry";
import { watchPage } from "#/telemetry/watchPage.ts";
import { lookForNewer } from "#/connection/upgrade.ts";
import { useIsAway } from "@loft/plugin/client/known";
import { FailuresContext } from "@loft/plugin/host/failures";
import { Services } from "@loft/plugin/host/services";
import { Teller } from "@loft/plugin/host/Teller";
import { makeTeller } from "#/message/TellerLive.ts";
import { isLineGood } from "@loft/ui/line";
import { keepParts } from "#/connection/worker.ts";
import { PersonViews } from "@loft/client/views/provided";
import { isPlanUp } from "#/start/endPlan.ts";

if (/^\/(threads|projects)\//.test(window.location.pathname)) {
  // It is certain already, and the lists are not here yet.
  bringDock();
}
/** With the editor and what a message is drawn with, of which a phone's list of threads needs nothing. */
const loadHome = () => import("#/components/home/Home.tsx").then((part) => part.Home);
const Home = later(loadHome);
if (!isPhoneNow() && window.location.pathname === "/") {
  void loadHome().catch(() => undefined);
}
const loadThreads = () => import("#/components/phone/ThreadsPage.tsx").then((part) => part.ThreadsPage);
const ThreadsPage = later(loadThreads);
if (isPhoneNow() && /^\/(threads)?$/.test(window.location.pathname)) {
  void loadThreads().catch(() => undefined);
}
const loadSettings = () => import("#/components/settings/Settings.tsx").then((part) => part.SettingsModal);
const SettingsModal = dialogLater(loadSettings, <SettingsToCome />);
if (new URLSearchParams(window.location.search).has("settings")) {
  // As where a sign-in leads back to: the page below would be there alone for a moment.
  void loadSettings().catch(() => undefined);
}
const ProjectsPage = later(() => import("#/components/projects/ProjectsPage.tsx").then((part) => part.ProjectsPage));
const ProjectModal = dialogLater(
  () => import("#/components/projects/ProjectModal.tsx").then((part) => part.ProjectModal),
  <SettingsToCome />,
);
const TabPage = later(() => import("#/components/plugins/TabPage.tsx").then((part) => part.TabPage));
const SandboxesPage = later(() => import("#/components/settings/pagesOfApp.tsx").then((part) => part.SandboxesPage));
const SandboxTerminalPage = later(() =>
  import("#/components/environments/SandboxTerminalPage.tsx").then((part) => part.SandboxTerminalPage),
);
const AgentsPage = later(() => import("#/components/settings/pagesOfApp.tsx").then((part) => part.AgentsPage));
const loadAgent = () => import("#/components/agents/AgentView.tsx").then((part) => part.AgentView);
const AgentView = later(loadAgent);
const AgentDialog = dialogLater(loadAgent, <AgentToCome />);
const EnvironmentsPage = later(() =>
  import("#/components/settings/pagesOfApp.tsx").then((part) => part.EnvironmentsPage),
);
const ConnectionsPage = later(() =>
  import("#/components/connections/ConnectionsPage.tsx").then((part) => part.ConnectionsPage),
);

const PluginPage = later(() => import("#/components/settings/pagesOfApp.tsx").then((part) => part.PluginPage));

const RootSearch = Schema.Struct({
  settings: Schema.optional(Schema.String),
  projectSettings: Schema.optional(ProjectId),
  projectPage: Schema.optional(Schema.String),
  /** What is to be shown on that page, by its key. */
  row: Schema.optional(Schema.String),
  /** The zone whose settings they are, by its ID; none for those that hold everywhere. */
  place: Schema.optional(Schema.String),
  /** How signing in to the MCP server named by row went. */
  signIn: Schema.optional(McpSignInEnd),
  /** How signing in to a service went, and which connection it was for. */
  signedIn: Schema.optional(SignInEnd),
  connection: Schema.optional(CredentialRef),
  ...OPENED,
});
const isAgentId = Schema.is(AgentId);
const decodeRootSearch = Schema.decodeUnknownSync(RootSearch);

const root = createRootRouteWithContext<{ readonly makeReady: MakeReady }>()({
  // Settings open over any page, which stays as it is under them.
  validateSearch: (search) => decodeRootSearch(search),
  search: { middlewares: [retainSearchParams<typeof RootSearch.Type>(["settings"])] },
  component: () => (
    <PersonViews fallback={<Connecting />}>
      <Suspense fallback={<Connecting />}>
        <ListsHeld>
          <PluginsRunning>
            <CommandsRunning>
              <ProjectDialogs>
                <Frame>
                  <Outlet />
                  <Docks />
                </Frame>
                <KeptTabs />
              </ProjectDialogs>
              <OpenedOver kind="agent">
                {({ id, onClose }) => (isAgentId(id) ? <AgentDialog key={id} id={id} onClose={onClose} /> : undefined)}
              </OpenedOver>
              <SettingsOverPage />
              <Onboarding />
              <WaysHeld />
              <UnsavedAsked />
              <SignInBeside />
              <LinksFollowed />
              <ZoneFollowed />
              <NotificationsFollowed />
              <UnsentGoing />
              <LinkMenu />
              <TextMenu />
              <AwayNote />
              <UpdatedNote />
              {host.swipesHistory && <SwipeArrows />}
              <Toasts />
              <SignInEnded />
              <PartsLoaded />
              <AppearanceCommands />
              <AppCompanions />
            </CommandsRunning>
          </PluginsRunning>
        </ListsHeld>
      </Suspense>
    </PersonViews>
  ),
  errorComponent: (broken) => <PageTrouble isPage {...broken} />,
});

/** Has all lists of the app before anything of it is drawn, and for as long as it is open. */
function ListsHeld({ children }: { readonly children: ReactNode }) {
  useAllLists();
  return children;
}

/** How long the first screen has the connection to itself at least. */
const AHEAD_AFTER = "2 seconds";
/** Until nothing is on its way any more that somebody waits for. */
const atRest = Effect.sync(() => !isPlanUp() && queryClient.isFetching() === 0).pipe(
  Effect.repeat({ until: (isAtRest) => isAtRest, schedule: Schedule.spaced("1 second") }),
);

/** Loads what may be wanted next once the page is there. On a line that is slow or paid for, it comes when it is wanted. */
function PartsLoaded() {
  useFork(
    () =>
      isLineGood()
        ? Effect.sleep(AHEAD_AFTER).pipe(Effect.andThen(atRest), Effect.andThen(loadParts), Effect.andThen(keepParts))
        : undefined,
    [],
  );
  return null;
}

/** Goes where links lead that were opened outside of the app. */
function LinksFollowed() {
  useEffect(
    () =>
      host.followLinks((path) => {
        if (!isWayBack(path)) {
          router.history.push(path);
        } else if (!comeBackTo(`${window.location.origin}${path}`)) {
          // Nobody waits for it here any more, and the person has signed in all the same.
          window.location.assign(path);
        }
      }),
    [],
  );
  return null;
}

/** Has the window show the zone of what somebody comes to. */
function ZoneFollowed() {
  useEffect(() => followZone(router.history), []);
  return null;
}

function SettingsOverPage() {
  const { settings, place, row, projectSettings, projectPage } = root.useSearch();
  const navigate = useNavigate();
  const projects = useProjects();
  const selected = settings === undefined ? projects.find(({ id }) => id === projectSettings) : undefined;
  const close = () => {
    if ((!isPhoneNow() || selected !== undefined) && isOpenedOver()) {
      router.history.back();
      return;
    }
    void navigate({
      to: ".",
      search: (search) => ({
        ...search,
        ...toSettings(undefined),
      }),
      // Or the way back would lead into them again.
      replace: selected !== undefined || !isPhoneNow(),
    });
  };
  return (
    <>
      <DialogPresence>
        {selected === undefined ? undefined : (
          <ProjectModal key={selected.id} project={selected} section={projectPage} row={row} onClose={close} />
        )}
      </DialogPresence>
      <DialogPresence>
        {settings === undefined ? undefined : (
          <SettingsModal section={settings} row={row} place={place} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}

const decodeHomeSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    project: Schema.optional(ProjectId),
    newProject: Schema.optional(Schema.Boolean),
    /** The draft of the thread, by its ID, also before there is anything in it. */
    draft: Schema.optional(Schema.String),
  }),
);

/** Whether the app was opened without going anywhere: on a phone that is to the threads, and else to a new one. */
let isBeginning = window.location.pathname === "/" && window.location.search === "";

/** So long, at most, somebody stays on the page that started a thread until that is drawn: they see what they sent there. */
const LONGEST_START = "3 seconds";

const isAtDraft = (draft: string): boolean => {
  const { pathname, search } = router.latestLocation;
  return pathname === "/" && decodeHomeSearch(search).draft === draft;
};

const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: (search) => decodeHomeSearch(search),
  // Whoever comes for a new thread gets one of their own, however soon after the last one: its draft is in the address
  // before anything is drawn.
  beforeLoad: ({ search }) => {
    if (isBeginning) {
      isBeginning = false;
      if (isPhoneNow()) {
        throw redirect({ to: THREADS_PAGE, replace: true });
      }
    }
    if (search.draft === undefined) {
      throw redirect({ to: "/", search: { ...search, draft: crypto.randomUUID() }, replace: true });
    }
  },
  component: function HomeRoute() {
    const navigate = home.useNavigate();
    const { project, draft, newProject } = home.useSearch();
    return draft === undefined ? null : (
      <Home
        key={draft}
        id={draft}
        parentId={project}
        isNewProject={newProject === true}
        onStarted={Effect.fnUntraced(function* ({ id, projectId }, onOpen) {
          // Whoever has gone elsewhere meanwhile stays there.
          if (!isAtDraft(draft)) {
            return;
          }
          const comes = docks.comes({ projectId, threadId: id, draft: false, file: undefined });
          if (comes !== undefined) {
            yield* Effect.timeoutOption(
              Effect.promise(() => comes),
              LONGEST_START,
            );
          }
          if (isAtDraft(draft)) {
            onOpen();
            // Where it was begun there is nothing any more.
            yield* Effect.promise(() =>
              navigate({ to: "/threads/$threadId", params: { threadId: id }, replace: !isPhoneNow() }),
            );
          }
        })}
      />
    );
  },
});

const threadsPage = createRoute({
  getParentRoute: () => root,
  path: THREADS_PAGE,
  // Where there is room they are beside every page.
  component: () => (useIsPhone() ? <ThreadsPage /> : <Navigate to="/" replace />),
});

const environments = createRoute({
  getParentRoute: () => root,
  path: "/environments",
  component: EnvironmentsPage,
});
const decodeConnectionsSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    section: Schema.optional(Schema.String),
    bot: Schema.optional(Schema.String),
  }),
);
const connections = createRoute({
  getParentRoute: () => root,
  path: "/connections",
  validateSearch: (search) => decodeConnectionsSearch(search),
  component: function ConnectionsRoute() {
    const { section, bot } = connections.useSearch();
    return <ConnectionsPage section={section} bot={bot} />;
  },
});
const sandboxes = createRoute({
  getParentRoute: () => root,
  path: "/sandboxes",
  component: SandboxesPage,
});
const agents = createRoute({
  getParentRoute: () => root,
  path: "/agents",
  component: () => (
    <ListOrOne kind="agent" list={<AgentsPage />}>
      {({ id, ...opened }) => (isAgentId(id) ? <AgentView key={id} id={id} {...opened} /> : undefined)}
    </ListOrOne>
  ),
});
const agent = createRoute({ getParentRoute: () => agents, path: "/$agent" });
const decodeEnvironmentParams = Schema.decodeUnknownSync(Schema.Struct({ environmentId: EnvironmentId }));
const sandboxTerminal = createRoute({
  getParentRoute: () => root,
  path: "/sandboxes/$environmentId/terminal",
  component: function SandboxTerminalRoute() {
    const { environmentId } = decodeEnvironmentParams(useParams({ strict: false }));
    return <SandboxTerminalPage key={environmentId} environmentId={environmentId} />;
  },
});
const decodeParams = Schema.decodeUnknownSync(
  Schema.Struct({ projectId: Schema.optionalKey(ProjectId), threadId: Schema.optionalKey(ThreadId) }),
);
const decodeSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    /** A new thread, or one that was begun, by its ID. */
    draft: Schema.optional(Schema.Union([Schema.Boolean, Schema.String])),
    /** A place in the thread that a link leads to, as `linkTo` writes it. */
    at: Schema.optional(Schema.String),
    /** A file of the project, as `fileId` writes it after the project. */
    file: Schema.optional(Schema.String),
    /** An environment to open a terminal tab for in this project. */
    terminal: Schema.optional(EnvironmentId),
  }),
);

/** Shows the place that a link leads to, once: the address is then that of the thread again. */
function useLinkedPlace(threadId: ThreadId | undefined, at: string | undefined) {
  const navigate = useNavigate();
  useFork(() => {
    const place = threadId === undefined || at === undefined ? undefined : placeIn(threadId, at);
    return (
      place &&
      showReference(place, (id) => {
        void navigate({ to: "/threads/$threadId", params: { threadId: id }, replace: true });
      })
    );
  }, [threadId, at, navigate]);
}

/** So long what is there stays until the next one can be drawn. After that, the outline of that is shown. */
const LONGEST_WAIT = 100;
type MakeReady = (
  address: Omit<DockAddress, "projectId"> & { readonly projectId: ProjectId | undefined },
) => Promise<unknown> | undefined;
/** Has a project and its thread made beside what is there, which stays for as long as this waits. */
const makingReady = Effect.fnUntraced(function* (threads: OpenThreads["Service"]) {
  const run = yield* makeRunning();
  const runPromise = yield* FiberSet.makeRuntimePromise();
  const makeReady: MakeReady = (address) => {
    const { threadId } = address;
    const known = knownNow().threads.find(({ id }) => id === threadId)?.projectId ?? address.projectId;
    if (threadId !== undefined) {
      run(threads.ahead(threadId));
    }
    // While the page is only being loaded, nothing is there that could stay.
    if (!docks.isFollowed()) {
      return undefined;
    }
    const readyIn = (projectId: ProjectId) => {
      const comes = docks.comes({ ...address, projectId });
      return comes !== undefined
        ? Effect.promise(() => comes)
        : threadId === undefined
          ? undefined
          : threads.readyAhead(threadId);
    };
    const ready =
      known !== undefined
        ? readyIn(known)
        : threadId &&
          // An old one, whose project the page does not know yet.
          Effect.flatMap(threadNow(threadId), (thread) => (thread && readyIn(thread.projectId)) ?? Effect.void);
    return ready && runPromise(Effect.timeoutOption(ready, LONGEST_WAIT));
  };
  return makeReady;
});

/** Has `Docks` show it, for as long as this is there. */
function InDocks({ projectId, threadId, draft, file, terminal }: DockAddress) {
  useLayoutEffect(() => {
    docks.show({ projectId, threadId, draft, file, terminal });
  }, [projectId, threadId, draft, file, terminal]);
  useLayoutEffect(() => docks.hide, []);
  return null;
}

/** One component for all addresses of a project, so going from thread to thread keeps its tabs. */
const dock = createRoute({
  getParentRoute: () => root,
  id: "dock",
  component: function DockRoute() {
    const { projectId, threadId } = decodeParams(useParams({ strict: false }));
    const { draft = false, at, file, terminal } = decodeSearch(useSearch({ strict: false }));
    useLinkedPlace(threadId, at);
    const { thread, isAsked } = useThread(threadId);
    const isAway = useIsAway();
    const projects = useProjects();
    const project = projects.find(({ id }) => id === (thread?.projectId ?? projectId));
    if (project === undefined) {
      // It may be an old one, which the page has not heard of yet.
      return isAsked && !isAway ? (
        <Waiting className="flex-1" />
      ) : (
        <MissingPlace threadId={threadId} projectId={projectId} />
      );
    }
    return <InDocks projectId={project.id} threadId={thread?.id} draft={draft} file={file} terminal={terminal} />;
  },
});
const project = createRoute({
  getParentRoute: () => dock,
  path: "/projects/$projectId",
  validateSearch: (search) => decodeSearch(search),
  beforeLoad: ({ context, params, search: { draft = false, file, terminal } }) =>
    context.makeReady({ projectId: decodeParams(params).projectId, threadId: undefined, draft, file, terminal }),
});
const thread = createRoute({
  getParentRoute: () => dock,
  path: "/threads/$threadId",
  validateSearch: (search) => decodeSearch(search),
  beforeLoad: ({ context, params, search: { draft = false, file, terminal } }) =>
    context.makeReady({ projectId: undefined, threadId: decodeParams(params).threadId, draft, file, terminal }),
});

const ProjectStatusFilter = Schema.Literals(["open", "settled", "attention", "working", "snoozed"]);
const decodeProjectsSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    view: Schema.optional(Schema.Literal("automations")),
    status: Schema.optional(ProjectStatusFilter),
    parent: Schema.optional(ProjectId),
    zone: Schema.optional(ZoneId),
  }),
);
const allProjects = createRoute({
  getParentRoute: () => root,
  path: "/projects",
  validateSearch: (search) => decodeProjectsSearch(search),
  component: function ProjectsRoute() {
    const { view, row, status, parent, zone } = allProjects.useSearch();
    return <ProjectsPage view={view} row={row} status={status} parent={parent} zone={zone} />;
  },
});

const decodePage = Schema.decodeUnknownSync(Schema.Struct({ plugin: PluginId }));
const pluginPage = createRoute({
  getParentRoute: () => root,
  path: "/pages/$plugin",
  component: function PluginPageRoute() {
    return <PluginPage {...decodePage(useParams({ strict: false }))} />;
  },
});

const decodeTab = Schema.decodeUnknownSync(Schema.Struct({ plugin: PluginId, tab: Schema.String }));
const decodeTabSearch = Schema.decodeUnknownSync(Schema.Struct({ of: Schema.optional(Schema.Json) }));
const tabPage = createRoute({
  getParentRoute: () => root,
  path: "/tabs/$plugin/$tab",
  validateSearch: (search) => decodeTabSearch(search),
  component: function TabRoute() {
    const { plugin, tab } = decodeTab(useParams({ strict: false }));
    const { of = {} } = tabPage.useSearch();
    return <TabPage plugin={plugin} tab={tab} params={of} />;
  },
});

const router = createRouter({
  history: makeHistory(),
  routeTree: root.addChildren([
    home,
    threadsPage,
    allProjects,
    environments,
    connections,
    sandboxes,
    sandboxTerminal,
    agents.addChildren([agent]),
    pluginPage,
    tabPage,
    dock.addChildren([project, thread]),
  ]),
  // Around each page, so that the one before does not stay until the code of the next one is here.
  // `App` gives what really does that.
  context: { makeReady: () => undefined },
  defaultPendingComponent: PageOutline,
  defaultErrorComponent: PageTrouble,
  defaultNotFoundComponent: () => <Missing />,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Once for each page, around all that is drawn of it.
router.startViewTransition = drawPage;
followWayBack(router.history);
followSteps(router.history);
watchPage();
watchActing();
keepLists();
followGone();
followPresses();
keepSelectionsIn(document);
selectAllHere(document);
copyPictureHere(document);
host.askBeforeLeaving(() => uploadsHere.isBusy() || unsavedHere.isAny());

const TELLER = Context.make(Teller, makeTeller());

const tellFailure = (failed: string, reason: unknown): void => {
  showFailure(failed, reason);
};

interface AppProps {
  readonly services: Context.Context<never>;
  readonly makeReady: MakeReady;
}

const App = ({ services, makeReady }: AppProps) => (
  <UnsavedContext value={unsavedHere}>
    <FailuresContext value={tellFailure}>
      <Services add={services}>
        <AppearanceFollowed />
        {isProgramPage() ? (
          <Suspense fallback={null}>
            <ProgramPage />
          </Suspense>
        ) : (
          <RouterProvider router={router} context={{ makeReady }} />
        )}
      </Services>
    </FailuresContext>
  </UnsavedContext>
);

/** Begins within the call: what follows changes is there before anything is asked. */
const AT_ONCE = { startImmediately: true } as const;
/** Has all begin that goes on beside the page, for as long as the scope is there. Answers with Loft for who is signed in. */
export const openApp = Effect.gen(function* () {
  // Built in the scope that stays: provided to this alone, it would be over with this.
  const threads = Context.get(yield* Layer.build(OpenThreads.layer), OpenThreads);
  yield* Effect.forkScoped(byItself(sendTelemetry), AT_ONCE);
  yield* Effect.forkScoped(byItself(followChanges(lookForNewer)), AT_ONCE);
  yield* Effect.forkScoped(byItself(keeping), AT_ONCE);
  yield* followPointing(threads);
  const makeReady = yield* makingReady(threads);
  const services = Context.add(TELLER, OpenThreads, threads);
  // Without what this device had it would be drawn with nothing, and ask the server first.
  yield* Effect.all([openFromLast, retainKeptThreads], { concurrency: "unbounded" });
  return () => <App services={services} makeReady={makeReady} />;
});
