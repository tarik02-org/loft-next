import { AppUpdatesLive } from "../src/AppUpdatesLive.ts";
import { ownLayers } from "../src/ownLayers.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { AppEvent, ElectronApp } from "../src/electron/ElectronApp.ts";
import { ElectronIpc } from "../src/electron/ElectronIpc.ts";
import { ElectronMenu, MenuChosen } from "../src/electron/ElectronMenu.ts";
import type { SystemMenus } from "../src/electron/ElectronMenu.ts";
import { ElectronNotifications } from "../src/electron/ElectronNotifications.ts";
import type { NotificationOptions } from "../src/electron/ElectronNotifications.ts";
import { ElectronSession, NotForgotten } from "../src/electron/ElectronSession.ts";
import { ElectronShell } from "../src/electron/ElectronShell.ts";
import { ElectronTray } from "../src/electron/ElectronTray.ts";
import { ElectronWindow, WindowEvent } from "../src/electron/ElectronWindow.ts";
import type { OpenWindow, WindowOptions } from "../src/electron/ElectronWindow.ts";
import { explainedBy } from "../src/explanation.ts";
import type { Sender } from "../src/hearing.ts";
import type { LinkAnswer } from "../src/linkAnswers.ts";
import { LinkProgram } from "../src/LinkProgram.ts";
import { ServerProgram } from "../src/ServerProgram.ts";
import { Updater } from "../src/Updater.ts";
import type { Replacing } from "../src/Updater.ts";
import type { LocalServerAnswer } from "@loft/domain/LocalServer";

const PLACE = { x: 10, y: 20, width: 900, height: 700, isMaximized: false };

/** Electron without a screen: it notes what it is told, and tells what a test has happen. */
export const makeElectron = ({
  folder,
  args = [],
  windowsLayer,
  isMac = false,
  isWindows = false,
  program = "/opt/loft/loft",
  appUpdates = AppUpdatesLive,
}: {
  readonly folder: string;
  /** Where the app is. */
  readonly program?: string;
  readonly args?: Array<string>;
  readonly isMac?: boolean;
  readonly isWindows?: boolean;
  readonly appUpdates?: Parameters<typeof ownLayers>[0];
  readonly windowsLayer?: Layer.Layer<ElectronWindow>;
}) => {
  const noted: Array<string> = [];
  const note = (what: string) => Effect.sync(() => void noted.push(what));
  const windows: Array<{
    readonly osWindow: number;
    readonly options: WindowOptions;
    readonly window: OpenWindow;
    readonly loaded: Array<string>;
  }> = [];
  let osWindowsOpened = 0;
  let confirmAnswer = true;
  let mayLeaveAnswer = true;
  let presses = 0;
  let isShuttingDown = false;
  const listeners = new Map<string, (said: string, sender: Sender) => Effect.Effect<string>>();
  /** The windows that the person has closed while their pages go on, by their contents. */
  const putAway = new Set<number>();
  let hearApp: ((event: AppEvent) => Effect.Effect<void>) | undefined;
  /** What there is on the web, by whole addresses. */
  const answers = new Map<string, Response | ((body: string) => Response)>();
  /** What was sent to addresses, with the partition that has got the cookies. */
  const sent: Array<{ readonly partition: string; readonly address: string; readonly body: string }> = [];
  /** Partitions that cannot be cleared. */
  const stuck = new Set<string>();
  /** With which key an address answers TLS, by its pin. */
  const pins = new Map<string, string>();
  /** By which key a partition takes whoever answers. */
  const taken = new Map<string, string>();
  /** The key before, by the one that it has signed for. */
  const signers = new Map<string, string>();
  /** What a partition said of a key. As in Chromium, that stays so until the app begins anew. */
  const verdicts = new Map<string, boolean>();
  const isRefused = (partition: string, shown: string | undefined) => {
    if (shown === undefined) {
      return false;
    }
    const about = `${partition} ${shown}`;
    const by = taken.get(partition);
    const verdict = verdicts.get(about) ?? (by !== undefined && (by === shown || by === signers.get(shown)));
    verdicts.set(about, verdict);
    return !verdict;
  };
  /** Whom a partition tells of a key that came after the known one. */
  const nexts = new Map<string, (pin: string) => Effect.Effect<void>>();

  const app = ElectronApp.of({
    isMac,
    isWindows,
    dataFolder: Effect.succeed(folder),
    homeFolder: Effect.succeed("/home/kim"),
    resources: Effect.succeed(folder),
    chromiumLicenses: Effect.succeed("/opt/loft/LICENSES.chromium.html"),
    program: Effect.succeed(program),
    args: Effect.succeed(args),
    versions: Effect.succeed({ app: "1.2.3", electron: "45.0.0", system: "linux 6.1 x64" }),
    keepDumps: note("dumps"),
    hide: Effect.void,
    isOnlyOne: Effect.succeed(true),
    prepare: ({ trusted }) => note(`trusts ${trusted.join()}`),
    ready: note("ready"),
    hear: (handle) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          hearApp = handle;
        }),
        () =>
          Effect.sync(() => {
            hearApp = undefined;
          }),
      ).pipe(Effect.asVoid),
    takeLinks: () => Effect.void,
    showMode: (mode) => note(`mode ${mode}`),
    showUnread: (count) => note(`unread ${count}`),
    quit: Effect.suspend(() => hearApp?.(AppEvent.Ending()) ?? note("quit")),
    isEndedByPerson: Effect.sync(() => !isShuttingDown),
    restart: (again) => note(`restart ${again.join(" ")}`),
  });

  const open = (options: WindowOptions) =>
    Effect.gen(function* () {
      const loaded: Array<string> = [];
      const reusedIndex =
        options.reuse === undefined
          ? -1
          : windows.findIndex((one) => one.window === options.reuse && one.options.isFrameless === options.isFrameless);
      const reused = reusedIndex === -1 ? undefined : windows[reusedIndex];
      const osWindow = reused === undefined ? (osWindowsOpened += 1) : reused.osWindow;
      const close = Effect.suspend((): Effect.Effect<void> => {
        const index = windows.findIndex((one) => one.window === window);
        if (index === -1) {
          return Effect.void;
        }
        windows.splice(index, 1);
        return options
          .hear(WindowEvent.Closing({ place: PLACE }), window)
          .pipe(
            Effect.andThen(options.hear(WindowEvent.Closed(), window)),
            Effect.andThen(
              Effect.suspend(() =>
                windows.length === 0 ? (hearApp?.(AppEvent.LastWindowClosed()) ?? Effect.void) : Effect.void,
              ),
            ),
          );
      });
      made += 1;
      const window: OpenWindow = {
        contents: made,
        address: Effect.sync(() => loaded.at(-1) ?? ""),
        place: Effect.succeed(PLACE),
        load: (address) => Effect.sync(() => void loaded.push(address)),
        reload: Effect.sync(() => {
          const at = loaded.at(-1) ?? "";
          loaded.push(explainedBy(at) ?? at);
        }),
        tell: ({ name, encode }, message) => note(`${name} ${JSON.stringify(encode(message))}`),
        maximize: note("maximize"),
        isPutAway: Effect.sync(() => putAway.has(window.contents)),
        bringUp: Effect.andThen(
          Effect.sync(() => putAway.delete(window.contents)),
          note("up"),
        ),
        chooseFolder: Effect.succeed("/home/kim/work"),
        confirm: (question) =>
          Effect.andThen(
            note(`confirm ${question.message}`),
            Effect.sync(() => confirmAnswer),
          ),
        askLeave: Effect.sync(() => mayLeaveAnswer),
        act: (doing) => note(`does ${doing}`),
        answerMenu: (chosen) => note(`chose ${JSON.stringify(chosen)}`),
        presses: Effect.sync(() => presses),
        close,
      };
      if (reused !== undefined) {
        windows.splice(reusedIndex, 1, { osWindow, options, window, loaded });
        yield* reused.options.hear(WindowEvent.Closed(), reused.window);
      } else {
        windows.push({ osWindow, options, window, loaded });
      }
      return window;
    });
  let made = 0;

  /** Notifications that are shown, by their tags. */
  const notifications = new Map<string, NotificationOptions>();
  const system = ElectronNotifications.of({
    show: (options) => Effect.sync(() => void notifications.set(options.tag, options)),
    close: (tag) => Effect.sync(() => void notifications.delete(tag)),
  });
  let onTray: Effect.Effect<void> | undefined;
  const tray = ElectronTray.of({
    show: ({ onOpen }) =>
      Effect.sync(() => {
        onTray = onOpen;
      }),
    hide: Effect.sync(() => {
      onTray = undefined;
    }),
  });

  const ipc = ElectronIpc.of({
    hear: ({ name, decode }, handle) =>
      Effect.sync(() => {
        listeners.set(name, (said, sender) =>
          Option.match(decode(JSON.parse(said)), {
            onNone: () => Effect.succeed(""),
            onSome: (message) => Effect.as(handle(message, sender), ""),
          }),
        );
      }),
    answer: ({ name, decodeInput, encodeAnswer }, handle) =>
      Effect.sync(() => {
        listeners.set(name, (said, sender) =>
          decodeInput(JSON.parse(said)).pipe(
            Effect.flatMap((input) => handle(input, sender)),
            Effect.flatMap(encodeAnswer),
            Effect.match({ onFailure: () => "refused", onSuccess: (answer) => JSON.stringify(answer) }),
          ),
        );
      }),
  });

  /** What Loft Link is asked, and what it answers by the first word of that. Without any there is none. */
  const link = {
    asked: Array<ReadonlyArray<string>>(),
    answers: new Map<string, ReadonlyArray<LinkAnswer>>(),
    /** What it does before it answers. */
    before: Effect.void,
  };
  const linkProgram = LinkProgram.of({
    isThere: Effect.sync(() => link.answers.size > 0),
    ask: (words) =>
      Stream.suspend(() => {
        link.asked.push(words);
        return Stream.unwrap(
          Effect.map(link.before, () => Stream.fromIterable(link.answers.get(words[0] ?? "") ?? [])),
        );
      }),
  });

  /** What the program of the server is asked, and what it answers by the first word of that. Without any there is none. */
  const local = {
    asked: Array<string>(),
    answers: new Map<string, (words: ReadonlyArray<string>) => ReadonlyArray<LocalServerAnswer>>(),
    /** What it does before it answers, by the first word. */
    before: new Map<string, Effect.Effect<void>>(),
  };
  const serverProgram = ServerProgram.of({
    isThere: Effect.sync(() => local.answers.size > 0),
    ask: (words) =>
      Stream.suspend(() => {
        const [word = ""] = words;
        local.asked.push(word);
        const gate = local.before.get(word) ?? Effect.void;
        return Stream.unwrap(Effect.map(gate, () => Stream.fromIterable(local.answers.get(word)?.(words) ?? [])));
      }),
  });

  /** What was to be put in place as the app ends. */
  const replaced: Array<Replacing> = [];

  const updater = Layer.succeed(
    Updater,
    Updater.of({
      isThere: Effect.succeed(true),
      start: (replacing) => Effect.sync(() => void replaced.push(replacing)),
    }),
  );

  let menus: SystemMenus = { menus: [], servers: [], dock: [] };
  let hearMenu: ((chosen: MenuChosen) => Effect.Effect<void>) | undefined;
  let hearFront: ((contents: number | undefined) => Effect.Effect<void>) | undefined;
  const layer = ownLayers(appUpdates).pipe(
    Layer.provide([Layer.succeed(LinkProgram, linkProgram), Layer.succeed(ServerProgram, serverProgram), updater]),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(ElectronApp, app),
        Layer.succeed(ElectronIpc, ipc),
        Layer.succeed(ElectronNotifications, system),
        Layer.succeed(ElectronTray, tray),
        Layer.succeed(
          ElectronMenu,
          ElectronMenu.of({
            hear: (handle) =>
              Effect.sync(() => {
                hearMenu = handle;
              }),
            show: (next) =>
              Effect.sync(() => {
                menus = next;
              }),
          }),
        ),
        Layer.succeed(
          ElectronShell,
          ElectronShell.of({
            openOutside: (address) => note(`outside ${address}`),
            openFile: (path) => note(`file ${path}`),
          }),
        ),
        windowsLayer ??
          Layer.succeed(
            ElectronWindow,
            ElectronWindow.of({
              open,
              hearFront: (handle) =>
                Effect.sync(() => {
                  hearFront = handle;
                }),
              canShow: Effect.succeed(true),
              screens: Effect.succeed([{ x: 0, y: 0, width: 1920, height: 1080 }]),
            }),
          ),
        Layer.succeed(
          ElectronSession,
          ElectronSession.of({
            guard: () => Effect.void,
            serve: () => Effect.void,
            trust: (partition, { pin, onNext }) =>
              Effect.andThen(
                Effect.sync(() => {
                  nexts.set(partition, onNext);
                  taken.set(partition, pin);
                }),
                note(`takes ${pin} in ${partition}`),
              ),
            pinAt: (origin) => Effect.sync(() => pins.get(origin)),
            forget: (partition) =>
              Effect.suspend(() =>
                stuck.has(partition)
                  ? Effect.fail(new NotForgotten({ partition, cause: new Error("The disk is full") }))
                  : note(`forgot ${partition}`),
              ),
            fetchIn: (partition) => (input, init) => {
              const { href: address, origin } = new URL(input instanceof Request ? input.url : input);
              if (isRefused(partition, pins.get(origin))) {
                return Promise.reject(new TypeError("net::ERR_CERT_AUTHORITY_INVALID"));
              }
              const body = init?.method === "POST" ? new TextDecoder().decode(init.body as Uint8Array) : "";
              if (init?.method === "POST") {
                sent.push({ partition, address, body });
              }
              const answer = answers.get(address);
              return answer === undefined
                ? Promise.reject(new TypeError("net::ERR_CONNECTION_REFUSED"))
                : Promise.resolve(answer instanceof Response ? answer.clone() : answer(body));
            },
          }),
        ),
      ),
    ),
  );

  const choose = (chosen: MenuChosen) => Effect.suspend(() => hearMenu?.(chosen) ?? Effect.void);
  const front = (contents: number | undefined) => Effect.suspend(() => hearFront?.(contents) ?? Effect.void);

  return {
    layer,
    /** What the system shows at the top of the screen. */
    menus: () => menus,
    /** Chooses something there. */
    choose,
    /** Has a window come to the front, by its contents, or none. */
    front,
    newWindow: choose(MenuChosen.NewWindow()),
    otherServer: (contents: number) => Effect.andThen(front(contents), choose(MenuChosen.OtherServer())),
    link,
    local,
    updater,
    replaced,
    noted,
    windows,
    osWindowsOpened: () => osWindowsOpened,
    setConfirm: (answer: boolean) => {
      confirmAnswer = answer;
    },
    /** Has the person press something in all windows. */
    press: () => {
      presses += 1;
    },
    shutDown: () => {
      isShuttingDown = true;
    },
    setMayLeave: (answer: boolean) => {
      mayLeaveAnswer = answer;
    },
    notifications,
    putAway,
    /** What pressing the sign without a window does, while it is there. */
    tray: () => onTray,
    answers,
    sent,
    stuck,
    pins,
    signers,
    nexts,
    /** Has something happen in the window that was opened last. */
    happen: (event: WindowEvent) =>
      Effect.suspend(() => {
        const last = windows.at(-1);
        return last === undefined ? Effect.void : last.options.hear(event, last.window);
      }),
    tellApp: (event: AppEvent) => Effect.suspend(() => hearApp?.(event) ?? Effect.void),
    /** What a page says over a channel, as JSON, and what it is answered. */
    say: (name: string, said: string, sender: Sender) =>
      Effect.suspend(() => listeners.get(name)?.(said, sender) ?? Effect.succeed("nobody")),
  };
};
