import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `finish` is `status` now, and what was its `status` is the `state`. Of a call that had none, nobody can say it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE items SET head = jsonb_set(head, '{toolCalls}', (
      SELECT jsonb_agg(CASE
        WHEN one->>'name' <> 'finish' THEN one
        WHEN one->'arguments'->>'status' IN ('completed', 'blocked') THEN jsonb_set(
          one || '{"name": "status"}'::jsonb,
          '{arguments}',
          ((one->'arguments') - 'status') || jsonb_build_object(
            'state', CASE one->'arguments'->>'status' WHEN 'completed' THEN 'done' ELSE 'blocked' END
          )
        )
        ELSE one || '{"name": "status"}'::jsonb
      END ORDER BY nth)
      FROM jsonb_array_elements(head->'toolCalls') WITH ORDINALITY AS calls (one, nth)
    ))
    WHERE kind = 'Assistant' AND head->'toolCalls' @> '[{"name": "finish"}]'::jsonb
  `;
  yield* sql`
    UPDATE items SET head = jsonb_set(head, '{name}', '"status"'::jsonb)
    WHERE kind = 'ToolResult' AND head->>'name' = 'finish'
  `;
});
