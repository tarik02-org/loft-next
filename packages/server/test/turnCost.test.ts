// @module-tag database
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Tracer from "effect/Tracer";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { settled, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { lastPosition } from "./support/threads.ts";

/**
 * Of a plain message in a session that is open. With a database a millisecond away, these trips are nearly all of the
 * time that Loft itself takes for one. All of them count, also `BEGIN`, `COMMIT` and savepoints: a transaction around a
 * single statement is three trips. It took 109 when this was set, and there is little room, so that one more question of
 * several statements is noticed. If this fails, look first whether somebody asks again and again for the same:
 * `oncePerMoment` is for that, and `together` for what several plugins ask of their own tables.
 */
// Waiting.of also checks Loft and both plugins before calling an answer final.
// The answer is a call, `status`: its result is one more thing that Pi and Loft keep, which took 56 trips.
const MOST_TRIPS = 173;
// Six checks on the way to a submission and to rest, and BEGIN and COMMIT around marking it delivered.
const MOST_FENCE_TRIPS = 8;
const ROUNDS = 3;

const spans: Array<Tracer.NativeSpan> = [];
const tracer = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options);
    spans.push(span);
    return span;
  },
});

const rootOf = (span: Tracer.AnySpan): string =>
  span._tag === "ExternalSpan" ? "elsewhere" : Option.match(span.parent, { onNone: () => span.name, onSome: rootOf });
/** What a message causes. Clocks and other threads go on beside it, and would count by chance. */
const CAUSED = new Set(["Threads.enqueue", "agent run"]);

/** What a transaction itself needs, which has no text as statements have. */
const CONTROLS = new Set(["BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE SAVEPOINT", "ROLLBACK TO SAVEPOINT"]);
const controlOf = ({ attributes }: Tracer.NativeSpan) =>
  attributes.has("db.query.text")
    ? undefined
    : [String(attributes.get("db.operation.name"))].find((name) => CONTROLS.has(name));

const askerOf = (parent: Option.Option<Tracer.AnySpan>): string =>
  Option.isNone(parent) || parent.value._tag === "ExternalSpan"
    ? "nobody"
    : parent.value.name === "sql.transaction"
      ? askerOf(parent.value.parent)
      : parent.value.name;

/** Who asked, for each trip to the database since the last look. */
const askers = () =>
  spans
    .splice(0)
    .filter(
      (span) => (span.attributes.has("db.query.text") || controlOf(span) !== undefined) && CAUSED.has(rootOf(span)),
    )
    .map((span) => {
      const asker = askerOf(span.parent);
      if (
        (asker === "ThreadLease.guarded" || asker === "AgentRunner.run" || asker === "AgentRunner.deliver") &&
        String(span.attributes.get("db.query.text")).includes("FROM thread_leases")
      ) {
        return "lease check";
      }
      return [controlOf(span), asker].filter((word) => word !== undefined).join(" of ");
    });

layer(LoftTest({ tracer }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes to the database for a message no more often than it has to", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const rounds: Array<ReadonlyArray<string>> = [];
      for (let round = 0; round < ROUNDS; round += 1) {
        const threads = yield* Threads;
        const position = yield* lastPosition(id);
        askers();
        yield* threads.enqueue(id, { source: "user", text: "hello" });
        yield* (yield* AgentRunner).wake(id);
        yield* Effect.withTracerEnabled(settled(id, position), false);
        const asked = askers();

        rounds.push(asked);
      }
      // What goes on beside it now and then, such as a look for something newer, is not in all of them.
      const [least = []] = rounds.toSorted((one, other) => one.length - other.length);
      const counts = Object.entries(Object.groupBy(least, (name) => name))
        .map(([name, all = []]) => `${all.length} ${name}`)
        .toSorted((one, other) => Number.parseInt(other) - Number.parseInt(one));
      console.info(`Trips for a message: ${rounds.map(({ length }) => length).join(", ")}`);
      expect(least.length).toBeGreaterThan(0);
      // Rest already needed a transaction. Only the second pair is new.
      const checks = least.filter((name) => name === "lease check").length;
      const controls = least.filter((name) => name.endsWith(" of ThreadLease.guarded")).length;
      const fences = checks + Math.max(0, controls - 2);
      expect(fences).toBeLessThanOrEqual(MOST_FENCE_TRIPS);
      expect(least.length - fences > MOST_TRIPS ? [`${least.length} trips`, ...counts] : []).toEqual([]);
    }),
  );
});
