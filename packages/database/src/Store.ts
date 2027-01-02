import { NotFound } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { DatabaseAway, InTransaction, isDatabaseAway, isOutage, transaction } from "./statements.ts";

// What stores are made of, and those who ask them. A store hands `SqlError` on as it is: only the outermost `atomically`
// can start again after a conflict, so it has to see one. docs/internals/database.md tells the rest.

export { DatabaseAway } from "./statements.ts";

/** What a store answers. */
export type Stored<A> = Effect.Effect<A, SqlError.SqlError>;

/** Rows as a schema has them. One that is not so was written by something else than this server, which is a defect. */
export const rows = <Row extends Schema.Constraint>(row: Row) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(row));
  return <R>(statement: Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError, R>) =>
    Effect.flatMap(statement, (found) => Effect.orDie(decode(found)));
};

/** A row that is not as its schema says, for whoever can go on without it or tell somebody. It has no word of what is in it. */
export class RowBroken extends Schema.TaggedError<RowBroken>()("RowBroken", {
  table: Schema.String,
  id: Schema.String,
}) {
  override get message(): string {
    return `The row ${this.id} of ${this.table} is not as this version of Loft has it`;
  }
}

/** Rows as a schema has them, and of those that are not so what they have in the column `id`. */
export const apart = <Row extends Schema.Constraint>(row: Row, id = "id") => {
  const decode = Schema.decodeUnknownEffect(row);
  return <R>(statement: Effect.Effect<ReadonlyArray<object>, SqlError.SqlError, R>) =>
    Effect.gen(function* () {
      const fitting: Array<Row["Type"]> = [];
      const broken: Array<string> = [];
      for (const found of yield* statement) {
        const decoded = yield* Effect.result(decode(found));
        if (Result.isSuccess(decoded)) {
          fitting.push(decoded.success);
        } else {
          broken.push(String(Reflect.get(found, id)));
        }
      }
      return { fitting, broken };
    });
};

/**
 * `rows` for a list that is read by what must go on, such as a queue or a round, and that so must not stop at one row.
 * What is not as the schema says is left out, and said in the log by its ID, once by each store.
 */
export const makeFitting = Effect.fn("makeFitting")(() =>
  Effect.sync(() => {
    const said = new Set<string>();
    return <Row extends Schema.Constraint>(table: string, row: Row, id?: string) => {
      const split = apart(row, id);
      return <R>(statement: Effect.Effect<ReadonlyArray<object>, SqlError.SqlError, R>) =>
        Effect.gen(function* () {
          const { fitting, broken } = yield* split(statement);
          for (const one of broken.filter((name) => !said.has(`${table} ${name}`))) {
            said.add(`${table} ${one}`);
            yield* Effect.logError("A row is not as this version of Loft has it, and is left out", { table, row: one });
          }
          return fitting;
        });
    };
  }),
);

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;

/**
 * An ID to compare a column of IDs with. What came from outside may be any text, and is looked at here: what is no ID is
 * `null`, so that nothing is found by it, and it is no error of the database. Compared the other way, as `id::text = …`,
 * PostgreSQL reads the whole table. One in capitals is none too, or a thread would have two names, and whoever keeps
 * something by its ID would have it twice.
 */
export const uuid = (id: string | null): string | null => (id !== null && UUID.test(id) ? id : null);

/** The same for `= ANY(${uuids(ids)}::uuid[])`. By way of `::text[]`, PostgreSQL would turn them into IDs anew for each row. */
export const uuids = (ids: Iterable<string>): ReadonlyArray<string> => [...ids].filter((id) => UUID.test(id));

/**
 * For a statement that writes what refers to something, by the ID of that: `INSERT … SELECT … FROM zones WHERE id =
 * ${uuid(id)} RETURNING …`. It writes nothing if that is not there, and then says so.
 */
export const orNotFound =
  (entity: NotFound["entity"], id: string) =>
  <E, R>(written: Effect.Effect<ReadonlyArray<unknown>, E, R>): Effect.Effect<void, E | NotFound, R> =>
    Effect.flatMap(written, (found) => (found.length === 0 ? Effect.fail(new NotFound({ entity, id })) : Effect.void));

/** A time as the app has it: in milliseconds, of a column or of what is worked out from some. */
export const millisOf = (sql: SqlClient.SqlClient, time: string | Statement.Fragment) =>
  sql`floor(extract(epoch FROM ${typeof time === "string" ? sql(time) : time}) * 1000)::float8`;

/**
 * What a store answers, for whoever has the rules. An outage becomes `DatabaseAway`, and what would fail again is a
 * defect. Within a transaction nothing becomes of either yet: the outermost one gets it.
 */
export const asked = <A, E, R>(
  effect: Effect.Effect<A, E | SqlError.SqlError, R>,
): Effect.Effect<A, Exclude<E, SqlError.SqlError> | DatabaseAway, R> =>
  // BOUNDARY: A caller’s E may have the same tag. Only a driver error can mean a database outage.
  Effect.catchIf<A, E | SqlError.SqlError, R, SqlError.SqlError, never, DatabaseAway, never>(
    effect,
    SqlError.isSqlError,
    (error) =>
      Effect.gen(function* () {
        const mayWorkLater = isOutage(error) && !(yield* InTransaction);
        return yield* mayWorkLater ? new DatabaseAway({ cause: error }) : Effect.die(error);
      }),
  );

/**
 * What several stores do together: all of it or nothing, and again from the start if others were in the way. It may run
 * several times, so it does nothing but ask stores. Those who have rules get it once, and need no SQL for it.
 */
export const makeAtomically = Effect.fn("makeAtomically")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(asked(transaction(effect)), SqlClient.SqlClient, sql);
});

/**
 * For a service whose callers can do nothing about it: it goes by them as a defect, by which `throughOutages` still
 * knows it.
 */
export const orDieAway = <A, E, R>(
  effect: Effect.Effect<A, E | DatabaseAway, R>,
): Effect.Effect<A, Exclude<E, DatabaseAway>, R> =>
  // BOUNDARY: Only a validated DatabaseAway is a defect here, not a caller’s E with the same tag.
  Effect.catchIf<A, E | DatabaseAway, R, DatabaseAway, never, never, never>(effect, isDatabaseAway, Effect.die);

/** The two in one, for a single question of such a service. */
export const ask = <A, E, R>(effect: Effect.Effect<A, E, R>) => orDieAway(asked(effect));
