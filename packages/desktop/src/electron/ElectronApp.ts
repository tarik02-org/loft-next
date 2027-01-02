import type { Chosen } from "@loft/domain/Theme";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** One of the program's processes is no more, whether it crashed or ended as it should. */
export interface ProcessGone {
  /** `Page`, or what Electron calls it, such as `GPU`. */
  readonly process: string;
  readonly name?: string;
  readonly reason: string;
  readonly exitCode: number;
  /** All of the address that a page was at, so with secrets that may be in it. */
  readonly address?: string;
}

/** What happens to the program, and not to a window. */
export type AppEvent = Data.TaggedEnum<{
  /** The system has a link for it. A Mac may tell so before it is ready. */
  LinkOpened: { readonly url: string };
  /** Somebody has started it again, with these arguments. */
  StartedAgain: { readonly args: ReadonlyArray<string> };
  /** Its icon was pressed. */
  Activated: {};
  LastWindowClosed: {};
  ProcessGone: ProcessGone;
  /** It is about to end, and waits until who hears this has called `quit`. */
  Ending: {};
}>;
export const AppEvent = Data.taggedEnum<AppEvent>();

/** The program as Electron has it. */
export class ElectronApp extends Context.Service<
  ElectronApp,
  {
    readonly isMac: boolean;
    readonly isWindows: boolean;
    readonly dataFolder: Effect.Effect<string>;
    /** That of the person. */
    readonly homeFolder: Effect.Effect<string>;
    /** Where the package has what it brings beside the shell. */
    readonly resources: Effect.Effect<string>;
    /** Where it has the terms of all that is in Chromium. */
    readonly chromiumLicenses: Effect.Effect<string>;
    /** The file that the system has started. */
    readonly program: Effect.Effect<string>;
    /** What it was started with. */
    readonly args: Effect.Effect<ReadonlyArray<string>>;
    readonly versions: Effect.Effect<{ readonly app: string; readonly electron: string; readonly system: string }>;
    /** Has a crash of any process leave a minidump on this computer, from now on. */
    readonly keepDumps: Effect.Effect<void>;
    /** Keeps it out of sight, and away from the data of the person. */
    readonly hide: Effect.Effect<void>;
    /** Whether no other one runs on the same data. */
    readonly isOnlyOne: Effect.Effect<boolean>;
    /** Says what Chromium hears only before it begins, so before it is `ready`. */
    readonly prepare: (options: {
      /** Of the shell's own pages. */
      readonly scheme: string;
      /** Origins without encryption that count as if they had it. */
      readonly trusted: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
    readonly ready: Effect.Effect<void>;
    readonly hear: (handle: (event: AppEvent) => Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>;
    /** Has the system open links with this scheme here. */
    readonly takeLinks: (scheme: string) => Effect.Effect<void>;
    readonly showMode: (mode: Chosen["mode"]) => Effect.Effect<void>;
    readonly showUnread: (count: number) => Effect.Effect<void>;
    readonly quit: Effect.Effect<void>;
    /** Whether it ends because the person has said so: the system isn't shutting down, and the app doesn't begin anew. */
    readonly isEndedByPerson: Effect.Effect<boolean>;
    /** Begins anew with these arguments, once this one has ended. */
    readonly restart: (args: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("@loft/desktop/electron/ElectronApp") {}
