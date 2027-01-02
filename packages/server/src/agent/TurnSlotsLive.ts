import { throughOutages } from "@loft/database/statements";
import { ask, makeAtomically, millisOf, orDieAway, rows, uuid, uuids } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { Rejected } from "@loft/domain/error";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import { givenSlots, inLine, inTheWay, TurnLimits, TurnSlot } from "@loft/domain/TurnSlot";
import type { TurnFor } from "@loft/domain/TurnSlot";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { Stopping } from "../site/Stopping.ts";
import { TurnSlots } from "./TurnSlots.ts";
import type { Taken } from "./TurnSlots.ts";

/** Most calls are over sooner, and a slot that goes back and forth helps nobody. */
const LONG_CALL = Duration.seconds(10);
/** A server that dies says nothing, and its threads are its own for up to half a minute. */
const LOOK_AGAIN = Duration.seconds(10);

const asSlots = rows(
  Schema.Struct({ id: ThreadId, parentId: Schema.NullOr(ThreadId), title: Schema.String, ...TurnSlot.fields }),
);
const asLimits = rows(Schema.Struct({ provider: Schema.String, limits: TurnLimits }));
const asAbout = rows(Schema.Struct({ isCounted: Schema.Boolean }));
const asStates = rows(Schema.Struct({ state: TurnSlot.fields.state, model: TurnSlot.fields.model }));
const asLeft = rows(Schema.Struct({ turnFor: TurnSlot.fields.turnFor }));

const LEFT: Taken = { _tag: "Left" };

/** What this server has going on for a thread. */
interface Held {
  runs: number;
  /** Calls that its agent waits for. */
  calls: number;
  rests: boolean;
  timer: Fiber.Fiber<void> | undefined;
}

export const makeTurnSlots = Effect.fn("makeTurnSlots")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { server, topics } = yield* Changes;
  const stopping = yield* Stopping;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const scope = yield* Effect.scope;
  const held = new Map<ThreadId, Held>();
  /** Of a thread, one run may end just as another begins. */
  const turning = yield* Semaphore.make(1);

  /** All that count: those of a server that is gone do not. */
  const counted = Effect.gen(function* () {
    const limits = new Map(
      (yield* asLimits(sql`SELECT provider, limits FROM provider_limits`)).map((one) => [one.provider, one.limits]),
    );
    const all = yield* asSlots(sql`
      SELECT s.thread_id::text AS id, t.parent_id::text AS "parentId", t.title, s.model, s.state,
        s.turn_for AS "turnFor", ${millisOf(sql, "s.since")} AS since
      FROM turn_slots s JOIN threads t ON t.id = s.thread_id
        JOIN thread_leases l ON l.thread_id = s.thread_id AND l.holder = s.server AND l.expires_at > ${databaseNow}
    `);
    return { all, limitsOf: (provider: string) => limits.get(provider) };
  });
  /** Gives what is free to those in line, whoever asks: all servers do it one after another. */
  const settle = Effect.gen(function* () {
    yield* sql`SELECT pg_advisory_xact_lock(hashtext('loft: turn slots'))`;
    const { all, limitsOf } = yield* counted;
    const given = givenSlots(all, limitsOf);
    if (given.length > 0) {
      yield* sql`UPDATE turn_slots SET state = 'works' WHERE thread_id = ANY(${uuids(given)}::uuid[])`;
    }
  });
  const stateOf = Effect.fnUntraced(function* (id: ThreadId) {
    const [found] = yield* asStates(sql`SELECT state, model FROM turn_slots WHERE thread_id = ${uuid(id)}`);
    return found;
  });
  /** One that has not begun waits for the model that its thread has now, in the same place. */
  const followModel = (id: ThreadId) => sql`
    UPDATE turn_slots s SET model = t.model, state = 'waits' FROM threads t
    WHERE s.thread_id = ${uuid(id)} AND t.id = s.thread_id AND t.model <> s.model
  `;

  /** Until it has a slot, or is out of the line. */
  const untilGiven = Effect.fnUntraced(function* (id: ThreadId, hasBegun: boolean) {
    const changed = yield* Queue.sliding<void>(1);
    yield* topics.pipe(
      Stream.filter((news) =>
        news.some((one) =>
          typeof one === "string" ? one === "threads" || one === "providers" : one.topic === "threads",
        ),
      ),
      Stream.runForEach(() => Queue.offer(changed, undefined)),
      Effect.forkScoped({ startImmediately: true }),
    );
    for (;;) {
      const slot = yield* transaction(
        Effect.andThen(Effect.andThen(hasBegun ? Effect.void : followModel(id), settle), stateOf(id)),
      );
      if (slot?.state !== "waits") {
        return slot === undefined ? LEFT : ({ _tag: "Slot", model: slot.model } as const);
      }
      yield* Queue.take(changed).pipe(Effect.timeoutOption(LOOK_AGAIN));
    }
  }, Effect.scoped);

  /** Whether a limit may count for a turn: most have none, and nothing is written for them. */
  const isCounted = Effect.fnUntraced(function* (id: ThreadId, model: ModelId) {
    const [about] = yield* asAbout(sql`
      SELECT t.parent_id IS NOT NULL OR EXISTS (SELECT 1 FROM turn_slots s WHERE s.thread_id = t.id)
        OR EXISTS (SELECT 1 FROM provider_limits p WHERE starts_with(${model}, p.provider || '/')) AS "isCounted"
      FROM threads t WHERE t.id = ${uuid(id)}
    `);
    return about?.isCounted === true;
  });
  /** One that was at work on a server before this one is back, and one in line keeps its place there. */
  const enter = Effect.fnUntraced(function* (id: ThreadId, model: ModelId, turnFor: Exclude<TurnFor, "back">) {
    yield* sql`
      INSERT INTO turn_slots AS s (thread_id, model, state, turn_for, since, server)
      VALUES (${uuid(id)}, ${model}, 'waits', ${turnFor}, ${yield* now}, ${server})
      ON CONFLICT (thread_id) DO UPDATE SET model = excluded.model, server = excluded.server, state = 'waits',
        turn_for = CASE WHEN s.state <> 'waits' THEN 'back' WHEN excluded.turn_for = 'person' AND s.turn_for = 'others'
          THEN 'person' ELSE s.turn_for END,
        since = CASE WHEN s.state = 'waits' THEN s.since ELSE excluded.since END
    `;
  });

  const release = Effect.fnUntraced(function* (id: ThreadId, one: Held, exit: Exit.Exit<unknown, unknown>) {
    // Its session goes on to the end of a step, and the slot is free once that gives the thread away.
    if (stopping.isStopping() && Exit.hasInterrupts(exit)) {
      return;
    }
    one.runs -= 1;
    if (one.runs > 0) {
      return;
    }
    held.delete(id);
    // One that is still in line keeps its place for the server that goes on with it.
    yield* throughOutages(
      transaction(
        Effect.andThen(
          sql`DELETE FROM turn_slots WHERE thread_id = ${uuid(id)} AND server = ${server} AND state <> 'waits'`,
          settle,
        ),
      ),
    );
  });

  const rest = (id: ThreadId, one: Held) =>
    Effect.suspend(() => {
      one.rests = true;
      return transaction(
        Effect.andThen(
          sql`UPDATE turn_slots SET state = 'rests' WHERE thread_id = ${uuid(id)} AND server = ${server} AND state = 'works'`,
          settle,
        ),
      );
    }).pipe(throughOutages, Effect.uninterruptible);
  const back = Effect.fnUntraced(function* (id: ThreadId, one: Held) {
    if (!one.rests || one.calls > 0) {
      return;
    }
    yield* throughOutages(
      ask(sql`
        UPDATE turn_slots SET state = 'waits', turn_for = 'back', since = ${yield* now}
        WHERE thread_id = ${uuid(id)} AND server = ${server} AND state = 'rests'
      `),
    );
    // A server that stops waits until the agent has what the call came to, and then asks its model nothing more.
    yield* throughOutages(Effect.raceFirst(untilGiven(id, true), stopping.begun));
    one.rests = false;
  });

  const take: TurnSlots["Service"]["take"] = Effect.fn("TurnSlots.take")(function* (id, { model, turnFor }, lease) {
    if (!held.has(id) && !(yield* ask(isCounted(id, model)))) {
      return { _tag: "Slot", model };
    }
    const { isFirst } = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const one = held.get(id) ?? { runs: 0, calls: 0, rests: false, timer: undefined };
        held.set(id, one);
        one.runs += 1;
        return { one, isFirst: one.runs === 1 };
      }).pipe(Semaphore.withPermits(turning, 1)),
      ({ one }, exit) => Semaphore.withPermits(turning, 1)(release(id, one, exit)),
    );
    // A message to an agent in a turn goes with that, also while its calls take long.
    const slot = isFirst ? undefined : yield* ask(stateOf(id));
    if (slot?.state === "works" || slot?.state === "rests") {
      return { _tag: "Slot", model };
    }
    yield* lease.guarded(enter(id, model, turnFor));
    return yield* untilGiven(id, false);
  });

  const during: TurnSlots["Service"]["during"] = (id) => (call) =>
    Effect.suspend(() => {
      const one = held.get(id);
      if (one === undefined) {
        return call;
      }
      return Effect.acquireUseRelease(
        Effect.gen(function* () {
          one.calls += 1;
          if (one.calls === 1) {
            const resting = Effect.andThen(Effect.sleep(LONG_CALL), rest(id, one));
            one.timer = yield* Effect.forkIn(Effect.interruptible(resting), scope);
          }
        }),
        () => Effect.exit(call),
        () =>
          Effect.suspend(() => {
            one.calls -= 1;
            return one.calls === 0 && one.timer !== undefined ? Fiber.interrupt(one.timer) : Effect.void;
          }),
      ).pipe(Effect.flatMap((exit) => Effect.andThen(back(id, one), exit)));
    });

  const lineOf = Effect.fn("TurnSlots.lineOf")(function* (id: ThreadId) {
    const { all, limitsOf } = yield* ask(counted);
    const line = inLine(all);
    const at = line.findIndex((one) => one.id === id);
    const slot = line[at];
    const found = slot && inTheWay(slot, all, limitsOf);
    if (slot === undefined || found === undefined) {
      return null;
    }
    const { provider } = partsOf(slot.model);
    return {
      by: found.by,
      most: found.most,
      atWork: all.flatMap((one) => (found.atWork.includes(one.id) ? [{ id: one.id, title: one.title }] : [])),
      ahead: line.slice(0, at).filter((one) => partsOf(one.model).provider === provider).length,
    };
  });

  const startNow = Effect.fn("TurnSlots.startNow")(function* (id: ThreadId) {
    const started = yield* ask(
      asStates(
        sql`UPDATE turn_slots SET state = 'works' WHERE thread_id = ${uuid(id)} AND state = 'waits' RETURNING state, model`,
      ),
    );
    if (started.length === 0) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: "This thread no longer waits for its turn.",
      });
    }
    return undefined;
  });

  const leave = Effect.fn("TurnSlots.leave")(function* (id: ThreadId) {
    const [left] = yield* ask(
      asLeft(
        sql`DELETE FROM turn_slots WHERE thread_id = ${uuid(id)} AND state = 'waits' RETURNING turn_for AS "turnFor"`,
      ),
    );
    return left !== undefined && left.turnFor !== "back";
  });

  return TurnSlots.of({ take, during, lineOf, startNow, leave });
});

export const TurnSlotsLive = Layer.effect(TurnSlots, makeTurnSlots());
