import { ask, uuids } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as SqlClient from "effect/sql/SqlClient";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { MachineRecord } from "../environments/MachineStore.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";

/** Shorter than the shortest time after which a machine goes to sleep. */
const BEAT_MS = 20_000;

interface Hold {
  /** After that it keeps nothing awake. */
  readonly until: number;
  readonly projectId: ProjectId | undefined;
}

export const isMade = ({ target }: Environment) => target._tag === "Made";

/** Who works in machines in this process, for as long as that lasts. It keeps them awake. */
export const makeMachineHolds = Effect.fn("makeMachineHolds")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* MachineRecords;
  const holds = new Map<EnvironmentId, Set<Hold>>();
  const inTurn = Effect.fnUntraced(function* (id: EnvironmentId, now: number) {
    const projects = [...(holds.get(id) ?? [])].flatMap(({ projectId, until }) =>
      projectId !== undefined && until > now ? [projectId] : [],
    );
    if (projects.length === 0) {
      return false;
    }
    const active = yield* ask(
      sql`SELECT 1 FROM threads WHERE state = 'running' AND project_id = ANY(${uuids(projects)}::uuid[]) LIMIT 1`,
    );
    return active.length > 0;
  });
  const beats = new Map<EnvironmentId, number>();

  const isInUse = (id: EnvironmentId, now: number) =>
    [...(holds.get(id) ?? [])].some(({ projectId, until }) => projectId === undefined && until > now);
  /** Reuse the locked row when deciding whether it has to wake. */
  const touchAwake = Effect.fnUntraced(function* (id: EnvironmentId) {
    let before: MachineRecord | undefined;
    yield* records.change(id, (now) => {
      before = now;
      return isAwake(now) ? { lastActiveAt: "now" } : undefined;
    });
    return before;
  });

  const beat = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const id of holds.keys()) {
      if (isInUse(id, now) || (yield* inTurn(id, now))) {
        yield* touchAwake(id);
      }
    }
  });
  yield* beat.pipe(
    // The next one tries again.
    Effect.catchDefect((defect) => Effect.logError("Machines in use were not marked", { defect })),
    Effect.repeat(Schedule.spaced(Duration.millis(BEAT_MS))),
    Effect.forkScoped,
  );

  return {
    isInUse,
    inTurn,
    touchAwake,
    /** The next touch must invalidate a checkout check even within one beat. */
    beforeCheck: (id: EnvironmentId) => beats.delete(id),
    touch: Effect.fnUntraced(function* (environment: Environment) {
      if (!isMade(environment)) {
        return;
      }
      const { id } = environment;
      const now = yield* Clock.currentTimeMillis;
      if (now - (beats.get(id) ?? 0) >= BEAT_MS) {
        beats.set(id, now);
        yield* touchAwake(id);
      }
    }),
    /** Keeps it awake until the scope closes, but not for longer than this. */
    hold: Effect.fnUntraced(function* (id: EnvironmentId, longest: Duration.Duration, projectId?: ProjectId) {
      const hold: Hold = { projectId, until: (yield* Clock.currentTimeMillis) + Duration.toMillis(longest) };
      yield* Effect.acquireRelease(
        Effect.sync(() => holds.set(id, (holds.get(id) ?? new Set()).add(hold))),
        () =>
          Effect.gen(function* () {
            const all = holds.get(id);
            all?.delete(hold);
            if (all?.size === 0) {
              holds.delete(id);
            }
            if (projectId === undefined && hold.until > (yield* Clock.currentTimeMillis)) {
              // BOUNDARY: A final heartbeat is best effort; its failure must not mask the command outcome at scope close.
              yield* Effect.ignoreCause(touchAwake(id), { log: "Debug" });
            }
          }),
      );
    }),
  };
});
export type MachineHolds = Effect.Success<ReturnType<typeof makeMachineHolds>>;
