// @module-tag database
import * as Layer from "effect/Layer";
import { DatabaseTest, oversizedRowError } from "@loft/database/testing/DatabaseTest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { expect, it } from "@effect/vitest";

import { atomically, discreetlyOf, isOutage, isUnreachable, query, throughOutages } from "@loft/database/statements";
import { asked, makeAtomically, makeFitting, orDieAway, rows } from "@loft/database/Store";

import { entryOf } from "../src/telemetry/logEntry.ts";
import type { LogEntry } from "../src/telemetry/logEntry.ts";
import { forFile } from "./support/forFile.ts";

const database = await forFile(Layer.build(DatabaseTest));

const cause = new Error("as the database says it");
const deadlock = new SqlError.SqlError({ reason: new SqlError.DeadlockError({ cause }) });
const syntax = new SqlError.SqlError({ reason: new SqlError.SqlSyntaxError({ cause }) });

/** Writes a line each time it runs, and is refused in the middle the first times. */
const scenario = (table: string, refusals: number, refusal: SqlError.SqlError, isNested: boolean) =>
  Effect.provideContext(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* query(sql`CREATE TABLE ${sql(table)} (line text)`);
      let runs = 0;
      const line = (text: string) => query(sql`INSERT INTO ${sql(table)} VALUES (${text})`);
      const refused = Effect.suspend(() => {
        runs += 1;
        return runs <= refusals ? query(Effect.fail(refusal)) : Effect.void;
      });
      const inner = Effect.andThen(line("two"), refused);
      const exit = yield* Effect.exit(atomically(Effect.andThen(line("one"), isNested ? atomically(inner) : inner)));
      const lines = yield* query(sql<{ line: string }>`SELECT line FROM ${sql(table)}`);
      return { ended: exit._tag, runs, lines: lines.map((row) => row.line) };
    }),
    database,
  );

it.live("starts a transaction again that others were in the way of, as a whole", () =>
  Effect.gen(function* () {
    const twice = { ended: "Success", runs: 3, lines: ["one", "two"] };
    expect(yield* scenario("flat", 2, deadlock, false)).toEqual(twice);
    expect(yield* scenario("nested", 2, deadlock, true)).toEqual(twice);
  }),
);

it.live("gives up on what would fail again, and leaves nothing of it", () =>
  Effect.gen(function* () {
    expect(yield* scenario("wrong", 1, syntax, false)).toEqual({ ended: "Failure", runs: 1, lines: [] });
    expect(yield* scenario("stuck", 100, deadlock, true)).toEqual({ ended: "Failure", runs: 6, lines: [] });
  }),
);

const outage = new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause }) });

/** What becomes of a store that is refused the first times: what its caller fails with, and how often it was asked. */
const refusedStore = (refusals: number, refusal: SqlError.SqlError, how: "alone" | "together" | "nested") =>
  Effect.provideContext(
    Effect.gen(function* () {
      const together = yield* makeAtomically();
      let runs = 0;
      const store = Effect.suspend(() => {
        runs += 1;
        return runs <= refusals ? Effect.fail(refusal) : Effect.succeed("done");
      });
      const ended = {
        alone: asked(store),
        together: together(store),
        // A service in the middle has its own, and does not know that it is in another one.
        nested: together(Effect.andThen(asked(Effect.void), together(asked(store)))),
      }[how].pipe(
        Effect.catchTag("DatabaseAway", ({ cause: why }) =>
          Effect.succeed(why === refusal ? "away" : "something else"),
        ),
        Effect.catchDefect((defect) => Effect.succeed(defect === refusal ? "defect" : "something else")),
      );
      return [yield* ended, runs];
    }),
    database,
  );

it.live("tries a conflict again only where the outermost transaction begins", () =>
  Effect.gen(function* () {
    expect(yield* refusedStore(2, deadlock, "together")).toEqual(["done", 3]);
    expect(yield* refusedStore(2, deadlock, "nested")).toEqual(["done", 3]);
    expect(yield* refusedStore(1, deadlock, "alone")).toEqual(["away", 1]);
    expect(yield* refusedStore(100, deadlock, "nested")).toEqual(["away", 6]);
  }),
);

it.live("starts again after a conflict whose words are left out, and says none of them", () =>
  Effect.gen(function* () {
    const discreetly = discreetlyOf("ShellsBroke", "shells");
    const shells = (refusals: number) =>
      Effect.provideContext(
        Effect.gen(function* () {
          const together = yield* makeAtomically();
          let runs = 0;
          const store = Effect.suspend(() => {
            runs += 1;
            return runs <= refusals ? Effect.fail(deadlock) : Effect.succeed("done");
          });
          const ended = yield* Effect.result(together(discreetly(orDieAway(asked(store)))));
          return { runs, ended };
        }),
        database,
      );
    expect(yield* shells(2)).toMatchObject({ runs: 3, ended: { _tag: "Success", success: "done" } });
    const { runs, ended } = yield* shells(100);
    expect([runs, ended._tag]).toEqual([6, "Failure"]);
    expect(Cause.pretty(Cause.fail(ended))).not.toContain("as the database says it");
  }),
);

const unknown = (code: string) =>
  new SqlError.SqlError({
    reason: new SqlError.UnknownError({ cause: Object.assign(new Error("FATAL"), { code }) }),
  });

it("tells a connection that was lost from others that were in the way", () => {
  // As PostgreSQL stops, and as it is only just starting.
  const ending = [unknown("57P01"), unknown("57P03")];
  expect(
    [outage, ...ending, deadlock, syntax, unknown("53300")].map((error) => [isUnreachable(error), isOutage(error)]),
  ).toEqual([
    [true, true],
    [true, true],
    [true, true],
    [false, true],
    [false, false],
    [false, false],
  ]);
});

it.live("tells an outage from what would fail again", () =>
  Effect.gen(function* () {
    const parse = yield* oversizedRowError;
    for (const how of ["alone", "together", "nested"] as const) {
      expect([how, yield* refusedStore(1, outage, how)]).toEqual([how, ["away", 1]]);
      expect([how, yield* refusedStore(1, syntax, how)]).toEqual([how, ["defect", 1]]);
      expect([how, yield* refusedStore(1, parse, how)]).toEqual([how, ["defect", 1]]);
    }
  }),
);

it.live("reads a row larger than 16 MiB from PostgreSQL", () =>
  Effect.provideContext(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const size = 27_042_680;
      const [row] = yield* sql`SELECT repeat('x', ${size}) AS body`.pipe(rows(Schema.Struct({ body: Schema.String })));
      expect(row?.body.length).toBe(size);
    }),
    database,
  ),
);

/** What works in the background with a service whose store is away the first time. */
const outlasted = (how: "passed on" | "a defect") =>
  Effect.suspend(() => {
    let runs = 0;
    const service = asked(
      Effect.suspend(() => {
        runs += 1;
        return runs === 1 ? Effect.fail(outage) : Effect.succeed("done");
      }),
    );
    return how === "a defect" ? throughOutages(orDieAway(service)) : throughOutages(service);
  });

it.live("outlasts an outage in the background, whether a service passes it on or dies of it", () =>
  Effect.gen(function* () {
    expect(yield* Effect.all([outlasted("passed on"), outlasted("a defect")])).toEqual(["done", "done"]);
  }),
);

it.live("goes on past a row that is not as its schema says where it must, and says once which one that is", () =>
  Effect.gen(function* () {
    const logged: Array<LogEntry> = [];
    const Logged = Logger.layer([
      Logger.make((said) => {
        logged.push(entryOf(said));
      }),
    ]);
    const seen = yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const Row = Schema.Struct({ id: Schema.String, kind: Schema.Literals(["known"]) });
        const all = sql`SELECT * FROM (VALUES ('a', 'known'), ('b', 'A PRIVATE matter'), ('c', 'known')) AS t (id, kind)`;
        const fitting = (yield* makeFitting())("things", Row)(all);
        return {
          strict: Exit.isFailure(yield* Effect.exit(rows(Row)(all))),
          first: yield* fitting,
          again: yield* fitting,
        };
      }).pipe(Effect.provide(Logged)),
      database,
    );
    expect(seen.strict).toBe(true);
    expect(seen.first.map(({ id }) => id)).toEqual(["a", "c"]);
    expect(seen.again).toEqual(seen.first);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ fields: { table: "things", row: "b" } });
    expect(JSON.stringify(logged)).not.toContain("PRIVATE");
  }),
);
