import type { ShellApp } from "@loft/domain/Shell";
import type { UpdateMode } from "@loft/domain/Update";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

/** Newer versions of the app itself, which it looks for, gets, and has put in its place. */
export class AppUpdates extends Context.Service<
  AppUpdates,
  {
    /** What the person is shown; nothing where the app can't update itself. */
    readonly now: Effect.Effect<ShellApp | undefined>;
    readonly changes: Stream.Stream<void>;
    /** Looks by itself until the scope closes, as far as the person wants that. */
    readonly begin: Effect.Effect<void, never, Scope.Scope>;
    readonly check: Effect.Effect<void>;
    readonly choose: (mode: UpdateMode) => Effect.Effect<void>;
    /** Gets the newer one. Answers whether it only has to be put in place. */
    readonly get: Effect.Effect<boolean>;
    /** Has the newer one take the place of the app once this has ended, and opens it. Without it the app starts again. */
    readonly replace: Effect.Effect<void>;
    /** As the app ends: what is ready takes its place, and nobody waits for that. */
    readonly finish: Effect.Effect<void>;
  }
>()("@loft/desktop/AppUpdates") {}
