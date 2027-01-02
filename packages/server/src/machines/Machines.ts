import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { CopyRule } from "@loft/domain/FileSettings";
import type * as Machine from "@loft/domain/Machine";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { Woken } from "@loft/plugin/server/Environments";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Creation, MachineCall } from "../environments/MachineStore.ts";

/**
 * What is behind the environments that Loft makes, puts to sleep, archives and deletes. What each is and what it should be are rows of the
 * database, and one step after another brings them together; providers only do what a step says.
 *
 * Only what is said here to use a machine wakes it. Whatever else reaches for one that sleeps, such as a look at its
 * terminals, is told so by `EnvironmentConnections`.
 */
export class Machines extends Context.Service<
  Machines,
  {
    /** What can make environments now. */
    readonly providers: Effect.Effect<ReadonlyArray<Machine.ShownProvider>>;
    readonly list: Effect.Effect<ReadonlyArray<Machine.Machine>>;
    /** Attaches it to its project, or to the thread whose agent asks. It is made in the background; the same call of an agent gets the same one. */
    readonly create: (
      input: Machine.NewMachine,
      by?: MachineCall,
      newId?: string,
    ) => Effect.Effect<Environment, NotFound | Rejected>;
    readonly resumeCreation: (by: MachineCall) => Effect.Effect<Creation | undefined>;
    readonly waitToCreate: (
      by: MachineCall,
      input: Machine.NewMachine,
      leave: (write: Effect.Effect<void>) => Effect.Effect<void>,
    ) => Effect.Effect<Environment, NotFound | Rejected>;
    readonly giveTurn: (by: MachineCall) => Effect.Effect<boolean>;
    readonly endCreation: (by: MachineCall, cancel: boolean) => Effect.Effect<void>;
    readonly checkOnSettle: (id: EnvironmentId) => Effect.Effect<void>;
    readonly restOnSettle: (
      projectIds: ReadonlyArray<ProjectId>,
      byOutcome?: ReadonlyMap<ProjectId, number>,
    ) => Effect.Effect<void>;
    /** Environments a plugin still needs when a project or thread settles. Does not change the idle timeout. */
    readonly inUseOnSettle: (
      inUse: Effect.Effect<ReadonlyArray<EnvironmentId>>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    /**
     * Wakes the machine if it sleeps, and keeps it awake until the scope closes, but not for longer than the settings
     * let one command. Returns once it can be worked with. Nothing for an environment that Loft did not make.
     */
    readonly use: (environment: Environment) => Effect.Effect<void, EnvironmentUnavailable, Scope.Scope>;
    /**
     * Wakes it for a person who comes for what runs in it, and returns once it is awake. It is not held, and one whose
     * programs are gone with its archive stays there.
     */
    readonly wake: (environment: Environment) => Effect.Effect<Woken, EnvironmentUnavailable>;
    /** Fails if what made it is away or turned off, so that nobody is asked for what cannot work. It wakes nothing. */
    readonly mayBeReached: (environment: Environment) => Effect.Effect<void, EnvironmentUnavailable>;
    /** The ways to give a command there a credential; for any environment. */
    readonly gives: (environment: Environment) => Effect.Effect<ReadonlyArray<Machine.CredentialWay>>;
    /** Whether files that agents show from there are copied; for any environment. */
    readonly copies: (environment: Environment) => Effect.Effect<CopyRule>;
    /** A silent background command keeps its machine awake only during agent turns. */
    readonly watch: (environment: Environment, projectId: ProjectId) => Effect.Effect<void, never, Scope.Scope>;
    /** Somebody works there, though nothing runs that `use` knows of. It wakes nothing. */
    readonly touch: (environment: Environment) => Effect.Effect<void>;
    /** Returns when it is not awake any more; never for an environment that Loft did not make. */
    readonly slept: (environment: Environment) => Effect.Effect<void>;
    /** Waits for as long as it sleeps, and answers whether what ran there before may still do. */
    readonly rested: (environment: Environment) => Effect.Effect<boolean>;
    readonly update: (id: EnvironmentId, change: Machine.UpdateMachine) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Makes it larger or smaller, and answers what that costs or has cost. If it is more than it may, or with `ask`, nothing
     * is changed.
     */
    readonly resize: (
      id: EnvironmentId,
      change: Machine.ResizeMachine,
    ) => Effect.Effect<Machine.ResizeCost, NotFound | Rejected>;
    /** Brings it to what its template says by now. One that is made anew for that is on its way once this returns. */
    readonly renew: (
      id: EnvironmentId,
      change: Machine.RenewMachine,
    ) => Effect.Effect<Machine.RenewCost, NotFound | Rejected>;
    /** With all that is in it. */
    readonly remove: (id: EnvironmentId) => Effect.Effect<void, NotFound>;
    /**
     * Has the server do this to all of them, whoever is there to see it. What cannot be done says why in its `queued`. Sent
     * again with the same `newId`, it changes none a second time.
     */
    readonly changeMany: (change: Machine.ChangeMany & { readonly newId?: string }) => Effect.Effect<void>;
    /** What has not begun by now does not, and what was refused is forgotten. */
    readonly stopMany: (ids: ReadonlyArray<EnvironmentId>) => Effect.Effect<void>;
    /** Whether one of that name was here, and is deleted. */
    readonly isDeleted: (projectId: ProjectId, name: string) => Effect.Effect<boolean>;
    /** An agent that was refused one needs it no more: it is done, or was stopped. */
    readonly needsNone: (id: ThreadId) => Effect.Effect<void>;
    /** Does what is due, and compares all with what providers have. It happens by itself every minute too. */
    readonly look: Effect.Effect<void>;
  }
>()("@loft/server/machines/Machines") {}
