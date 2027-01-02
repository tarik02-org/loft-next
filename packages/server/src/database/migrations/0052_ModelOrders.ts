import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Profiles for what needs no agent, and what writes down speech in a thread. Such a profile has neither an engine nor a
 * model of its own, so a server before this one leaves it out of its list.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE profiles ADD COLUMN asks text, ADD COLUMN models jsonb,
      ALTER COLUMN engine DROP NOT NULL, ALTER COLUMN model DROP NOT NULL
  `;
  yield* sql`ALTER TABLE threads ADD COLUMN speech_model jsonb`;
});
