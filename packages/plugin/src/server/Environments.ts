import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ProviderId, Template } from "@loft/domain/Template";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound } from "@loft/domain/error";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as HttpClient from "effect/http/HttpClient";

import { Opening } from "../Opening.ts";
import type { EnvironmentProvider, OnPrinted, Program, ProgramStart } from "./EnvironmentProvider.ts";
import type { HostClosed, HostPort, PortClosed, PortConnection } from "./PortConnection.ts";

/** A port that a program listens on, so that others in the same environment can connect to it. */
export interface ListenedPort {
  readonly port: number;
  /** What the program is called, if the system says it: `node`. */
  readonly program: string | undefined;
  /** Whether a command or a shell of the project runs it. */
  readonly isOwn: boolean;
}

/**
 * What came of waking a sandbox for what runs in it:
 * - `Awake`: it can be worked with.
 * - `Full`: as many are awake as may be. Whoever still wants it asks again.
 * - `Archived`: its programs are gone, so it was left there.
 */
export type Woken = { readonly _tag: "Awake" } | { readonly _tag: "Full" } | { readonly _tag: "Archived" };

export interface WayThrough {
  readonly environment: Environment;
  /** As a sentence. */
  readonly whyNot: string | undefined;
}

/**
 * The environments that there are, for a plugin that does something on one that a person chose for it, and what makes
 * them. A provider that comes and goes, such as a server that a person adds, is `put` in a scope of its own.
 */
export class Environments extends Opening<
  Environments,
  EnvironmentProvider,
  {
    readonly get: (id: EnvironmentId) => Effect.Effect<Environment, NotFound>;
    /**
     * Those that a thread has, or without one all that the threads of a project have, and which is meant where none is
     * named: none, if there are several without a main one.
     */
    readonly ofProject: (
      id: ProjectId,
      threadId?: ThreadId,
    ) => Effect.Effect<{ readonly main: Environment | undefined; readonly all: ReadonlyArray<Environment> }>;
    /** Environments a plugin still needs when a project or thread settles. Does not change the idle timeout. */
    readonly inUseOnSettle: (
      inUse: Effect.Effect<ReadonlyArray<EnvironmentId>>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /**
     * Wakes it, if it is a machine that Loft made and that sleeps, and keeps it awake until the scope closes, as a command
     * of an agent does: nothing else here counts as work there. Not for longer than the settings let one command.
     */
    readonly use: (environment: Environment) => Effect.Effect<void, EnvironmentUnavailable, Scope.Scope>;
    /**
     * Wakes a sandbox for a person who comes for what runs in it, and returns once it is awake. However many ask at once,
     * it is woken once. It may go to sleep again after the usual time. Any other environment has nothing to wake.
     */
    readonly wake: (environment: Environment) => Effect.Effect<Woken, EnvironmentUnavailable>;
    /**
     * What `~` is at the beginning of a path that somebody names. Programs may have another home folder there, as on a
     * computer of a person.
     */
    readonly home: (environment: Environment) => Effect.Effect<string, EnvironmentUnavailable>;
    /** Runs a program with plain pipes to it, until the scope closes. */
    readonly open: (
      environment: Environment,
      start: ProgramStart,
      on: OnPrinted,
    ) => Effect.Effect<Program<EnvironmentUnavailable>, EnvironmentUnavailable, Scope.Scope>;
    /**
     * Connects from inside of it to a port that a program there listens on, on that machine alone or for others too, until
     * the scope closes. It asks nobody: whoever calls it knows that the port may be reached.
     */
    readonly connect: (
      environment: Environment,
      port: number,
    ) => Effect.Effect<PortConnection, PortClosed | EnvironmentUnavailable, Scope.Scope>;
    /**
     * Connects from inside of it to another host, until the scope closes. It looks up the name itself, so this may be one
     * that only it knows. It asks nobody either, and wakes nothing.
     */
    readonly reach: (
      environment: Environment,
      to: HostPort,
    ) => Effect.Effect<PortConnection, HostClosed | EnvironmentUnavailable, Scope.Scope>;
    /** All that there are, with why nothing can be reached through one now, as far as that is known without asking it. */
    readonly ways: Effect.Effect<ReadonlyArray<WayThrough>>;
    /**
     * Asks from inside of it, by HTTP, until the scope closes: also what listens on that machine alone. A request that was
     * lost with the connection is not sent again.
     */
    readonly http: (
      environment: Environment,
    ) => Effect.Effect<HttpClient.HttpClient, EnvironmentUnavailable, Scope.Scope>;
    /** The ports that are listened on there now. It wakes nothing. An environment that cannot tell has none. */
    readonly listening: (
      environment: Environment,
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<ListenedPort>, EnvironmentUnavailable>;
    /** Those that a provider made and that are not deleted. It is not to go for good before they are. */
    readonly madeBy: (id: ProviderId) => Effect.Effect<ReadonlyArray<Environment>>;
    /** The templates that a provider makes environments from. */
    readonly templatesOf: (id: ProviderId) => Effect.Effect<ReadonlyArray<Template>>;
  }
>()("@loft/plugin/server/Environments") {}
