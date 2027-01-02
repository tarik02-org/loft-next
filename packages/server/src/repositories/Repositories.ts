import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import type { RepositoryId, RepositoryProblem } from "@loft/domain/Repository";
import type { Checkouts } from "@loft/plugin/server/Checkouts";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { PlacedCheckout } from "./CheckoutStore.ts";

/** Where an agent has worked. */
export interface Trace {
  /** The environment by its name; without it, the one that is meant then: `environmentMeant`. */
  readonly at: string | undefined;
  /** Folders, or files in them. Those that are not full paths start at the home folder. */
  readonly paths: ReadonlyArray<string>;
}

export interface Checkout {
  /** Its top folder. */
  readonly path: string;
  /** Where it is from, without a password. */
  readonly remote: string | null;
}
export interface CheckoutThere extends Checkout {
  readonly environmentId: EnvironmentId;
}

/** How a checkout stands. */
export interface Head {
  /** None while there is none. */
  readonly branch: string | null;
  /** The last one, with when it was made; none before the first. */
  readonly commit: { readonly id: string; readonly subject: string; readonly at: number } | null;
  /** How many files are not committed as they are. A folder that git does not know is one. */
  readonly uncommitted: number;
  /** When git said so, in milliseconds since the epoch. */
  readonly at: number;
}

/** Where a checkout is from, and the zone of a project that has it. */
export interface RemoteInZone {
  readonly zoneId: ZoneId;
  readonly remote: string;
}

/** Checkouts in environments. Git runs in the environment. */
export class Repositories extends Context.Service<
  Repositories,
  {
    /** The checkout that a folder is in, or a file's; nothing if it is in none. */
    readonly around: (environment: Environment, path: string) => Effect.Effect<Checkout | undefined>;
    /** The same, asked anew, with what git says if there is none. */
    readonly look: (
      environment: Environment,
      path: string,
    ) => Effect.Effect<Checkout, RepositoryProblem | EnvironmentUnavailable>;
    /**
     * Those in environments that are attached that the project has to do with: its folders, and wherever its agents have
     * been, whether anybody was told of it or not.
     */
    readonly checkouts: (id: ProjectId) => Effect.Effect<ReadonlyArray<CheckoutThere>>;
    /** Those of all projects in these environments. */
    readonly at: (ids: ReadonlyArray<EnvironmentId>) => Effect.Effect<ReadonlyArray<PlacedCheckout>>;
    /** From where all checkouts are that projects have to do with: these and those directly inside them, or all. */
    readonly remotes: (within?: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlyArray<RemoteInZone>>;
    /** The one that is checked out; none while there is none. */
    readonly branch: (
      checkout: Pick<CheckoutThere, "environmentId" | "path">,
    ) => Effect.Effect<string | null, NotFound | RepositoryProblem | EnvironmentUnavailable>;
    /**
     * How one stood within the last minute, or as it was known last if its environment does not answer soon. For whoever
     * looks often: git is not asked for each. Nothing if it was never known.
     */
    readonly head: (checkout: Pick<CheckoutThere, "environmentId" | "path">) => Effect.Effect<Head | undefined>;
    /** How it stood when somebody last asked for `head`: nobody is asked now, and no sandbox woken. */
    readonly lastHead: (checkout: Pick<CheckoutThere, "environmentId" | "path">) => Effect.Effect<Head | undefined>;
    /** Looks for checkouts there, in its own time, and remembers them. */
    readonly notice: (id: ProjectId, trace: Trace) => Effect.Effect<void>;
    /** Waits until it was looked at all that was noticed of the project so far. */
    readonly noticed: (id: ProjectId) => Effect.Effect<void>;
    /** Runs a program at the top of one. */
    readonly run: Checkouts["Service"]["run"];
    /** Which of these paths in it git leaves out. */
    readonly ignored: (
      id: RepositoryId,
      paths: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlySet<string>, NotFound | RepositoryProblem | EnvironmentUnavailable>;
  }
>()("@loft/server/repositories/Repositories") {}
