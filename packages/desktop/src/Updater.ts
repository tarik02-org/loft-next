import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PlatformError } from "effect/PlatformError";
import * as Schema from "effect/Schema";

export class UpdaterNotStarted extends Schema.TaggedError<UpdaterNotStarted>()("UpdaterNotStarted", {
  cause: Schema.Defect(),
}) {}

export interface Replacing {
  /** The folder of the app, which on a Mac is the app itself. */
  readonly app: string;
  /** Its program, from there. */
  readonly program: string;
  /** The new app, or on Windows its installer. */
  readonly with: string;
  /** Beside the app, for all that is there until the new one runs. */
  readonly folder: string;
  /** Else it is only seen whether the new one runs. */
  readonly opens: boolean;
}

/** The program that puts a newer app in place, and takes the one before back: `crates/cli/src/replace.rs`. */
export class Updater extends Context.Service<
  Updater,
  {
    readonly isThere: Effect.Effect<boolean>;
    /** It goes on once the app has ended, by itself. */
    readonly start: (replacing: Replacing) => Effect.Effect<void, PlatformError | UpdaterNotStarted>;
  }
>()("@loft/desktop/Updater") {}
