import type { ShellChosen, ShellDoing, ShellMenu } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { News } from "../contract.ts";
import type { Area, Place } from "../Kept.ts";
import type { Question } from "../leaving.ts";

/** What happens in a window. What Electron has to be told at once is decided by its options. */
export type WindowEvent = Data.TaggedEnum<{
  /** Its page wants another window for an address, which it never gets by itself. */
  Asked: { readonly address: string };
  /** Its page was not let go to an address. */
  HeldBack: { readonly address: string };
  /** Another page begins. */
  Began: {};
  /** A page came, with this status of HTTP. */
  Arrived: { readonly address: string; readonly status: number };
  /** One did not come, for what Chromium says. */
  Failed: { readonly address: string; readonly said: string };
  /** The process of its page has died, and left the window empty. `ComingBackLive` sees to it for all windows. */
  Died: { readonly address: string };
  /** The person wants a menu on a text, which the page is to draw. */
  MenuWanted: { readonly menu: ShellMenu };
  /** And here the menu of the app, which the page draws. */
  AppMenuWanted: {};
  Closing: { readonly place: Place };
  /** The last thing there is of it. */
  Closed: {};
}>;
export const WindowEvent = Data.taggedEnum<WindowEvent>();

export interface OpenWindow {
  /** The number of its contents, by which a sender is known. */
  readonly contents: number;
  readonly address: Effect.Effect<string>;
  readonly place: Effect.Effect<Place>;
  /** Begins to load a page; how that goes is an event. */
  readonly load: (address: string) => Effect.Effect<void>;
  /** Loads its page again, also one that has died. */
  readonly reload: Effect.Effect<void>;
  readonly tell: <Message>(news: Pick<News<Message>, "name" | "encode">, message: Message) => Effect.Effect<void>;
  readonly maximize: Effect.Effect<void>;
  /** Whether the person has closed it, and its page goes on. */
  readonly isPutAway: Effect.Effect<boolean>;
  /** Out of the dock, or from where it was put away, and before all others. */
  readonly bringUp: Effect.Effect<void>;
  /** Has the person choose a folder by a dialog of the system over it; nothing if they choose none. */
  readonly chooseFolder: Effect.Effect<string | null>;
  /** Asks the person to confirm a privileged action via a native dialog over this window. */
  readonly confirm: (question: Question) => Effect.Effect<boolean>;
  /** Runs the page's beforeunload check when leaving it in-place; false means the person chose to stay. */
  readonly askLeave: Effect.Effect<boolean>;
  /** Does what the person has chosen in the menu that was wanted last. Another time it does nothing. */
  readonly answerMenu: (chosen: ShellChosen) => Effect.Effect<void>;
  /** Does what the person has chosen in the menu of the app that the page draws. */
  readonly act: (doing: ShellDoing) => Effect.Effect<void>;
  /** When the person has last pressed a key or a button in it, in epoch milliseconds; zero if never. */
  readonly pressedAt: Effect.Effect<number>;
  readonly close: Effect.Effect<void>;
}

export interface WindowOptions extends Partial<Area> {
  /** Reuses an existing OS window in-place when its frame matches, avoiding close/reopen flicker. */
  readonly reuse?: OpenWindow | undefined;
  readonly partition: string;
  readonly width: number;
  readonly height: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  /** The page fills it to its edges, with the buttons of the system over it. */
  readonly isFrameless: boolean;
  readonly preload?: "appPreload" | "pagePreload";
  readonly args?: ReadonlyArray<string>;
  /** Whether its page may go to an address. Electron waits for the answer, so it is no effect. */
  readonly mayGo: (address: string) => boolean;
  /**
   * What the person is asked where the page at an address is not ready to go, also when the window closes. Without a
   * question it goes. Electron waits for the answer, so this is no effect either.
   */
  readonly beforeLeaving?: (address: string) => Question | undefined;
  /**
   * Whether the person only puts it away as they close it, and its page goes on. Electron waits for the answer. It goes
   * all the same with the program, and where the shell closes it.
   */
  readonly isOnlyHidden?: () => boolean;
  /** Opens a way to another server, which is offered in place of a page that keeps dying. */
  readonly otherServer?: Effect.Effect<void>;
  /** Whether its page draws the menus of its texts. Else they are the system's. Electron waits for the answer. */
  readonly drawsMenus?: () => boolean;
  /** The same of the menu of the app. */
  readonly drawsAppMenu?: () => boolean;
  readonly hear: (event: WindowEvent, window: OpenWindow) => Effect.Effect<void>;
}

/** The windows of the program. What belongs to one goes as it closes. */
export class ElectronWindow extends Context.Service<
  ElectronWindow,
  {
    /** Opens a window without a page. All close with the scope of the layer. */
    readonly open: (options: WindowOptions) => Effect.Effect<OpenWindow>;
    /**
     * Hears which window has come to the front, by its contents, until the scope closes. Nothing is for one that has gone
     * and left none there. In another program, the last one stays.
     */
    readonly hearFront: (
      handle: (contents: number | undefined) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /** Whether a page comes, which nobody sees. */
    readonly canShow: Effect.Effect<boolean>;
    /** The areas of the screens in which windows can be. */
    readonly screens: Effect.Effect<ReadonlyArray<Area>>;
  }
>()("@loft/desktop/electron/ElectronWindow") {}
