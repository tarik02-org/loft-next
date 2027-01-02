import { PersistenceError, RunnerUnavailable } from "effect/cluster/ClusterError";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const isFailure = Schema.is(PersistenceError);

/** Whether another server could not be reached. `transport.ts` says that once, for all who ask it. */
export const isNeighborGone = (error: unknown): boolean => isFailure(error) && RunnerUnavailable.is(error.cause);

/** Says what did not work with another server, and only to who looks closely if the server is gone. */
export const sayRemote = (said: string, error: { readonly _tag: string }, fields: Readonly<Record<string, string>>) =>
  (isNeighborGone(error) ? Effect.logDebug : Effect.logWarning)(said, { ...fields, reason: error._tag });
