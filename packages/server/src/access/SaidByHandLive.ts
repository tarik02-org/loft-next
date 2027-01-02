import { ask, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { query } from "@loft/database/statements";
import { ByHand } from "@loft/domain/ByHand";
import type { ByHandId, Longer } from "@loft/domain/ByHand";
import type { Saying } from "@loft/domain/Permission";
import { Thing } from "@loft/domain/Permission";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { MarkStore } from "../history/MarkStore.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { workFrom } from "../history/workLine.ts";
import { SaidByHand } from "./SaidByHand.ts";

const Row = Schema.Struct({
  ...ByHand.fields,
  place: Schema.Struct({
    threadId: Schema.NullOr(ThreadId),
    projectId: Schema.NullOr(ProjectId),
    zoneId: Schema.NullOr(ZoneId),
  }),
  turn: Schema.NullOr(Schema.String),
});
type Row = typeof Row.Type;
// None is left out where it is broken: it may say never.
const asRows = rows(Row);
const encodeThing = Schema.encodeEffect(Schema.fromJsonString(Thing));

const placeOf = ({ threadId, projectId, zoneId }: Row["place"]): ByHand["place"] =>
  threadId !== null
    ? { _tag: "Thread", threadId }
    : projectId !== null
      ? { _tag: "Project", projectId }
      : zoneId !== null
        ? { _tag: "Zone", zoneId }
        : { _tag: "Everywhere" };

const sayings = (all: ReadonlyArray<Row>): ReadonlyArray<Saying> =>
  all.map(({ thing, word }) => ({ by: { kind: "hand", name: "" }, lines: [{ thing, word }] }));

export const makeSaidByHand = Effect.fn("makeSaidByHand")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const marks = yield* MarkStore;
  const found = (condition: Statement.Fragment) =>
    Effect.flatMap(now, (time) =>
      sql`
        SELECT o.id::text, o.thing, o.word, o.turn, ${millisOf(sql, "o.ends_at")} AS "endsAt",
          ${millisOf(sql, "o.said_at")} AS "saidAt", jsonb_build_object(
            'threadId', o.thread_id, 'projectId', o.project_id, 'zoneId', o.zone_id
          ) AS place
        FROM said_by_hand o WHERE (o.ends_at IS NULL OR o.ends_at > ${time}) AND ${condition} ORDER BY o.said_at DESC, o.id
      `.pipe(asRows, query),
    );

  const list = Effect.map(found(sql`o.turn IS NULL`), (all) =>
    all.map(({ turn: _turn, place, ...said }) => ({ ...said, place: placeOf(place) })),
  );

  const here: SaidByHand["Service"]["here"] = Effect.fn("SaidByHand.here")(function* (call, places) {
    const projectIds = places.flatMap((place) => place.projectIds);
    const zoneIds = places.map((place) => place.zoneId);
    // What is said for a thread is for all of its work.
    const all = yield* found(sql`
      (o.thread_id IS NULL OR o.thread_id IN (
        WITH RECURSIVE ${workFrom(sql, call.threadId)} SELECT id FROM work
      ))
      AND (o.project_id IS NULL OR o.project_id = ANY(${uuids(projectIds)}::uuid[]))
      AND (o.zone_id IS NULL OR o.zone_id = ANY(${uuids(zoneIds)}::uuid[]))
    `);
    const ofTurns = all.filter(({ turn }) => turn !== null);
    const current = ofTurns.length === 0 ? undefined : yield* ask(marks.turnOf(call));
    const kept = all.filter(({ turn }) => turn === null);
    const at = (isMeant: (place: ByHand["place"]) => boolean) =>
      sayings(kept.filter(({ place }) => isMeant(placeOf(place))));
    return {
      keptAt: ({ projectIds: line, zoneId }) => [
        at(({ _tag }) => _tag === "Everywhere"),
        at((place) => place._tag === "Zone" && place.zoneId === zoneId),
        ...line.map((id) => at((place) => place._tag === "Project" && place.projectId === id)),
        at(({ _tag }) => _tag === "Thread"),
      ],
      forTurn: sayings(ofTurns.filter(({ turn }) => turn === current)),
    };
  });

  const say = Effect.fn("SaidByHand.say")(function* (
    call: MarkedPlace,
    { things, place, lasting }: Longer,
    word: ByHand["word"],
  ) {
    const time = yield* now;
    const isForTurn = lasting._tag === "Turn";
    const turn = isForTurn ? yield* ask(marks.turnOf(call)) : undefined;
    if (isForTurn && turn === undefined) {
      return;
    }
    const endsAt = lasting._tag === "Until" ? timeOf(lasting.endsAt) : sql`NULL::timestamptz`;
    // Only what the thread is inside of has a say there, whatever the answer names.
    const at = isForTurn
      ? sql`SELECT ${uuid(call.threadId)}::uuid AS thread_id, NULL::uuid AS project_id, NULL::uuid AS zone_id`
      : place._tag === "Thread"
        ? // All of a work has it, whichever thread of it has asked.
          sql`SELECT id AS thread_id, NULL::uuid AS project_id, NULL::uuid AS zone_id FROM work ORDER BY far DESC LIMIT 1`
        : place._tag === "Everywhere"
          ? sql`SELECT NULL::uuid AS thread_id, NULL::uuid AS project_id, NULL::uuid AS zone_id`
          : place._tag === "Zone"
            ? sql`SELECT NULL::uuid AS thread_id, NULL::uuid AS project_id, zone_id FROM line WHERE depth = 0 AND zone_id IS NOT NULL`
            : sql`SELECT NULL::uuid AS thread_id, id AS project_id, NULL::uuid AS zone_id FROM line WHERE id = ${uuid(place.projectId)}`;
    yield* query(sql`DELETE FROM said_by_hand WHERE ends_at <= ${time}`);
    for (const thing of things) {
      const json = yield* Effect.orDie(encodeThing(thing));
      yield* query(sql`
        WITH RECURSIVE ${workFrom(sql, call.threadId)}, line AS (
          SELECT p.id, p.parent_id, p.zone_id, 0 AS depth
          FROM projects p JOIN threads t ON t.project_id = p.id WHERE t.id = ${uuid(call.threadId)}
          UNION ALL
          SELECT p.id, p.parent_id, p.zone_id, line.depth + 1 FROM projects p JOIN line ON p.id = line.parent_id
        ), place AS (${at})
        INSERT INTO said_by_hand (thing, word, thread_id, turn, project_id, zone_id, ends_at, said_at)
        SELECT ${json}::text::jsonb, ${word}, thread_id, ${turn ?? null}::text, project_id, zone_id, ${endsAt}, ${time}
        FROM place
      `);
    }
  });

  const takeBack = Effect.fn("SaidByHand.takeBack")(function* (id: ByHandId) {
    // The same may have been said twice, by two people at once.
    yield* query(sql`
      DELETE FROM said_by_hand o USING said_by_hand one
      WHERE one.id = ${uuid(id)} AND o.thing = one.thing AND o.word = one.word AND o.turn IS NULL
        AND o.thread_id IS NOT DISTINCT FROM one.thread_id AND o.project_id IS NOT DISTINCT FROM one.project_id
        AND o.zone_id IS NOT DISTINCT FROM one.zone_id
    `);
  });

  return SaidByHand.of({ list, here, say, takeBack });
});

export const SaidByHandLive = Layer.effect(SaidByHand, makeSaidByHand()).pipe(Layer.provide(MarkStoreLive));
