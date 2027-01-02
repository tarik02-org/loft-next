import { inserted } from "@loft/database/statements";
import { makeAtomically, orDieAway, rows } from "@loft/database/Store";
import { databaseNow } from "@loft/database/time";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { isProviderFailure, ProviderIssue } from "@loft/domain/ProviderHealth";
import type { HealthKey } from "@loft/domain/ProviderHealth";
import type { FailureKind, PendingFailover, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { clustered } from "../cluster/config.ts";
import { ProviderHealth } from "./ProviderHealth.ts";
import type { Health, Issue, Reservation, Timing } from "./ProviderHealth.ts";

const deadline = (now: number, failures: number, { retryAfter, resetsAt }: Timing) => {
  const told = Math.max(now + (retryAfter ?? 0), resetsAt ?? 0);
  if (Number.isFinite(told) && told > now) {
    return told;
  }

  const minutes = failures === 1 ? 5 : failures === 2 ? 15 : 30;
  return now + Duration.toMillis(Duration.minutes(minutes));
};

const at = (issue: Issue, now: number): Issue =>
  issue.until !== null && issue.until <= now ? { ...issue, state: "half_open" } : issue;

class Attempt extends Schema.Class<Attempt, { readonly brand: unique symbol }>("Attempt")({
  id: Schema.String,
  owner: Schema.String,
  expires: Schema.Finite,
}) {}

const CircuitRow = Schema.Union([
  Schema.TaggedStruct("Provider", { issue: ProviderIssue }),
  Schema.TaggedStruct("Model", {
    model: Schema.String,
    active: Schema.Array(Attempt),
    probing: Schema.NullOr(Schema.String),
    issue: Schema.NullOr(Schema.Struct({ ...ProviderIssue.fields, resetsAt: Schema.optionalKey(Schema.Finite) })),
  }),
]);
const stateRows = rows(Schema.Struct({ circuits: Schema.Array(CircuitRow), now: Schema.Finite }));

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(CircuitRow)));

interface Circuit {
  active: Array<Attempt>;
  probing: string | null;
  issue: Issue | null;
}

class State {
  readonly auth = new Map<string, Issue>();
  readonly models = new Map<string, Circuit>();

  lookup({ provider, model }: HealthKey) {
    return model === null
      ? this.auth.get(provider)
      : partsOf(model).provider === provider
        ? (this.models.get(model)?.issue ?? undefined)
        : undefined;
  }

  blocking(model: ModelId, now: number) {
    const broken = this.auth.get(partsOf(model).provider);
    const circuit = this.models.get(model);
    if (broken !== undefined || circuit === undefined || circuit.issue === null) {
      return broken;
    }

    const issue = at(circuit.issue, now);
    return issue.state === "half_open" && circuit.probing === null ? undefined : issue;
  }

  snapshot() {
    const all = Array.from(this.auth.values(), (issue) => CircuitRow.make({ _tag: "Provider", issue }));
    for (const [model, circuit] of this.models) {
      if (circuit.active.length > 0 || circuit.issue !== null) {
        all.push({ _tag: "Model", model, ...circuit });
      }
    }

    return all;
  }
}

type Access = <A>(update: (state: State, now: number, expires: number) => A, readOnly?: boolean) => Effect.Effect<A>;

const database = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const transaction = yield* makeAtomically();

  const access: Access = (update, readOnly = false) =>
    Effect.gen(function* () {
      if (!readOnly) {
        yield* sql`SELECT 1 FROM provider_health WHERE singleton FOR UPDATE`;
      }

      const row = yield* inserted(
        stateRows(sql`
          SELECT circuits, (extract(epoch FROM ${databaseNow}) * 1000)::float8 AS now
          FROM provider_health WHERE singleton
        `),
      );

      const state = new State();
      for (const entry of row.circuits) {
        if (entry._tag === "Provider") {
          state.auth.set(entry.issue.provider, entry.issue);
        } else {
          const { model, active, probing, issue } = entry;
          const live = active.filter((one) => one.expires > row.now);
          state.models.set(model, { active: live, probing: live.length === 0 ? null : probing, issue });
        }
      }

      const result = update(state, Math.floor(row.now), row.now + 60_000);
      if (!readOnly) {
        const json = yield* Effect.orDie(encode(state.snapshot()));
        yield* sql`
          UPDATE provider_health SET circuits = ${json}::text::jsonb
          WHERE singleton AND circuits <> ${json}::text::jsonb
        `;
      }

      return result;
    }).pipe(transaction, orDieAway);

  return access;
});

const make = (shared?: Access): Health => {
  const owner = SecureRandom.uuidV4Unsafe();
  const local = new State();

  const access: Access = shared ?? ((update) => Effect.map(Clock.currentTimeMillis, (now) => update(local, now, 0)));
  const list = access(
    (state, now) => state.snapshot().flatMap(({ issue }) => (issue === null ? [] : [at(issue, now)])),
    true,
  );
  const blocked = (model: ModelId) => access((state, now) => state.blocking(model, now), true);
  const current = (key: HealthKey) => access((state) => state.lookup(key), true);

  const restore = ({ model, reason, until, phase }: PendingFailover) =>
    access((state, now) => {
      const { provider } = partsOf(model);
      if (!isProviderFailure(reason) || (reason === "auth" && until !== null)) {
        return;
      }
      if (reason === "auth") {
        if (!state.auth.has(provider)) {
          state.auth.set(provider, { provider, model: null, reason, failures: 1, state: "auth_broken", until: null });
        }

        return state.auth.get(provider);
      }
      const known = state.models.get(model);
      // All that waited while no server ran are due at once. Without an issue, none of them would try first alone.
      if (until === null || (until <= now && (phase !== "waiting" || known !== undefined))) {
        return known?.issue ?? undefined;
      }

      const circuit = known ?? { active: [], probing: null, issue: null };
      if ((circuit.issue?.until ?? 0) < until) {
        circuit.probing = null;
        circuit.issue = { provider, model, reason, failures: 1, state: "cooling", until };
        state.models.set(model, circuit);
      }

      return circuit.issue ?? undefined;
    });

  const reset = (key: HealthKey, expected?: ProviderIssue) =>
    access((state) => {
      if (expected !== undefined && state.lookup(key) !== expected) {
        return;
      }

      const { provider, model } = key;
      if (model === null) {
        state.auth.delete(provider);
      } else if (partsOf(model).provider === provider) {
        state.models.delete(model);
      }
    });

  // Only process-local health needs reconciliation after another server resets a wait.
  const resetIfCurrent = (issue: ProviderIssue) => (shared === undefined ? reset(issue, issue) : Effect.void);
  const resetWithWaits = (key: HealthKey) =>
    shared === undefined
      ? Effect.map(current(key), (issue) => (issue === undefined ? Effect.void : resetIfCurrent(issue)))
      : Effect.as(reset(key), Effect.void);

  const answered = (id: ThreadId) =>
    access(({ models }) => {
      for (const circuit of models.values()) {
        if (circuit.probing === id && circuit.active.some((a) => a.owner === owner)) {
          circuit.probing = null;
          circuit.issue = null;
        }
      }
    });

  const begin = (model: ModelId, by: string, id: string) =>
    access((state, now, expires): Reservation => {
      const previous = state.models.get(model);
      const issue = state.blocking(model, now);
      const steering = previous?.probing === by && previous.active.some((a) => a.owner === owner);
      if (issue !== undefined && (issue.state !== "half_open" || !steering)) {
        return { _tag: "Blocked", issue, ...(previous?.probing === by ? { previousOwner: true as const } : {}) };
      }

      const circuit: Circuit =
        previous !== undefined && (previous.issue === null || steering)
          ? previous
          : { active: [], probing: previous?.issue ? by : null, issue: previous?.issue ?? null };
      state.models.set(model, circuit);
      circuit.active.push(new Attempt({ id, owner, expires }));

      const finish = (models: State["models"]) => {
        const found = models.get(model);
        if (!found || !found.active.some((a) => a.id === id)) {
          return;
        }
        found.active = found.active.filter((a) => a.id !== id);
        const probe = found.probing !== null;
        if (found.active.length === 0) {
          found.probing = null;
        }

        return { found, probe };
      };

      const close = (success: boolean) =>
        access(({ models }) => {
          const done = finish(models);
          if (done && done.found.active.length === 0 && (done.found.issue === null || (success && done.probe))) {
            models.delete(model);
          }
        });
      const release = close(false);
      const failed = (reason: FailureKind, timing: Timing = {}) => {
        if (!isProviderFailure(reason)) {
          return Effect.as(release, undefined);
        }

        return access(({ models, auth }, time) => {
          const done = finish(models);
          if (!done) {
            return;
          }

          const { found } = done;
          const { provider } = partsOf(model);
          const failures = (found.issue?.failures ?? 0) + 1;
          if (reason === "auth") {
            const broken: ProviderIssue = {
              provider,
              model: null,
              reason,
              failures,
              state: "auth_broken",
              until: null,
            };
            auth.set(provider, broken);
            for (const [name, other] of models) {
              if (!name.startsWith(`${provider}/`)) {
                continue;
              }
              if (other.issue === null || (name === model && (other.issue.until ?? 0) <= time)) {
                models.delete(name);
              } else {
                models.set(name, { active: [], probing: null, issue: other.issue });
              }
            }

            return broken;
          }

          const until = Math.max(found.issue?.until ?? 0, deadline(time, failures, timing));
          const limit = reason === "rate_limit" && timing.resetsAt !== undefined ? { resetsAt: timing.resetsAt } : {};
          found.probing = null;
          found.issue = { provider, model, reason, failures, state: "cooling", until, ...limit };
          return found.issue;
        });
      };
      return { _tag: "Reserved", healthy: close(true), failed, release };
    });

  const reserve = Effect.fnUntraced(function* (model: ModelId, by: string) {
    const id = SecureRandom.uuidV4Unsafe();
    const result = yield* Effect.acquireRelease(begin(model, by, id), (attempt) =>
      attempt._tag === "Reserved" ? attempt.release : Effect.void,
    );
    if (shared !== undefined && result._tag === "Reserved") {
      const refresh = shared(({ models }, _, expires) => {
        const circuit = models.get(model);
        if (!circuit || !circuit.active.some((one) => one.id === id)) {
          return false;
        }
        circuit.active = circuit.active.map((one) => (one.id === id ? new Attempt({ id, owner, expires }) : one));
        return true;
      });

      yield* Effect.gen(function* () {
        do {
          yield* Effect.sleep("15 seconds");
        } while (yield* refresh);
      }).pipe(
        Effect.tapDefect((cause) => Effect.logError("Could not renew provider reservation", cause)),
        Effect.forkScoped,
      );
    }

    return result;
  });

  return { blocked, reserve, list, reset, resetWithWaits, resetIfCurrent, answered, restore };
};

export const ProviderHealthMemory = Layer.sync(ProviderHealth, () => make());

export const ProviderHealthLive = Layer.effect(
  ProviderHealth,
  Effect.gen(function* () {
    return (yield* clustered) ? make(yield* database) : make();
  }),
);
