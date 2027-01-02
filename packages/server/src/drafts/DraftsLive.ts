import { query } from "@loft/database/statements";
import { makeAtomically, orDieAway, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { DraftId, DraftKind } from "@loft/domain/Draft";
import type { DraftValue, SaveDraftValue } from "@loft/domain/Draft";
import type { PluginId } from "@loft/domain/Plugin";
import type { PageId } from "@loft/domain/View";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { makeBoard } from "../changes/board.ts";
import { makeNumbers } from "../changes/numbers.ts";
import { watchValues } from "../changes/watchValues.ts";
import { Drafts } from "./Drafts.ts";
import { settled } from "./settled.ts";
import type { Kept, Said } from "./settled.ts";

/** So long the person may still take back that it was removed, and its files are there. */
const KEPT_REMOVED = Duration.days(30);

export const StoredDraft = Schema.Struct({
  id: DraftId,
  kind: DraftKind,
  /** JSON as text, as `others`. None of one that was removed. */
  value: Schema.NullOr(Schema.String),
  others: Schema.NullOr(Schema.String),
});
export type StoredDraft = typeof StoredDraft.Type;

const asDrafts = rows(StoredDraft);

interface Saved {
  readonly at: number;
  readonly page: PageId;
  readonly values: ReadonlyArray<DraftValue>;
}
type Named = Pick<DraftValue, "id" | "kind">;

const NOTHING: Kept = { value: null, others: null };
const idOf = ({ id, isOthers }: Pick<DraftValue, "id" | "isOthers">) => `${id} ${isOthers}`;

/** What a draft has now, of what it did not have. */
const changesOf = ({ id, kind }: Named, before: Kept, { value, others }: Kept): ReadonlyArray<DraftValue> => [
  ...(value === before.value ? [] : [{ id, kind, isOthers: false, value }]),
  ...(others === before.others ? [] : [{ id, kind, isOthers: true, value: others }]),
];

/** The table `drafts`. One that was removed is there for a while, with what it was, and with the files that it had. */
export const makeDraftQueries = Effect.fn("makeDraftQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    /** But for those that were removed. */
    all: sql`SELECT id::text, kind, value, others FROM drafts WHERE removed_at IS NULL`.pipe(asDrafts),
    /** These, also removed ones, which nobody else changes until the transaction is over. */
    locked: (ids: ReadonlyArray<DraftId>) =>
      sql`
        SELECT id::text, kind, CASE WHEN removed_at IS NULL THEN value END AS value, others FROM drafts
        WHERE id = ANY(${uuids(ids)}::uuid[]) ORDER BY id FOR UPDATE
      `.pipe(asDrafts),
    /** Also one that was removed. */
    put: Effect.fn("Drafts.put")(function* ({
      id,
      kind,
      value,
      others,
    }: Pick<StoredDraft, "id" | "kind"> & Kept & { readonly value: string }) {
      yield* sql`
        INSERT INTO drafts (id, kind, value, others) VALUES (${id}::uuid, ${kind}, ${value}, ${others})
        ON CONFLICT (id) DO UPDATE
        SET value = excluded.value, others = excluded.others, removed_at = NULL
      `;
    }),
    remove: Effect.fn("Drafts.remove")(function* (id: DraftId) {
      yield* sql`UPDATE drafts SET removed_at = ${yield* now}, others = NULL WHERE id = ${uuid(id)} AND removed_at IS NULL`;
    }),
    /** All that was filled in for a plugin. */
    forgetPlugin: Effect.fn("Drafts.forgetPlugin")(function* (id: PluginId) {
      yield* sql`DELETE FROM drafts WHERE starts_with(kind, ${`${id}/`})`;
    }),
    /** Those that were removed so long ago. */
    forgetRemoved: Effect.fn("Drafts.forgetRemoved")(function* (after: Duration.Duration) {
      yield* sql`
        DELETE FROM drafts WHERE removed_at < ${yield* now} - ${Duration.toSeconds(after)}::float8 * interval '1 second'
      `;
    }),
  };
});
export type DraftQueries = Effect.Success<ReturnType<typeof makeDraftQueries>>;

export const makeDrafts = Effect.fn("makeDrafts")(function* (store: DraftQueries) {
  const atomically = yield* makeAtomically();
  const saved = makeBoard<Saved>();
  const numbers = makeNumbers();
  // A page may send a value again before the last one is stored, and the later one has to win.
  const inTurn = yield* Semaphore.make(1);

  const all = Effect.map(query(store.all), (found) => found.flatMap((one) => changesOf(one, NOTHING, one)));

  const watch = (page: PageId) =>
    watchValues(saved, numbers, all, idOf, (news) => (news.page === page ? [] : news.values));

  const save = Effect.fn("Drafts.save")(function* (
    page: PageId,
    values: ReadonlyArray<SaveDraftValue>,
    isLast = false,
  ) {
    const said = new Map<DraftId, { readonly named: Named; said: Said }>();
    for (const { id, kind, isOthers, ...one } of values) {
      const before = said.get(id)?.said;
      said.set(id, { named: { id, kind }, said: { ...before, [isOthers ? "others" : "value"]: one } });
    }
    const settle = Effect.gen(function* () {
      const found = yield* store.locked([...said.keys()]);
      const there = new Map(found.map((one) => [one.id, one]));
      const news: Array<DraftValue> = [];
      const otherwise: Array<DraftValue> = [];
      for (const [id, one] of said) {
        const current = there.get(id) ?? NOTHING;
        const next = settled(current, one.said, isLast);
        const changes = changesOf(one.named, current, next);
        if (changes.length > 0) {
          yield* next.value === null
            ? store.remove(id)
            : store.put({ ...one.named, value: next.value, others: next.others });
        }
        news.push(...changes);
        const sent = {
          value: one.said.value === undefined ? current.value : one.said.value.value,
          others: one.said.others === undefined ? current.others : one.said.others.value,
        };
        otherwise.push(...changesOf(one.named, sent, next));
      }
      return { news, otherwise };
    });
    return yield* settle.pipe(
      atomically,
      orDieAway,
      Effect.zip(numbers.next),
      Effect.tap(([{ news }, at]) => saved.tell({ at, page, values: news })),
      Effect.map(([{ otherwise }, at]) => ({ at, otherwise })),
      inTurn.withPermits(1),
    );
  });

  const forgetPlugin = Effect.fnUntraced(function* (id: PluginId) {
    return yield* query(store.forgetPlugin(id));
  });

  const tidy = query(store.forgetRemoved(KEPT_REMOVED));

  return Drafts.of({ watch, save, forgetPlugin, tidy });
});

/** With a look for what can be forgotten, at the start and then every hour. */
export const DraftsLive = Layer.effect(
  Drafts,
  Effect.flatMap(makeDraftQueries(), makeDrafts).pipe(
    Effect.tap(({ tidy }) =>
      tidy.pipe(
        // BOUNDARY: A broken sweep must not stop future attempts to reclaim removed drafts.
        Effect.catchCause((cause) => Effect.logError("Drafts that were removed long ago were not forgotten", cause)),
        Effect.repeat(Schedule.spaced(Duration.hours(1))),
        Effect.forkScoped,
      ),
    ),
  ),
);
