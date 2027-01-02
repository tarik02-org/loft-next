import type { ShellApp, ShellDesktop, ShellServer, ShellMessage } from "@loft/domain/Shell";
import type { Chosen } from "@loft/domain/Theme";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Server } from "./address.ts";
import { Apps } from "./Apps.ts";
import { makeAppMenus } from "./appMenus.ts";
import { AppUpdates } from "./AppUpdates.ts";
import { makeAppWindow } from "./appWindow.ts";
import { AppMenuNews, ComputerNews, DesktopNews, Go, Refused } from "./contract.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronMenu, MenuChosen } from "./electron/ElectronMenu.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { orderedServers, withAskOnLaunch, withServer } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { LicensesPage } from "./LicensesPage.ts";
import { LINK_SCHEME, readLink, serverOf } from "./link.ts";
import type { Link } from "./link.ts";
import { LocalServer } from "./LocalServer.ts";
import { isApp, isSignInPage } from "./navigation.ts";
import { Notices } from "./Notices.ts";
import type { Heeding } from "./Notices.ts";
import { makeOpenApps } from "./openApps.ts";
import type { OpenApp } from "./openApps.ts";
import { OwnPage } from "./OwnPage.ts";
import { Servers } from "./Servers.ts";
import { ServerProblem } from "./ServerProblem.ts";
import { ThisComputer } from "./ThisComputer.ts";
import { workingWords } from "./workingWords.ts";
import type { Sender } from "./hearing.ts";

const decodeServer = Schema.decodeUnknownOption(Server);

const REMOVE_LOCAL = {
  message: "Remove Loft from this computer?",
  detail:
    "Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again.",
  leave: "Remove",
  stay: "Cancel",
} as const;

const UPDATE_APP = {
  message: "The new version is ready. Restart Loft now?",
  detail: "Your windows open again. If you choose Later, it's installed when you quit Loft.",
  leave: "Restart",
  stay: "Later",
} as const;

const stopQuestion = (agents: number) => ({
  message: "Stop Loft on this computer?",
  detail: workingWords(agents, "continue when you start Loft again"),
  leave: "Stop",
  stay: "Cancel",
});

const sameNumbers = Equivalence.Array(Equivalence.Number);

const withApp = (app: ShellApp | undefined) => (app === undefined ? {} : { app });

const hostNameOf = (server: Server, local: Server | null): string =>
  server === local ? "This computer" : new URL(server).host;

export const makeApps = Effect.fn("makeApps")(function* () {
  const electron = yield* ElectronApp;
  const system = yield* ElectronShell;
  const kept = yield* KeptStore;
  const notices = yield* Notices;
  const page = yield* OwnPage;
  const computer = yield* ThisComputer;
  const licenses = yield* LicensesPage;
  const local = yield* LocalServer;
  const servers = yield* Servers;
  const updates = yield* AppUpdates;
  const scope = yield* Effect.scope;
  const apps = yield* makeOpenApps();
  const systemMenu = yield* ElectronMenu;
  const windows = yield* ElectronWindow;

  const serversFor = (current: Server | undefined): Effect.Effect<ReadonlyArray<ShellServer>> =>
    Effect.map(kept.now, (now) => {
      const { pinned, all } = orderedServers(now);
      const pinnedSet = new Set(pinned);
      return all.map((origin) => ({
        origin,
        name: hostNameOf(origin, now.local),
        isLocal: origin === now.local,
        isCurrent: origin === current,
        isPinned: pinnedSet.has(origin),
      }));
    });
  const menus = yield* makeAppMenus(apps, serversFor);
  const open = yield* makeAppWindow(apps, menus.show);

  const tellOf = ({ window, server }: OpenApp) =>
    Effect.flatMap(computer.toldTo(server), (told) => window.tell(ComputerNews, told ?? null));

  const desktopFor = Effect.fnUntraced(function* (current: Server): Effect.fn.Return<ShellDesktop> {
    const now = yield* kept.now;
    const isAvailable = yield* local.isThere;
    const status = isAvailable ? yield* local.status : null;
    // It may name folders of the person.
    const problem = current === now.local ? (yield* local.now).problem : null;
    const app = yield* updates.now;
    return {
      servers: yield* serversFor(current),
      local: {
        isAvailable,
        state: status?.state ?? "none",
        version: status?.version ?? null,
        address: current === now.local ? (status?.address ?? null) : null,
        data: current === now.local ? (status?.data ?? null) : null,
        problem: problem ?? status?.problem ?? null,
      },
      askOnLaunch: now.askOnLaunch,
      ...withApp(app),
    };
  });

  /** What each page was told last, by its contents. To ask the server on this computer takes a program of its own. */
  const told = new Map<number, ShellDesktop>();
  const tellDesktopOf = ({ window, server }: OpenApp) =>
    Effect.flatMap(desktopFor(server), (info) => {
      told.set(window.contents, info);
      return window.tell(DesktopNews, info);
    });

  const tellUpdates = Effect.gen(function* () {
    const app = yield* updates.now;
    for (const { window, isHeedingDesktop } of yield* apps.all) {
      const before = told.get(window.contents);
      if (isHeedingDesktop && before !== undefined) {
        yield* window.tell(DesktopNews, { ...before, ...withApp(app) });
      }
    }
  });

  const tellDesktop = Effect.flatMap(apps.all, (all) =>
    Effect.forEach(
      all.filter(({ isHeedingDesktop }) => isHeedingDesktop),
      tellDesktopOf,
      { discard: true },
    ),
  ).pipe(Effect.andThen(menus.show));

  const showMode = (mode: Chosen["mode"]) =>
    Effect.andThen(
      electron.showMode(mode),
      kept.change((before) => ({ ...before, mode })),
    );

  const choose = Effect.fn("Apps.choose")(function* (server: Server) {
    const { servers: known } = yield* kept.now;
    if (known[0] !== server) {
      // What the app of the one before has told: this one tells its own once somebody is signed in.
      yield* showMode("system");
    }
    const now = yield* Clock.currentTimeMillis;
    yield* kept.change((before) => withServer(before, server, now));
  });

  const close = Effect.fn("Apps.close")(function* (server: Server | undefined, except?: OpenWindow) {
    for (const app of yield* apps.all) {
      if ((server === undefined || app.server === server) && app.window !== except) {
        if (!(yield* app.window.askLeave)) {
          return false;
        }
        yield* app.window.close;
      }
    }
    return true;
  });

  const restart = Effect.fn("Apps.restart")(function* (server: Server, from: OpenWindow, next?: Link) {
    if ((yield* apps.all).some(({ window }) => window !== from) || (yield* page.hasOthers(from))) {
      const agreed = yield* from.confirm({
        message: "Restart Loft?",
        detail: "To connect to this server, the app has to close all its windows and start again.",
        leave: "Restart",
        stay: "Cancel",
      });
      if (!agreed) {
        return false;
      }
    }
    // Electron schedules a relaunch even if somebody then cancels Quit.
    if (!(yield* close(undefined, from)) || !(yield* from.askLeave)) {
      return false;
    }
    yield* choose(server);
    // With several servers, the app would ask for one again.
    yield* servers.restart(next ?? { host: new URL(server).host, path: "/" });
    return true;
  });

  const change = Effect.fn("Apps.change")(function* (server: Server, reuse?: OpenWindow, path = "/") {
    yield* choose(server);
    yield* open(server, `${server}${path}`, reuse);
    yield* tellDesktop;
  });

  /**
   * Opens the server on this computer. If it runs, that takes a moment, and what is newer comes meanwhile. Else the
   * shell's own page has it started, and shows how that goes. That page also has the shell begin anew for one that was
   * made anew.
   */
  const openLocal = Effect.fnUntraced(function* (server: Server, next?: Link, reuse?: OpenWindow) {
    if (!(yield* local.isRunning)) {
      yield* page.open({ isBringing: true, next, reuse });
      return;
    }
    yield* local
      .bring(() => Effect.void)
      .pipe(
        Effect.flatMap((at) =>
          Effect.flatMap(servers.needsRestart(at), (isNew) =>
            isNew
              ? page.open({ isBringing: true, next, reuse })
              : Effect.andThen(change(at, reuse, next?.path), Effect.forkIn(local.update, scope)),
          ),
        ),
        Effect.catchTag("ServerProblem", ({ reason, detail }) =>
          page.open({ failed: { server, problem: { reason, detail } }, next, reuse }),
        ),
      );
  });

  const offer = Effect.fnUntraced(function* (contents: number | undefined) {
    const app = (yield* apps.all).find(({ window, isOfApp }) => isOfApp && window.contents === contents);
    if (app !== undefined && !(yield* app.window.askLeave)) {
      return;
    }
    const picker = contents === undefined ? undefined : yield* page.windowFor(contents);
    yield* page.open({ reuse: app?.window ?? picker });
  });

  /** Has all windows of a server ask for one instead; or not, if the person stays in one. */
  const leaveAll = Effect.fnUntraced(function* (server: Server) {
    for (const { window, isOfApp } of (yield* apps.all).filter((app) => app.server === server)) {
      const isInSight = isOfApp && !(yield* window.isPutAway);
      if (!(yield* window.askLeave)) {
        return false;
      }
      yield* isInSight ? page.open({ reuse: window }) : window.close;
    }
    return true;
  });

  const stopLocal = Effect.gen(function* () {
    const { local: own } = yield* kept.now;
    // What is typed in a page is sent as it goes, so that is before the server does.
    if (own !== null && !(yield* leaveAll(own))) {
      return false;
    }
    yield* Effect.ignore(local.stop);
    yield* tellDesktop;
    return true;
  }).pipe(Effect.withSpan("Apps.stopLocal"));

  const deleteLocal = Effect.gen(function* () {
    const { local: own } = yield* kept.now;
    if (own !== null && !(yield* close(own))) {
      return yield* new ServerProblem({
        reason: "local",
        detail: "Nothing was deleted, as a window of Loft is still open",
      });
    }
    yield* local.deleteData;
    if (own !== null) {
      yield* Effect.catchTag(
        servers.forget(own),
        "NotForgotten",
        ({ cause }) =>
          new ServerProblem({
            reason: "local",
            detail: `Your data is deleted, but not the app's sign-in. Try again\n${String(cause)}`,
          }),
      );
    }
    yield* page.tellChanged;
    yield* tellDesktop;
    return undefined;
  }).pipe(Effect.withSpan("Apps.deleteLocal"));

  const openLast = Effect.gen(function* () {
    const all = yield* apps.all;
    const window = all.findLast(({ isOfApp }) => isOfApp)?.window ?? (yield* page.last);
    if (window !== undefined) {
      yield* window.bringUp;
      return;
    }
    const { servers: known, local: own, askOnLaunch } = yield* kept.now;
    if (known.length > 1 && askOnLaunch) {
      yield* page.open();
      return;
    }
    const [server] = known;
    yield* server === undefined ? page.open() : server === own ? openLocal(server) : open(server);
  });

  const openAgain = Effect.gen(function* () {
    const { reopen, servers: known, local: own } = yield* kept.now;
    const wanted = reopen.filter(({ server }) => known.includes(server));
    if (wanted.length === 0) {
      yield* openLast;
      return;
    }
    yield* kept.change((before) => ({ ...before, reopen: [] }));
    for (const { server, path } of wanted) {
      yield* server === own ? openLocal(server, { host: new URL(server).host, path }) : change(server, undefined, path);
    }
  }).pipe(Effect.withSpan("Apps.openAgain"));

  const updateApp = Effect.fn("Apps.updateApp")(function* (from: OpenWindow) {
    const presses = Effect.flatMap(apps.all, (all) => Effect.forEach(all, ({ window }) => window.presses));
    const before = yield* presses;
    if (!(yield* updates.get)) {
      return;
    }
    // Who only waits has asked for it already. Who has gone on with something meanwhile may be in the middle of it.
    if (!sameNumbers(before, yield* presses) && !(yield* from.confirm(UPDATE_APP))) {
      return;
    }

    const inSight = yield* Effect.filter(yield* apps.all, ({ isOfApp, window }) =>
      isOfApp ? Effect.map(window.isPutAway, (isAway) => !isAway) : Effect.succeed(false),
    );
    const reopen = yield* Effect.forEach(inSight, ({ window, server }) =>
      Effect.map(window.address, (address) => {
        const { pathname, search } = new URL(address);
        return { server, path: `${pathname}${search}` };
      }),
    );
    if (!(yield* close(undefined, from)) || !(yield* from.askLeave)) {
      return;
    }
    yield* kept.change((now) => ({ ...now, reopen }));
    yield* updates.replace;
  });

  const openLink = Effect.fn("Apps.openLink")(function* (link: Link) {
    const { servers: known } = yield* kept.now;
    const server = serverOf(link, known);
    if (server === undefined) {
      // Nobody has begun to sign in from here at a server that this shell does not know.
      yield* link.isSignIn === true ? openLast : page.open({ offered: link.host, next: link });
      return;
    }
    for (const { window, origin, isFollowing } of (yield* apps.all)
      .filter((app) => app.server === server)
      .toReversed()) {
      if (isApp(yield* window.address)) {
        yield* window.bringUp;
        yield* isFollowing ? window.tell(Go, link.path) : window.load(`${origin}${link.path}`);
        return;
      }
    }
    yield* server === (yield* kept.now).local ? openLocal(server, link) : change(server, undefined, link.path);
  });

  /** What becomes of the notifications of an app. */
  const heedingOf = ({ window, server }: OpenApp): Heeding => ({
    // The page has written it, so it leads only where a link may.
    onPressed: (path) => {
      const link = readLink(`${LINK_SCHEME}://${new URL(server).host}${path}`);
      return link === undefined ? openLast : openLink(link);
    },
    onRefused: (why) => window.tell(Refused, why),
    onOpen: openLast,
  });

  const signInHere = ({ window, server, origin }: OpenApp) =>
    local
      .bring(() => Effect.void)
      .pipe(
        Effect.flatMap(servers.needsRestart),
        Effect.flatMap((isNew) => (isNew ? page.open({ isBringing: true, reuse: window }) : window.load(`${origin}/`))),
        Effect.catchTag("ServerProblem", ({ reason, detail }) =>
          page.open({ failed: { server, problem: { reason, detail } }, reuse: window }),
        ),
      );

  const endNotices = Effect.fnUntraced(function* ({ window, server }: OpenApp) {
    const wereWanted = notices.areWanted(server);
    yield* notices.end(server);
    // Its sign is gone, and nothing would show any more that it still runs.
    if (wereWanted && (yield* window.isPutAway)) {
      yield* window.bringUp;
    }
  });

  const switchServer = Effect.fnUntraced(function* (raw: string, from: OpenApp) {
    const decoded = decodeServer(raw);
    if (Option.isNone(decoded)) {
      return;
    }
    const target = decoded.value;
    const { servers: known, local: own } = yield* kept.now;
    if (!known.includes(target) || target === from.server) {
      return;
    }
    if (target !== own && (yield* servers.needsRestart(target))) {
      yield* restart(target, from.window);
    } else if (yield* from.window.askLeave) {
      yield* target === own ? openLocal(target, undefined, from.window) : change(target, from.window);
    }
  });

  const runLocalAction = Effect.fnUntraced(function* (
    action: "open" | "start" | "stop" | "restart" | "remove" | "log",
    from: OpenApp,
  ) {
    const { local: own } = yield* kept.now;
    switch (action) {
      case "open":
        if (own !== null && from.server === own) {
          return;
        }
        if (!(yield* from.window.askLeave)) {
          return;
        }
        if (own !== null) {
          yield* openLocal(own, undefined, from.window);
        } else if (yield* local.isThere) {
          yield* page.open({ isBringing: true, reuse: from.window });
        }
        return;
      case "start":
        yield* Effect.ignore(local.start);
        yield* tellDesktop;
        return;
      case "stop": {
        const agents = yield* local.agentsAtWork;
        if (agents === 0 || (yield* from.window.confirm(stopQuestion(agents)))) {
          yield* stopLocal;
        }
        return;
      }
      case "restart":
        yield* Effect.ignore(local.restart);
        yield* tellDesktop;
        return;
      case "log":
        yield* local.showLog;
        return;
      case "remove": {
        // The shell itself confirms removal so an untrusted server page cannot uninstall Loft silently.
        if (!(yield* from.window.confirm(REMOVE_LOCAL))) {
          return;
        }
        if (own !== null && !(yield* close(own, from.window))) {
          return;
        }
        const here = from.server === own;
        if (here && !(yield* from.window.askLeave)) {
          return;
        }
        const removed = yield* Effect.result(local.remove);
        if (Result.isSuccess(removed) && own !== null) {
          yield* Effect.ignore(servers.forget(own));
          yield* page.tellChanged;
        }
        if (here) {
          const failed = Result.isFailure(removed)
            ? { server: from.server, problem: removed.failure, isRemoval: true }
            : null;
          yield* page.open({ reuse: from.window, failed });
        }
        yield* tellDesktop;
        return;
      }
    }
  });

  /** Goes to a saved server, in the window in front if there is one. */
  const openSaved = Effect.fnUntraced(function* (origin: string) {
    const front = yield* menus.inFront;
    if (front !== undefined) {
      yield* front.window.bringUp;
      yield* switchServer(origin, front);
      return;
    }
    const { servers: known, local: own } = yield* kept.now;
    const target = known.find((server) => server === origin);
    const contents = yield* menus.contents;
    const picker = contents === undefined ? undefined : yield* page.windowFor(contents);
    if (target !== undefined) {
      yield* target === own ? openLocal(target, undefined, picker) : change(target, picker);
    }
  });

  const chooseInMenu = MenuChosen.$match({
    Command: ({ id }) =>
      Effect.flatMap(menus.inFront, (front) =>
        front === undefined
          ? Effect.void
          : // It may only be put away, or chosen in the Dock.
            Effect.andThen(front.window.bringUp, front.window.tell(AppMenuNews, { _tag: "Chosen", id })),
      ),
    Server: ({ origin }) => openSaved(origin),
    OtherServer: () =>
      Effect.flatMap(menus.inFront, (front) =>
        front === undefined
          ? Effect.flatMap(menus.contents, offer)
          : Effect.andThen(front.window.bringUp, offer(front.window.contents)),
      ),
    NewWindow: () => page.open(),
    Licenses: () => licenses.open,
  });

  const hear = Effect.fn("Apps.hear")(function* (message: ShellMessage, sender: Sender) {
    const from = yield* apps.from(sender);
    if (from === undefined) {
      return;
    }
    const known = yield* kept.now;
    yield* Match.valueTags(message, {
      Unread: ({ count }) => notices.unread(from.server, count),
      Mode: ({ mode }) => showMode(mode),
      OtherServer: () => offer(sender.contents),
      SwitchServer: ({ server }) => switchServer(server, from),
      LocalAction: ({ action }) => runLocalAction(action, from),
      SetAskOnLaunch: ({ ask }) =>
        Effect.andThen(
          kept.change((now) => withAskOnLaunch(now, ask)),
          tellDesktop,
        ),
      UpdateApp: ({ doing }) => (doing === "check" ? updates.check : updateApp(from.window)),
      SetAppUpdates: ({ mode }) => updates.choose(mode),
      Licenses: () => licenses.open,
      // In the browser of the person, who may be signed in there already, and has their passwords.
      SignInAt: ({ address }) => (isSignInPage(address) ? system.openOutside(address) : Effect.void),
      Told: ({ all }) => (all === null ? endNotices(from) : notices.tell(from.server, all, heedingOf(from))),
      Notify: ({ one }) => notices.show(from.server, one, heedingOf(from)),
      // For the server that the window is of, whatever the page says of itself.
      ThisComputer: ({ word }) => computer.open(from.server, word),
      Chosen: ({ chosen }) => from.window.answerMenu(chosen),
      AppMenu: ({ menu }) => Effect.andThen(apps.showMenu(sender.contents, menu), menus.show),
      Do: ({ doing }) =>
        doing === "newWindow" ? page.open() : doing === "licenses" ? licenses.open : from.window.act(doing),
      SignInHere: () => (known.local === from.server ? signInHere(from) : Effect.void),
    });
  });

  const hearFollowing = Effect.fn("Apps.hearFollowing")(function* (follows: boolean, sender: Sender) {
    if ((yield* apps.from(sender)) !== undefined) {
      yield* apps.follow(sender.contents, follows);
    }
  });

  const hearHeeding = Effect.fn("Apps.hearHeeding")(function* (heeds: boolean, sender: Sender) {
    const from = yield* apps.from(sender);
    if (from !== undefined) {
      yield* apps.heed(sender.contents, heeds);
      yield* heeds ? tellOf(from) : Effect.void;
    }
  });

  const hearHeedingDesktop = Effect.fn("Apps.hearHeedingDesktop")(function* (heeds: boolean, sender: Sender) {
    const from = yield* apps.from(sender);
    if (from !== undefined) {
      yield* apps.heedDesktop(sender.contents, heeds);
      yield* heeds ? tellDesktopOf(from) : Effect.void;
    }
  });

  const hearMenus = Effect.fn("Apps.hearMenus")(function* (hasMenus: boolean, sender: Sender) {
    if ((yield* apps.from(sender)) !== undefined) {
      yield* apps.drawMenus(sender.contents, hasMenus);
    }
  });

  const hearAppMenu = Effect.fn("Apps.hearAppMenu")(function* (hasMenu: boolean, sender: Sender) {
    if ((yield* apps.from(sender)) !== undefined) {
      yield* apps.heedAppMenu(sender.contents, hasMenu);
    }
  });

  const serveMenu = Effect.gen(function* () {
    yield* systemMenu.hear(chooseInMenu);
    yield* windows.hearFront(menus.come);
    yield* menus.show;
  });

  const give = Effect.fn("Apps.give")(function* (path: string, sender: Sender) {
    const from = yield* apps.from(sender);
    return from === undefined ? Option.none() : Option.some(yield* computer.give(from.server, path));
  });

  const takeBack = Effect.fn("Apps.takeBack")(function* (path: string, mayEnd: boolean, sender: Sender) {
    const from = yield* apps.from(sender);
    return from === undefined ? Option.none() : Option.some(yield* computer.takeBack(from.server, path, mayEnd));
  });

  const tellComputer = Effect.flatMap(apps.all, (all) =>
    Effect.forEach(
      all.filter(({ isHeeding }) => isHeeding),
      tellOf,
      { discard: true },
    ),
  );

  return Apps.of({
    restart,
    change,
    close,
    stopLocal,
    deleteLocal,
    openLink,
    openLast,
    openAgain,
    hear,
    hearFollowing,
    hearHeeding,
    hearHeedingDesktop,
    hearMenus,
    hearAppMenu,
    serveMenu,
    give,
    takeBack,
    tellComputer,
    tellDesktop,
    tellUpdates,
  });
});

export const AppsLive = Layer.effect(Apps, makeApps());
