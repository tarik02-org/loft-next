import { Rejected } from "@loft/domain/error";
import * as Pause from "@loft/utils/Pause";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

// What fails in the database is nothing a caller could do anything about, so it is no part of what services say they
// fail with: it is a defect, and here is where it becomes one. What a caller can act on is told apart first, by
// `rejectable`. Whoever works in the background has to outlast what passes, with `throughOutages`.

/** What a statement answers, or several with what this server itself stores and reads back. */
export const query = <A, R>(
  statement: Effect.Effect<A, SqlError.SqlError | Schema.SchemaError, R>,
): Effect.Effect<A, never, R> => Effect.orDie(statement);

/** What was just written. It is there, or something is broken. */
export const mustBeThere =
  (what = "row") =>
  <A>(written: A | undefined): Effect.Effect<A> =>
    written === undefined ? Effect.die(new Error(`The ${what} just written is missing`)) : Effect.succeed(written);

/** The row that was just written, of a statement that answers with it. */
export const inserted = <Row, E, R>(statement: Effect.Effect<ReadonlyArray<Row>, E, R>): Effect.Effect<Row, E, R> =>
  Effect.flatMap(statement, ([row]) => mustBeThere()(row));

/** Whether an effect runs in a transaction already, which alone can start again. */
export const InTransaction = Context.Reference<boolean>("@loft/database/statements/InTransaction", {
  defaultValue: () => false,
});

/** Others were in the way, and all that was done is undone: the same may well work now. */
export const isConflict = ({ reason }: SqlError.SqlError): boolean =>
  reason._tag === "DeadlockError" || reason._tag === "SerializationError" || reason._tag === "LockTimeoutError";

const AGAIN = { times: 5, schedule: Schedule.jittered(Schedule.exponential(Duration.millis(20))) };

/** What `atomically` is, here and in `Store`: they differ in what becomes of a failure of the database. */
export const transaction = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const sql = yield* SqlClient.SqlClient;
  const once = sql.withTransaction(
    effect.pipe(
      Effect.provideService(InTransaction, true),
      // Failing, and not dying, it is known to the transaction, and to the retry below.
      Effect.catchDefect((defect) => (SqlError.isSqlError(defect) ? Effect.fail(defect) : Effect.die(defect))),
    ),
  );
  return yield* once.pipe(
    (yield* InTransaction)
      ? identity
      : Effect.retry({ ...AGAIN, while: (error) => SqlError.isSqlError(error) && isConflict(error) }),
  );
});

/**
 * All of it or nothing. It may run several times, so it does nothing but talk to the database. Within another one it is
 * a part of that, which alone can start again.
 */
export const atomically = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  // BOUNDARY: The transaction can also fail with the caller’s E. Only a genuine SQL error is a defect.
  Effect.catchIf(transaction(effect), SqlError.isSqlError, Effect.die);

/**
 * `whole`, as `atomically` is, but in a transaction that there is already this is a part of that, and has no savepoint of
 * its own: two trips to the database less. Only where nobody around it catches a failure and goes on in that transaction,
 * as PostgreSQL refuses all that follows there.
 */
export const partOf =
  <A, E, R, B, F, Q>(whole: (effect: Effect.Effect<A, E, R>) => Effect.Effect<B, F, Q>) =>
  (effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, E | F, R | Q> =>
    Effect.flatMap(InTransaction, (isIn): Effect.Effect<A | B, E | F, R | Q> => (isIn ? effect : whole(effect)));

/**
 * What PostgreSQL takes for granted fits long reports on slow disks. Loft asks small things: compiling a statement takes
 * longer than most of them, and where it guesses too many rows, it reads a whole table in place of an index.
 */
const PLANNING = { jit: "off", random_page_cost: "1.1" };

/** Large rows, such as Pi's history with images or long tool outputs, exceed `@effect/sql-pg`'s 16 MiB default. */
export const postgresOptions = (url: Redacted.Redacted) => ({
  url,
  maxMessageSize: 256 * 1024 * 1024,
  startupParameters: PLANNING,
});

/** PostgreSQL is told to stop, has crashed, or is only just starting. */
const ENDING = /^57P0[123]$/;
const reasonOf = (error: unknown) => ErrorText.causesOf(error).find(SqlError.isSqlError)?.reason;

/** Whether the connection to the database was lost or not made: what was asked may be done or not. */
export function isUnreachable(error: unknown): boolean {
  const reason = reasonOf(error);
  return (
    // The driver closes the connection on a row it cannot parse. Waiting will not make that row any smaller.
    (reason?._tag === "ConnectionError" && !Predicate.isTagged(reason.cause, "PgProtocolParseError")) ||
    (Predicate.hasProperty(reason?.cause, "code") && ENDING.test(String(reason.cause.code)))
  );
}

/** Whether what failed, or what made it fail, was that the database is away for now, or that others were in the way. */
export function isOutage(error: unknown): boolean {
  const reason = reasonOf(error);
  return isUnreachable(error) || (reason?._tag !== "ConnectionError" && reason?.isRetryable === true);
}

/** The database did not answer, or others were in the way each time: `cause` has which. The same may well work later. */
export class DatabaseAway extends Schema.TaggedError<DatabaseAway>()("DatabaseAway", { cause: Schema.Defect() }) {}
export const isDatabaseAway = Schema.is(DatabaseAway);

/** Soon at first, and then every half a minute for as long as it takes. */
export const OUTAGE = Pause.growing({ first: "250 millis", longest: "30 seconds" });

/** Starts again each time the database was away, until it is back. For what may be done twice, in the background. */
export const throughOutages = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, Exclude<E, DatabaseAway>, R> =>
  // Its own failures are set aside, as only an outage is to be tried again.
  Effect.result(effect).pipe(
    Effect.flatMap((ended) =>
      Result.isFailure(ended) && isDatabaseAway(ended.failure)
        ? Effect.fail(ended.failure)
        : // SAFETY: it did not fail with the one that is left out.
          Effect.succeed(ended as Result.Result<A, Exclude<E, DatabaseAway>>),
    ),
    Effect.catchDefect((defect) =>
      isOutage(defect) ? Effect.fail(new DatabaseAway({ cause: defect })) : Effect.die(defect),
    ),
    Effect.tapError((error) => Effect.logWarning("The database is away", { error })),
    Effect.retry(OUTAGE),
    Effect.orDie,
    Effect.flatMap(Effect.fromResult),
  );

/**
 * Goes on without one thing that broke, such as a row that this version cannot read, and says so in the log: around each
 * of a list, and around each round of what runs for as long as the server, which a defect would end without a word. An
 * outage goes through, as `throughOutages` waits for its end.
 */
export const passingOver =
  (said: string, fields: Readonly<Record<string, string>> = {}) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, E, R> =>
    Effect.catchDefect(effect, (defect) =>
      isOutage(defect) ? Effect.die(defect) : Effect.as(Effect.logError(said, { ...fields, defect }), undefined),
    );

/** Turns what the schema refuses into the answer a caller can act on; any other database failure is a defect. */
export const rejectable = <A, E, R>(
  effect: Effect.Effect<A, E | SqlError.SqlError, R>,
): Effect.Effect<A, Exclude<E, SqlError.SqlError> | Rejected, R> =>
  // BOUNDARY: The caller’s E may share this tag. Only the driver’s own errors carry SQL constraint reasons.
  Effect.catchIf<A, E | SqlError.SqlError, R, SqlError.SqlError, never, Rejected, never>(
    effect,
    SqlError.isSqlError,
    (error) => {
      switch (error.reason._tag) {
        case "UniqueViolation":
          return Effect.fail(new Rejected({ reason: { _tag: "NameTaken" }, detail: "This name is taken" }));
        case "ConstraintError":
          return Effect.fail(
            new Rejected({
              reason: { _tag: "InUse" },
              detail: "Something still uses this, or it uses something that is gone",
            }),
          );
        case "ConnectionError":
        case "AuthenticationError":
        case "AuthorizationError":
        case "SqlSyntaxError":
        case "DeadlockError":
        case "SerializationError":
        case "LockTimeoutError":
        case "StatementTimeoutError":
        case "UnknownError":
          return Effect.die(error);
      }
    },
  );

/**
 * Takes the values out of what the database says as it fails, such as the row that broke a rule or the parameters of
 * the statement: defects are logged, and some of what is stored must not be. It is said by its kind alone, with this tag
 * and of what it was about. An outage is still known as one, to be waited out, and a conflict as one.
 */
export const discreetlyOf = (tag: string, subject: string) => {
  class Broke extends Schema.TaggedError<Broke>()(tag, { reason: Schema.String }) {
    override get message(): string {
      return `The database failed with ${this.reason} on ${subject}; what it said is left out, as it may quote them`;
    }
  }
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.catchDefect(effect, (defect) => {
      // `DatabaseAway` has what was said within.
      const said = isDatabaseAway(defect) ? defect.cause : defect;
      const isSql = SqlError.isSqlError(said);
      if (!isSql && !Schema.isSchemaError(said)) {
        return Effect.die(defect);
      }
      const error = new Broke({ reason: isSql ? said.reason._tag : "SchemaError" });
      if (!isOutage(said)) {
        return Effect.die(error);
      }
      const reason =
        isSql && isConflict(said)
          ? // The transaction around it starts again for one.
            new SqlError.DeadlockError({ cause: error })
          : new SqlError.ConnectionError({ cause: error });
      return Effect.die(new SqlError.SqlError({ reason }));
    });
};
