import type * as Effect from "effect/Effect";
import type {
  ShellAppMenu,
  ShellBridge,
  ShellChosen,
  ShellComputer,
  ShellDesktop,
  ShellDoing,
  ShellLocalAction,
  ShellMenu,
  ShellMenuNews,
  ShellNotification,
} from "@loft/domain/Shell";
import type { Chosen } from "@loft/domain/Theme";
import type { UpdateMode } from "@loft/domain/Update";
import type { HotkeyChord, HotkeyPlatform } from "@tanstack/react-hotkeys";

/** Notifications that the page has shown by what it runs in, for as long as it is open. */
export interface Notifier {
  /** Whether the person wants them here. */
  readonly isOn: () => boolean;
  readonly turn: (isOn: boolean) => void;
  /** All that there is to notify of now; nothing where nobody is to be told here. */
  readonly tell: (all: ReadonlyArray<ShellNotification> | null) => void;
  readonly show: (one: ShellNotification) => void;
  /** Calls it when the system shows none, until what it answers is called. */
  readonly onRefused: (heed: () => void) => () => void;
}

/** The computer that the app runs on, where agents could work on it. */
export interface HostComputer {
  /** Hears what there is to know of it, until what it answers is called. Nothing where agents cannot work on it. */
  readonly heed: (heed: (now: ShellComputer | null) => void) => () => void;
  /** Where a file is there that the person gave to the page; nothing where nobody can tell. */
  readonly pathOf: (file: File) => string | undefined;
  /** Has agents read a file or a folder where it is, that the person gave to the page. */
  readonly give: ShellBridge["give"];
  readonly takeBack: ShellBridge["takeBack"];
  /** Asks for the window in which the person chooses what agents get of it. `word` is of an invitation. */
  readonly choose: (word: string | null) => void;
}

/** The menus of texts, where the page can draw them itself and lose nothing by it. */
export interface TextMenus {
  /** Hears of each that a person asks for, where the page has let the event through, until what it answers is called. */
  readonly heed: (heed: (menu: ShellMenu) => void) => () => void;
  /** Does what they have chosen in the last one, once. */
  readonly choose: (chosen: ShellChosen) => void;
}

/** The menu of the app, as far as it is the shell's. */
export interface HostAppMenu {
  /** What the system shows while this window is in front; nothing for the default one. */
  readonly tell: (menu: ShellAppMenu | null) => void;
  /** With `draws`, the page is asked by Alt to open its own. */
  readonly heed: (heed: (news: ShellMenuNews) => void, draws: boolean) => () => void;
  /** Does what the person has chosen where the page draws the menu. */
  readonly does: (doing: ShellDoing) => void;
}

/** Saved servers and the local Loft server on this computer, when running in the desktop shell. */
export interface HostDesktop {
  readonly heed: (heed: (now: ShellDesktop) => void) => () => void;
  readonly switchServer: (server: string) => void;
  readonly localAction: (action: ShellLocalAction) => void;
  readonly setAskOnLaunch: (ask: boolean) => void;
  readonly updateApp: (doing: "check" | "update") => void;
  readonly setAppUpdates: (mode: UpdateMode) => void;
}

/**
 * What the app asks of the place that it runs in, where a browser and the desktop shell differ. All that both do alike,
 * such as the clipboard, downloads and links that open a page of their own, the app does as on any page.
 */
export interface Host {
  /** Those that it uses itself, and tells no page. */
  readonly keptKeys: (platform: HotkeyPlatform) => ReadonlyArray<HotkeyChord>;
  /** Whether it can be asked for a passkey. */
  readonly hasPasskeys: () => boolean;
  /** Whether a project can be hidden by `content-visibility`, which saves most of the work, and the page lives on. */
  readonly canSkipHidden: boolean;
  /** Whether only a service worker can open the app while the server is away. */
  readonly needsWorker: boolean;
  /** Whether the page itself turns two-finger horizontal trackpad swipes into history navigation. */
  readonly swipesHistory: boolean;
  /** Where no push service brings them. */
  readonly notifier: Notifier | undefined;
  /** Only the shell has one. */
  readonly computer: HostComputer | undefined;
  /** Saved servers and local server controls; only the desktop shell has them. */
  readonly desktop: HostDesktop | undefined;
  /**
   * Only the shell has them. The menu of a browser corrects words, fills in passwords and pastes without asking, which a
   * page cannot, so there it stays.
   */
  readonly textMenus: TextMenus | undefined;
  /** Only the shell has one. */
  readonly appMenu: HostAppMenu | undefined;
  /** Tells how many things wait for the person, outside of the page too. */
  readonly showUnread: (count: number) => void;
  /** Has what is around the page go by the mode that is on. */
  readonly showMode: (mode: Chosen["mode"]) => void;
  /** Signs the person in without a password, where Loft is on this computer and so is what the app runs in. */
  readonly signInHere: (() => void) | undefined;
  /** Asks for another server, where that is not said by an address above the page. */
  readonly askForServer: (() => void) | undefined;
  /** Shows the terms of what the app runs in, where that is Loft's own and not a browser. */
  readonly showLicenses: (() => void) | undefined;
  /** Has links that were opened elsewhere go to a path of the app, until what it answers is called. */
  readonly followLinks: (go: (path: string) => void) => () => void;
  /**
   * Goes to the page of a service to sign in on, which leads back into the app. Where the app is left for that, it is over
   * only if the person comes back to it as it was.
   */
  readonly signInAt: (address: string) => Effect.Effect<void>;
  /** Whether that opens beside the app, which stays as it is meanwhile. */
  readonly signsInBeside: boolean;
  /** Has the person asked before the page goes while `isBusy`, until what it answers is called. */
  readonly askBeforeLeaving: (isBusy: () => boolean) => () => void;
}
