import type { ModelId } from "@loft/domain/Model";
import type { HealthKey, ProviderIssue } from "@loft/domain/ProviderHealth";
import type { FailureKind, PendingFailover, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

export interface Timing {
  readonly retryAfter?: number | undefined;
  readonly resetsAt?: number | undefined;
}

export type Issue = ProviderIssue & { readonly resetsAt?: number };

export type Reservation =
  | { readonly _tag: "Blocked"; readonly issue: Issue; readonly previousOwner?: true }
  | {
      readonly _tag: "Reserved";
      readonly healthy: Effect.Effect<void>;
      readonly failed: (kind: FailureKind, timing?: Timing) => Effect.Effect<ProviderIssue | undefined>;
      readonly release: Effect.Effect<void>;
    };

export interface Health {
  readonly blocked: (model: ModelId) => Effect.Effect<Issue | undefined>;
  readonly answered: (id: ThreadId) => Effect.Effect<void>;
  /** For a thread, or for something else that asks once, by an ID of its own. */
  readonly reserve: (model: ModelId, by: string) => Effect.Effect<Reservation, never, Scope.Scope>;
  readonly list: Effect.Effect<ReadonlyArray<ProviderIssue>>;
  readonly restore: (pending: PendingFailover) => Effect.Effect<ProviderIssue | undefined>;
  readonly reset: (key: HealthKey) => Effect.Effect<void>;
  /** Run inside the wait reset transaction. Only the local implementation has work left after commit. */
  readonly resetWithWaits: (key: HealthKey) => Effect.Effect<Effect.Effect<void>>;
  readonly resetIfCurrent: (issue: ProviderIssue) => Effect.Effect<void>;
}

export class ProviderHealth extends Context.Service<ProviderHealth, Health>()(
  "@loft/server/providers/ProviderHealth",
) {}
