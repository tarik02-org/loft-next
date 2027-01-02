import type { ShellGiven, ShellMessage, ShellTaken } from "@loft/domain/Shell";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

import type { Server } from "./address.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import type { Sender } from "./hearing.ts";
import type { Link } from "./link.ts";
import type { ServerProblem } from "./ServerProblem.ts";

/** The windows with the app of a server in them. */
export class Apps extends Context.Service<
  Apps,
  {
    /** Starts again when Chromium needs a new trust policy, and goes on with the server; or not, if the person objects. */
    readonly restart: (server: Server, from: OpenWindow, next?: Link) => Effect.Effect<boolean>;
    /** Replaces the view that asked for this server. */
    readonly change: (server: Server, reuse: OpenWindow | undefined, path?: string) => Effect.Effect<void>;
    readonly close: (server: Server) => Effect.Effect<boolean>;
    /**
     * Stops the server on this computer, and has all its windows ask for a server instead. Answers whether it was begun:
     * the person may want to stay in one of them.
     */
    readonly stopLocal: Effect.Effect<boolean>;
    /** Deletes the server on this computer with all that it keeps, after which the app knows nothing of it. */
    readonly deleteLocal: Effect.Effect<void, ServerProblem>;
    /**
     * Goes where a link leads, in the window that is there. A server that the person has not connected to is only
     * offered: whoever wrote the link would else choose where they enter their password.
     */
    readonly openLink: (link: Link) => Effect.Effect<void>;
    /** Shows what there is, or begins with the server that was open last. */
    readonly openLast: Effect.Effect<void>;
    /** As the app starts: what was open before it was updated, or the server that was open last. */
    readonly openAgain: Effect.Effect<void>;
    /** Does what a server's page tells, if it is one. */
    readonly hear: (message: ShellMessage, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page wants to know of this computer. */
    readonly hearHeeding: (heeds: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page wants to know of saved servers and local server status. */
    readonly hearHeedingDesktop: (heeds: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page draws the menus of its fields. */
    readonly hearMenus: (hasMenus: boolean, sender: Sender) => Effect.Effect<void>;
    /** Hears whether a server's page has the menu of the app. */
    readonly hearAppMenu: (hasMenu: boolean, sender: Sender) => Effect.Effect<void>;
    /** Has the system's menu go by the window in front, and do what is chosen there, until the scope closes. */
    readonly serveMenu: Effect.Effect<void, never, Scope.Scope>;
    /** Tells of this computer those that want to know. */
    readonly tellComputer: Effect.Effect<void>;
    /** Tells of saved servers and local server status those that want to know. */
    readonly tellDesktop: Effect.Effect<void>;
    /** Tells the same pages of newer versions of the app. */
    readonly tellUpdates: Effect.Effect<void>;
    // Answered with nothing if the sender is no page of a server.
    /** Has agents of the server read what is at a path, which is what the person gave to its page. */
    readonly give: (path: string, sender: Sender) => Effect.Effect<Option.Option<ShellGiven>>;
    readonly takeBack: (path: string, mayEnd: boolean, sender: Sender) => Effect.Effect<Option.Option<ShellTaken>>;
    /** Hears whether a server's page goes to places by itself. */
    readonly hearFollowing: (follows: boolean, sender: Sender) => Effect.Effect<void>;
  }
>()("@loft/desktop/Apps") {}
