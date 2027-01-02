import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Apps } from "./Apps.ts";
import { AppUpdates } from "./AppUpdates.ts";
import {
  CancelLocal,
  DeleteLocal,
  ChooseFolder,
  ChooseWhere,
  Connect,
  Follows,
  Forget,
  Give,
  HeedsAppMenu,
  HeedsComputer,
  HeedsDesktop,
  HeedsMenus,
  Look,
  LookAtComputer,
  LookAtLocal,
  LocalStep,
  LookAtLicenses,
  OpenChromium,
  OpenLocal,
  PinServers,
  RemoveComputer,
  RunLocal,
  SaveComputer,
  SetAskOnLaunch,
  ShowLocalLog,
  TakeBack,
  Tell,
} from "./contract.ts";
import { CrashLog } from "./CrashLog.ts";
import { AppEvent, ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronIpc } from "./electron/ElectronIpc.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { Sender } from "./hearing.ts";
import type { Server } from "./address.ts";
import { withAskOnLaunch, withPinnedServers, withWhere } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { LicensesPage } from "./LicensesPage.ts";
import { LINK_SCHEME, linkAmong, readLink } from "./link.ts";
import { LocalServer } from "./LocalServer.ts";
import { OwnPage } from "./OwnPage.ts";
import { PAGES_SCHEME } from "./pages.ts";
import type { Problem } from "./ServerProblem.ts";
import { Servers } from "./Servers.ts";
import { ThisComputer } from "./ThisComputer.ts";
import { sayRuns, updatedIn } from "./updated.ts";

/** Somebody has asked what only another page may. */
class NotAsked extends Schema.TaggedError<NotAsked>()("NotAsked", {}) {}

const NOT_BEGUN_ANEW: Problem = {
  reason: "local",
  detail: "Loft was set up again on this computer. To open it, the app has to restart",
};

/** Answers the shell's own page, and no other. */
const answerPage = Effect.fnUntraced(function* () {
  const apps = yield* Apps;
  const ipc = yield* ElectronIpc;
  const page = yield* OwnPage;
  const servers = yield* Servers;
  const kept = yield* KeptStore;
  const local = yield* LocalServer;
  const shownTo = Effect.fnUntraced(function* ({ contents }: Sender) {
    const shown = yield* page.shownTo(contents);
    return Option.isSome(shown) ? shown.value : yield* new NotAsked();
  });

  /** Opens a server that is known by now, in the place of the page; or not, if the shell may not begin anew for it. */
  const enter = Effect.fnUntraced(function* (server: Server, { contents }: Sender) {
    const window = yield* page.windowFor(contents);
    if (window === undefined) {
      return true;
    }
    const next = yield* page.nextIn(contents, server);
    if (yield* servers.needsRestart(server)) {
      // One on this computer was made anew, and has no place of the one before.
      const isLocal = server === (yield* kept.now).local;
      return yield* apps.restart(server, window, isLocal ? undefined : next);
    }
    yield* apps.change(server, window, next?.path);
    return true;
  });
  const enterLocal = (sender: Sender) =>
    Effect.gen(function* () {
      const token = yield* page.beginLocal(sender.contents);
      if (token === undefined) {
        return null;
      }
      const tellIfCurrent = (step: Parameters<typeof LocalStep.encode>[0]) =>
        Effect.flatMap(page.isCurrentLocal(sender.contents, token), (isCurrent) =>
          isCurrent
            ? Effect.flatMap(page.windowFor(sender.contents), (window) => window?.tell(LocalStep, step) ?? Effect.void)
            : Effect.void,
        );
      const result = yield* local.bring(tellIfCurrent).pipe(
        Effect.flatMap((server) =>
          Effect.gen(function* () {
            if (!(yield* page.isCurrentLocal(sender.contents, token))) {
              return null;
            }
            yield* tellIfCurrent("ready");
            return (yield* enter(server, sender)) ? null : NOT_BEGUN_ANEW;
          }),
        ),
        Effect.catchTag("ServerProblem", ({ reason, detail }) => Effect.succeed({ reason, detail })),
      );
      return result;
    });

  yield* ipc.answer(Look, (_input, sender) => shownTo(sender));
  yield* ipc.answer(ChooseWhere, (where, sender) =>
    Effect.andThen(
      shownTo(sender),
      Effect.andThen(
        where === null ? page.cancelLocal(sender.contents) : Effect.void,
        Effect.as(
          kept.change((now) =>
            withWhere(now, { _tag: where === null ? "Asking" : where === "here" ? "Here" : "There" }),
          ),
          null,
        ),
      ),
    ),
  );
  yield* ipc.answer(OpenLocal, (_input, sender) => Effect.andThen(shownTo(sender), enterLocal(sender)));
  yield* ipc.answer(CancelLocal, (_input, sender) =>
    Effect.andThen(shownTo(sender), Effect.as(page.cancelLocal(sender.contents), null)),
  );
  yield* ipc.answer(ShowLocalLog, (_input, sender) => Effect.andThen(shownTo(sender), Effect.as(local.showLog, null)));
  yield* ipc.answer(
    LookAtLocal,
    Effect.fnUntraced(function* (_input, sender) {
      yield* shownTo(sender);
      const [status, agents] = yield* Effect.all([local.status, local.agentsAtWork], { concurrency: "unbounded" });
      return { data: status?.data ?? null, agents };
    }),
  );
  yield* ipc.answer(
    RunLocal,
    Effect.fnUntraced(function* (action, sender) {
      yield* shownTo(sender);
      if (action === "stop") {
        yield* apps.stopLocal;
      } else {
        yield* Effect.ignore(local[action]);
        yield* apps.tellDesktop;
      }
      return null;
    }),
  );
  yield* ipc.answer(DeleteLocal, (_input, sender) =>
    Effect.andThen(
      shownTo(sender),
      apps.deleteLocal.pipe(
        Effect.as(null),
        Effect.catchTag("ServerProblem", ({ detail }) =>
          Effect.as(
            Effect.logWarning("The data of Loft on this computer was not deleted", { why: detail }),
            detail.split("\n")[0] ?? detail,
          ),
        ),
      ),
    ),
  );
  yield* ipc.answer(PinServers, (pinned, sender) =>
    Effect.andThen(
      shownTo(sender),
      Effect.as(kept.change((now) => withPinnedServers(now, pinned)).pipe(Effect.tap(apps.tellDesktop)), null),
    ),
  );
  yield* ipc.answer(SetAskOnLaunch, (ask, sender) =>
    Effect.andThen(
      shownTo(sender),
      Effect.as(kept.change((now) => withAskOnLaunch(now, ask)).pipe(Effect.tap(apps.tellDesktop)), null),
    ),
  );
  yield* ipc.answer(
    Forget,
    Effect.fnUntraced(function* (server, sender) {
      yield* shownTo(sender);
      if (yield* apps.close(server)) {
        if (server === (yield* kept.now).local) {
          yield* local.remove;
        }
        yield* servers.forget(server);
        yield* page.tellChanged;
        yield* apps.tellDesktop;
      }
      return null;
    }),
  );
  yield* ipc.answer(
    Connect,
    Effect.fnUntraced(function* ({ server, isOpenWell }, sender) {
      yield* shownTo(sender);
      if (server === (yield* kept.now).local) {
        return yield* enterLocal(sender);
      }
      yield* page.cancelLocal(sender.contents);
      const problem = yield* servers.check(server, isOpenWell);
      yield* problem === null ? enter(server, sender) : Effect.void;
      return problem;
    }),
  );
});

const answered = <Answer>(asked: Effect.Effect<Option.Option<Answer>>) =>
  Effect.flatMap(asked, (answer) =>
    Effect.catchTag(Effect.fromOption(answer), "NoSuchElementError", () => new NotAsked()),
  );

/** Answers the window for this computer, and no other. */
const answerComputer = Effect.fnUntraced(function* () {
  const ipc = yield* ElectronIpc;
  const computer = yield* ThisComputer;
  yield* ipc.answer(LookAtComputer, (_input, { contents }) => answered(computer.shownTo(contents)));
  yield* ipc.answer(ChooseFolder, (_input, { contents }) => answered(computer.chooseFolder(contents)));
  yield* ipc.answer(SaveComputer, (wanted, { contents }) => answered(computer.save(contents, wanted)));
  yield* ipc.answer(RemoveComputer, (_input, { contents }) => answered(computer.remove(contents)));
});

/** Answers the window with the licenses, and no other. */
const answerLicenses = Effect.fnUntraced(function* () {
  const ipc = yield* ElectronIpc;
  const licenses = yield* LicensesPage;
  yield* ipc.answer(LookAtLicenses, (_input, { contents }) => answered(licenses.shownTo(contents)));
  yield* ipc.answer(OpenChromium, (_input, { contents }) => answered(licenses.openChromium(contents)));
});

/** Answers the pages of servers, and no other. */
const answerApps = Effect.fnUntraced(function* () {
  const ipc = yield* ElectronIpc;
  const apps = yield* Apps;
  yield* ipc.answer(Give, (path, sender) => answered(apps.give(path, sender)));
  yield* ipc.answer(TakeBack, ({ path, mayEnd }, sender) => answered(apps.takeBack(path, mayEnd, sender)));
});

/**
 * The shell from its start until it is to end. `onPrepared` is run once Electron has been told all that it hears only
 * before it is ready.
 */
export const shell = Effect.fn("shell")(function* (onPrepared: Effect.Effect<void>) {
  const app = yield* ElectronApp;
  const apps = yield* Apps;
  const crashes = yield* CrashLog;
  const ipc = yield* ElectronIpc;
  const page = yield* OwnPage;
  const updates = yield* AppUpdates;
  const windows = yield* ElectronWindow;
  const { trusted } = yield* Servers;
  const { mode } = yield* (yield* KeptStore).now;
  /** Links to go to, and `undefined` for only coming up. */
  const links = yield* Queue.unbounded<string | undefined>();
  const isOver = yield* Latch.make();

  yield* app.prepare({ scheme: PAGES_SCHEME, trusted });
  yield* app.showMode(mode);
  yield* app.takeLinks(LINK_SCHEME);
  yield* app.hear(
    AppEvent.$match({
      LinkOpened: ({ url }) => Effect.asVoid(Queue.offer(links, url)),
      StartedAgain: ({ args }) => Effect.asVoid(Queue.offer(links, linkAmong(args))),
      Activated: () => Effect.asVoid(Queue.offer(links, undefined)),
      LastWindowClosed: () => (app.isMac ? Effect.void : app.quit),
      ProcessGone: crashes.add,
      Ending: () => Effect.asVoid(isOver.open),
    }),
  );
  yield* ipc.hear(Tell, apps.hear);
  yield* ipc.hear(Follows, apps.hearFollowing);
  yield* ipc.hear(HeedsComputer, apps.hearHeeding);
  yield* ipc.hear(HeedsDesktop, apps.hearHeedingDesktop);
  yield* ipc.hear(HeedsMenus, apps.hearMenus);
  yield* ipc.hear(HeedsAppMenu, apps.hearAppMenu);
  yield* answerPage();
  yield* answerComputer();
  yield* answerLicenses();
  yield* answerApps();
  yield* Effect.forkScoped(Stream.runForEach((yield* ThisComputer).changes, () => apps.tellComputer));
  yield* Effect.forkScoped(Stream.runForEach((yield* LocalServer).changes, () => page.tellChanged));
  yield* onPrepared;

  yield* app.ready;
  yield* page.serve;
  yield* apps.serveMenu;

  const args = yield* app.args;
  const updated = updatedIn(args);
  if (updated !== undefined) {
    // Before any server is asked, as one may be away for long.
    yield* Effect.forkScoped(Effect.flatMap(windows.canShow, (can) => (can ? sayRuns(updated) : Effect.void)));
  }
  yield* Effect.forkScoped(Stream.runForEach(updates.changes, () => apps.tellUpdates));
  yield* updates.begin;

  /** One that leads nowhere still brings the window up. */
  const go = (text: string | undefined) => {
    const link = text === undefined ? undefined : readLink(text);
    return link === undefined ? apps.openLast : apps.openLink(link);
  };
  const early = yield* Queue.clear(links);
  const first = early.at(-1) ?? linkAmong(args);
  yield* first === undefined ? apps.openAgain : go(first);
  yield* Effect.forkScoped(Effect.forever(Effect.flatMap(Queue.take(links), go)));
  yield* isOver.await;
  yield* updates.finish;
});
