import { uuid } from "@loft/database/Store";
import { kindOf, nameOf } from "@loft/domain/Equipment";
import type { InstanceRef, Level } from "@loft/domain/Equipment";
import { Thing } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { InstanceNames } from "./InstanceNames.ts";
import type { Forgetting } from "./InstanceNames.ts";

const encodeThing = Schema.encodeSync(Schema.fromJsonString(Thing));
/** As lines of policies speak of it. */
const thing = (ref: InstanceRef): string => encodeThing({ _tag: "Equipment", ref });

/** Whatever has settings. */
export const PLACES = ["global_settings", "zones", "projects", "settings_presets", "agents"] as const;

export const makeInstanceNames = Effect.fn("makeInstanceNames")(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** Lines for one tool of its kind that are for this one alone, such as a host. */
  const isForOne = (of: string, ref: InstanceRef) => sql`(
    ${sql.literal(of)}->>'_tag' = 'Tool' AND ${sql.literal(of)}->>'target' = ${nameOf(ref)}
    AND starts_with(${sql.literal(of)}->>'tool', ${`${kindOf(ref)}/`})
  )`;

  /** Lines for its tools that are for all in it, or for something there. */
  const isInside = (of: string, ref: InstanceRef) => {
    const [thingOf, within] = [sql.literal(of), `${nameOf(ref)}/`];
    return sql`(
      ${thingOf}->>'_tag' = 'Tool' AND starts_with(${thingOf}->>'tool', ${`${kindOf(ref)}/`})
      AND (
        ${thingOf}->>'group' = ${nameOf(ref)}
        OR starts_with(${thingOf}->>'group', ${within})
        OR starts_with(${thingOf}->>'target', ${within})
      )
    )`;
  };

  const forget = Effect.fn("InstanceNames.forget")(function* (ref: InstanceRef, { hasParts }: Forgetting = {}) {
    for (const place of PLACES) {
      yield* sql`
        UPDATE ${sql(place)} SET settings = settings #- ARRAY['equipment', ${ref}::text]
        WHERE settings->'equipment' ? ${ref}
      `;
      yield* sql`
        UPDATE ${sql(place)} SET settings = settings #- ARRAY['mains', ${kindOf(ref)}::text]
        WHERE settings->'mains'->>${kindOf(ref)}::text = ${ref}
      `;
    }
    yield* sql`DELETE FROM project_equipment WHERE ref = ${ref}`;
    yield* sql`DELETE FROM thread_equipment WHERE ref = ${ref}`;
    yield* sql`DELETE FROM equipment_declined WHERE ref = ${ref}`;
    yield* sql`DELETE FROM said_by_hand WHERE thing @> ${thing(ref)}::text::jsonb OR ${isForOne("thing", ref)}`;
    if (hasParts === true) {
      yield* sql`DELETE FROM said_by_hand WHERE ${isInside("thing", ref)}`;
    }
  });

  const forgetGroup = Effect.fn("InstanceNames.forgetGroup")(function* (key: string) {
    for (const place of PLACES) {
      yield* sql`
        UPDATE ${sql(place)} SET settings = settings #- ARRAY['equipment', ${key}::text]
        WHERE settings->'equipment' ? ${key}
      `;
    }
  });

  const say = Effect.fn("InstanceNames.say")(function* (projectId: ProjectId | null, ref: InstanceRef, level: Level) {
    const said = sql`
      settings || jsonb_build_object(
        'equipment', coalesce(settings->'equipment', '{}') || jsonb_build_object(${ref}::text, ${level}::text)
      )
    `;
    yield* projectId === null
      ? sql`UPDATE global_settings SET settings = ${said}`
      : sql`UPDATE projects SET settings = ${said} WHERE id = ${uuid(projectId)}`;
  });

  const rename = Effect.fn("InstanceNames.rename")(function* (from: InstanceRef, to: InstanceRef) {
    if (from === to) {
      return;
    }
    // Somebody may have spoken of the new name before anything had it.
    yield* forget(to);
    for (const place of PLACES) {
      yield* sql`
        UPDATE ${sql(place)} SET settings = jsonb_set(
          settings #- ARRAY['equipment', ${from}::text], ARRAY['equipment', ${to}::text], settings->'equipment'->${from}::text
        ) WHERE settings->'equipment' ? ${from}
      `;
      yield* sql`
        UPDATE ${sql(place)} SET settings = jsonb_set(
          settings, ARRAY['mains', ${kindOf(from)}::text], to_jsonb(${to}::text)
        ) WHERE settings->'mains'->>${kindOf(from)}::text = ${from}
      `;
    }
    yield* sql`UPDATE project_equipment SET ref = ${to} WHERE ref = ${from}`;
    yield* sql`UPDATE thread_equipment SET ref = ${to} WHERE ref = ${from}`;
    yield* sql`
        UPDATE threads SET agent_takes = array_replace(agent_takes, ${from}, ${to}) WHERE ${from}::text = ANY(agent_takes)
      `;
    yield* sql`UPDATE equipment_declined SET ref = ${to} WHERE ref = ${from}`;
    yield* sql`UPDATE said_by_hand SET thing = ${thing(to)}::text::jsonb WHERE thing @> ${thing(from)}::text::jsonb`;
    yield* sql`
      UPDATE said_by_hand SET thing = jsonb_set(thing, '{target}', to_jsonb(${nameOf(to)}::text))
      WHERE ${isForOne("thing", from)}
    `;
    // A policy that says never of it goes on to say so.
    yield* sql`
      UPDATE policies SET lines = (
        SELECT jsonb_agg(CASE WHEN line->'thing' = ${thing(from)}::text::jsonb
          THEN jsonb_set(line, '{thing}', ${thing(to)}::text::jsonb) ELSE line END ORDER BY n)
        FROM jsonb_array_elements(lines) WITH ORDINALITY AS each(line, n)
      ) WHERE lines @> jsonb_build_array(jsonb_build_object('thing', ${thing(from)}::text::jsonb))
    `;
    yield* sql`
      UPDATE policies SET lines = (
        SELECT jsonb_agg(CASE WHEN ${isForOne("line->'thing'", from)}
          THEN jsonb_set(line, '{thing,target}', to_jsonb(${nameOf(to)}::text)) ELSE line END ORDER BY n)
        FROM jsonb_array_elements(lines) WITH ORDINALITY AS each(line, n)
      ) WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(lines) AS line WHERE ${isForOne("line->'thing'", from)})
    `;
  });

  return InstanceNames.of({ forget, forgetGroup, say, rename });
});

export const InstanceNamesLive = Layer.effect(InstanceNames, makeInstanceNames());
