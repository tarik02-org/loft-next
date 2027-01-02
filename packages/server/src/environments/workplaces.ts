import { closeTerminal, Connection, listTerminals, RemoteExecutionEnv } from "@earendil-works/pi-env";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import type { OnPrinted, Program, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import { unavailableBy } from "@loft/plugin/server/EnvironmentProvider";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { makeDaemons } from "./daemons.ts";
import type { FilesOfPlace } from "./EnvironmentFiles.ts";
import { NOT_FOUND, NOT_RUNNABLE } from "./EnvironmentProgramsLive.ts";
import { SCOPE } from "./EnvironmentTerminalsLive.ts";
import { unconnected } from "./failures.ts";
import type { Inside } from "./inside.ts";
import { makeRunningPrograms } from "./runningPrograms.ts";

/** Where Loft works in a machine by itself: before others may come there, and after they may not any more. */
export interface Workplace {
  readonly files: FilesOfPlace;
  /** The full path of a folder as a template names it. */
  readonly pathOf: (folder: string) => string;
  /** Runs a program in the home folder to its end, with the beginning of what it printed. */
  readonly run: (
    argv: ReadonlyArray<string>,
    timeout?: Duration.Duration,
  ) => Effect.Effect<{ readonly exitCode: number; readonly text: string; readonly error: string }, ProviderError>;
  /** Starts one in the home folder that is read and written until the scope closes. */
  readonly start: (argv: ReadonlyArray<string>, on: OnPrinted) => Effect.Effect<Program, ProviderError, Scope.Scope>;
  /** Those of these programs that are not there. */
  readonly missing: (programs: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, ProviderError>;
  /** Ends all terminals that Loft has there, and what runs in them. */
  readonly endTerminals: Effect.Effect<void, ProviderError>;
}

/** Goes into a machine that is awake at its provider, by a connection of its own, until the scope closes. */
export const makeWorkplaces = Effect.fn("makeWorkplaces")(function* () {
  const daemons = yield* makeDaemons();
  const programs = yield* makeRunningPrograms();

  return Effect.fn("workIn")(function* (
    inside: Inside,
    { id, name }: { readonly id: EnvironmentId; readonly name: string },
  ) {
    const environment: Environment = { id, name, target: { _tag: "Local" }, zones: NO_ZONE };
    const connection = yield* Effect.acquireRelease(
      Effect.sync(() => new Connection({ transport: daemons.transport(Effect.succeed(inside)) })),
      (made) => Effect.promise(() => made.close()),
    );
    const ask = <A>(use: () => Promise<A>) =>
      Effect.catchTag(
        Effect.tryPromise({ try: use, catch: unconnected(environment) }),
        "EnvironmentUnavailable",
        unavailableBy,
      );
    const { home, os } = yield* ask(() => connection.info());
    const opened = { connection, home, personHome: home, os };
    const run: Workplace["run"] = (argv, timeout = Duration.minutes(1)) =>
      Effect.catchTag(
        programs.print(opened, environment, argv, {
          cwd: "~",
          timeout,
          maxSize: 10_000,
        }),
        ["EnvironmentUnavailable", "FileFailed"],
        unavailableBy,
      );
    const start: Workplace["start"] = (argv, on) =>
      programs.start(opened, environment, { argv }, on).pipe(
        Effect.map((program) => ({
          ...program,
          exited: Effect.catchTag(program.exited, "EnvironmentUnavailable", unavailableBy),
        })),
        Effect.catchTag(["EnvironmentUnavailable", "FileFailed"], unavailableBy),
      );
    const workplace: Workplace = {
      files: new RemoteExecutionEnv({ connection, id: `loft:${id}`, cwd: home }),
      pathOf: (folder) => PosixPath.expandHome(folder, home),
      run,
      start,
      missing: (names) =>
        Effect.filter(
          names,
          (one) =>
            Effect.map(run([one, "--version"]), ({ exitCode }) => exitCode === NOT_FOUND || exitCode === NOT_RUNNABLE),
          { concurrency: "unbounded" },
        ),
      endTerminals: Effect.flatMap(
        ask(() => listTerminals(connection, SCOPE)),
        Effect.forEach((terminal) => ask(() => closeTerminal(connection, SCOPE, terminal.id)), { discard: true }),
      ),
    };
    return workplace;
  });
});
