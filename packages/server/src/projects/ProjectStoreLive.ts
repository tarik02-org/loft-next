import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import type { Topic } from "@loft/domain/Change";
import { OWN_STORE } from "@loft/domain/Credential";
import { EquipmentWord, InstanceRef } from "@loft/domain/Equipment";
import { nameForProject } from "@loft/domain/Policy";
import * as Project from "@loft/domain/Project";
import { Settings } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import { Zones } from "@loft/domain/Zones";
import { ENVIRONMENT_ZONES } from "../catalog/zonedTables.ts";
import { hasZone, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { CHANNEL } from "../changes/watchedTables.ts";
import { workFrom } from "../history/workLine.ts";
import { Branch, Obstacle, ProjectStore, StoredLayout } from "./ProjectStore.ts";
import { wordsOfProject, wordsWithin } from "./wordsWithin.ts";

const TREE_LOCK = "loft-projects";

const asProjects = rows(Project.Project);
const asLayouts = rows(StoredLayout);
const asBranches = rows(Branch);
const asIds = rows(Schema.Struct({ id: Project.ProjectId }));
const asDeleted = rows(Project.DeletedProject);
const asNames = rows(Schema.Struct({ name: Schema.String }));
const asObstacles = rows(Obstacle);
const asRefs = rows(Schema.Struct({ ref: InstanceRef }));
const asWords = rows(EquipmentWord);
const asWork = rows(
  Schema.Struct({
    projectId: Project.ProjectId,
    words: Schema.Array(EquipmentWord),
    ofProject: Schema.Array(EquipmentWord),
  }),
);
const encodeLayout = Schema.encodeEffect(Schema.fromJsonString(Project.Layout));
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Settings));

type Id = Project.ProjectId;

const encodeZones = Schema.encodeEffect(Schema.fromJsonString(Zones));

export const makeProjectStore = Effect.fn("makeProjectStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("projects", Project.Project);

  const statement = (condition: Statement.Fragment) => sql`
    SELECT o.id::text, o.parent_id::text AS "parentId", o.zone_id::text AS "zoneId", o.name, o.is_named AS "isNamed",
      o.settings, ARRAY(
        SELECT e.environment_id::text FROM project_environments e WHERE e.project_id = o.id ORDER BY 1
      ) AS "environmentIds", (
        SELECT coalesce(json_agg(json_build_object('ref', w.ref, 'isHere', w.is_here, 'by', w.by) ORDER BY w.ref), '[]')
        FROM project_equipment w WHERE w.project_id = o.id
      ) AS equipment, o.settled, o.pin, ${millisOf(sql, "o.snoozed_until")} AS "snoozedUntil",
      ${millisOf(sql, "o.created_at")} AS "createdAt", ${millisOf(sql, "o.touched_at")} AS "touchedAt",
      ${millisOf(sql, "o.reopened_at")} AS "reopenedAt",
      o.settles_only_by_hand AS "settlesOnlyByHand"
    FROM projects o WHERE ${condition} ORDER BY o.created_at, o.id
  `;
  const there = (condition: Statement.Fragment) => statement(sql`o.deleted_at IS NULL AND (${condition})`);
  const projects = (condition: Statement.Fragment) => asProjects(there(condition));

  /** The one, and those that it is inside of. */
  const upFrom = (id: Id) => sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id FROM projects WHERE id = ${uuid(id)} AND deleted_at IS NULL
      UNION ALL SELECT w.id, w.parent_id FROM projects w JOIN up ON w.id = up.parent_id
    ) SELECT id FROM up
  `;
  /** The one, and all that is inside it. */
  const downFrom = (id: Id) => sql`
    WITH RECURSIVE down AS (
      SELECT id FROM projects WHERE id = ${uuid(id)} AND deleted_at IS NULL
      UNION ALL SELECT w.id FROM projects w JOIN down ON w.parent_id = down.id WHERE w.deleted_at IS NULL
    ) SELECT id FROM down
  `;
  const idsIn = (selected: Statement.Fragment) =>
    Effect.map(asIds(sql`SELECT id::text FROM (${selected}) AS found`), (found) => found.map(({ id }) => id));

  const each = (ids: ReadonlyArray<Id>) => sql`SELECT unnest(${ids}::text[])::uuid`;
  /** What is attached or was brought in, with the zones that it is in: a word keeps those that it had then. */
  const kept = (selected: Statement.Fragment) => sql`
    SELECT e.project_id, 'env/' || n.name AS ref,
      ${zonesOf(sql, ENVIRONMENT_ZONES, "n")} AS zones
    FROM project_environments e JOIN environments n ON n.id = e.environment_id
    WHERE e.project_id IN (${selected})
    UNION ALL
    SELECT q.project_id, q.ref, q.zones FROM project_equipment q
    WHERE q.project_id IN (${selected}) AND q.is_here AND q.zones IS NOT NULL
    UNION ALL
    SELECT t.project_id, a.ref, coalesce(a.zones, (
      SELECT ${zonesOf(sql, ENVIRONMENT_ZONES, "n")} FROM environments n
      WHERE a.ref = 'env/' || n.name AND n.removed_at IS NULL
    ), '{"_tag":"Only","zoneIds":[]}') FROM thread_equipment a JOIN threads t ON t.id = a.thread_id
    WHERE t.project_id IN (${selected}) AND a.is_here AND (a.zones IS NOT NULL OR starts_with(a.ref, 'env/'))
  `;
  /** The thread that a subagent works for, at the end of all others: what is said for it holds there. */
  const rootOf = (id: ThreadId) => sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id FROM threads WHERE id = ${uuid(id)}
      UNION ALL SELECT w.id, w.parent_id FROM threads w JOIN up ON w.id = up.parent_id
    ) SELECT id FROM up WHERE parent_id IS NULL
  `;

  /** Those that were deleted together with the one, which is at their top. */
  const asideWith = (id: Id) => sql`
    WITH RECURSIVE down AS (
      SELECT id, deleted_at FROM projects WHERE id = ${uuid(id)} AND deleted_at IS NOT NULL
      UNION ALL SELECT w.id, w.deleted_at FROM projects w JOIN down ON w.parent_id = down.id AND w.deleted_at = down.deleted_at
    ) SELECT id::text FROM down
  `;
  const deleted = (condition: Statement.Fragment) =>
    sql`
    SELECT top.id::text, top.name, cardinality(top.ids) - 1 AS inside, ${millisOf(sql, "top.deleted_at")} AS at,
      ${millisOf(sql, sql`top.deleted_at + make_interval(days => ${Project.RESTORABLE_DAYS})`)} AS until
    FROM (
      SELECT w.id, w.name, w.deleted_at, ARRAY(SELECT i.id::uuid FROM (
        WITH RECURSIVE down AS (
          SELECT w.id UNION ALL SELECT i.id FROM projects i JOIN down ON i.parent_id = down.id AND i.deleted_at = w.deleted_at
        ) SELECT id FROM down
      ) AS i) AS ids
      FROM projects w LEFT JOIN projects p ON p.id = w.parent_id
      WHERE w.deleted_at IS NOT NULL AND p.deleted_at IS DISTINCT FROM w.deleted_at
    ) AS top WHERE ${condition} ORDER BY top.deleted_at DESC, top.id
  `.pipe(asDeleted);
  /** Its row alone has changed, and lists of what belongs to it have to be read anew. */
  /** Of a policy `p`: whether it holds in these projects alone. */
  const holdsOnlyIn = (ids: ReadonlyArray<Id>) => sql`
    NOT p.is_level AND EXISTS (SELECT 1 FROM policy_places a WHERE a.policy_id = p.id) AND NOT EXISTS (
      SELECT 1 FROM policy_places a
      WHERE a.policy_id = p.id AND (a.project_id IS NULL OR NOT a.project_id = ANY(${uuids(ids)}::uuid[]))
    )
  `;
  const nameOf = (id: Id) =>
    Effect.map(asNames(sql`SELECT name FROM projects WHERE id = ${uuid(id)}`), ([found]) => found?.name);
  /** Has the policy with the rules of a project go by its new name, unless it has a name of its own or that is taken. */
  const renaming = (id: Id) =>
    Effect.fnUntraced(function* (change: Statement.Statement<unknown>) {
      const before = yield* nameOf(id);
      yield* change;
      const after = yield* nameOf(id);
      if (before === undefined || after === undefined || before === after) {
        return;
      }
      const name = nameForProject(after);
      yield* sql`
        UPDATE policies p SET name = ${name} WHERE p.name = ${nameForProject(before)} AND ${holdsOnlyIn([id])}
          AND NOT EXISTS (SELECT 1 FROM policies o WHERE NOT o.is_level AND o.name = ${name})
      `;
    });

  const tellOfOthers = Effect.forEach(
    ["threads", "waits", "requests", "subscriptions", "credentials"] satisfies ReadonlyArray<Topic>,
    (topic) => sql`SELECT pg_notify(${CHANNEL}, ${topic})`,
    { discard: true },
  );

  const all = Effect.all({
    projects: asProjects(statement(sql`true`)),
    layouts: sql`SELECT id::text, layout FROM projects ORDER BY created_at, id`.pipe(asLayouts),
  });

  const list = fitting(there(sql`true`));

  const whole = projects(sql`true`);

  const some: ProjectStore["Service"]["some"] = Effect.fn("ProjectStore.some")((ids) =>
    projects(sql`o.id = ANY(${uuids(ids)}::uuid[])`),
  );

  const get: ProjectStore["Service"]["get"] = Effect.fn("ProjectStore.get")((id) =>
    Effect.map(projects(sql`o.id = ${uuid(id)}`), ([project]) => project),
  );

  const upFromInStore: ProjectStore["Service"]["upFrom"] = Effect.fn("ProjectStore.upFrom")((id) =>
    projects(sql`o.id IN (${upFrom(id)})`),
  );

  const branches = sql`SELECT id::text, parent_id::text AS "parentId" FROM projects WHERE deleted_at IS NULL`.pipe(
    asBranches,
  );

  const lockTree = Effect.asVoid(sql`SELECT pg_advisory_xact_lock(hashtext(${TREE_LOCK}))`);

  const add: ProjectStore["Service"]["add"] = Effect.fn("ProjectStore.add")(function* (
    { parentId, zoneId, name },
    newId,
  ) {
    const time = yield* now;
    const { id } = yield* sql`
      INSERT INTO projects (id, parent_id, zone_id, name, is_named, created_at, touched_at) VALUES (
        ${newId ?? sql`DEFAULT`}, ${parentId}, ${zoneId}, ${name ?? sql`DEFAULT`}, ${name !== undefined},
        ${time}, ${time}
      ) RETURNING id::text
    `.pipe(asIds, inserted);
    return id;
  });

  const setSettings: ProjectStore["Service"]["setSettings"] = Effect.fn("ProjectStore.setSettings")(
    function* (id, settings) {
      const json = yield* Effect.orDie(encodeSettings(settings));
      yield* sql`UPDATE projects SET settings = ${json}::text::jsonb WHERE id = ${id}`;
    },
  );

  const setParent: ProjectStore["Service"]["setParent"] = Effect.fn("ProjectStore.setParent")(function* (id, parentId) {
    yield* sql`UPDATE projects SET parent_id = ${parentId} WHERE id = ${id}`;
  });

  const lift: ProjectStore["Service"]["lift"] = Effect.fn("ProjectStore.lift")(function* (id) {
    const parent = sql`(SELECT parent_id FROM projects WHERE id = ${uuid(id)})`;
    yield* sql`UPDATE projects SET parent_id = ${parent} WHERE parent_id = ${uuid(id)}`;
  });

  const setName: ProjectStore["Service"]["setName"] = Effect.fn("ProjectStore.setName")((id, name) =>
    sql`
      UPDATE projects SET name = coalesce(${name}, name), is_named = ${name !== null} WHERE id = ${uuid(id)}
    `.pipe(renaming(id)),
  );

  const followTitle: ProjectStore["Service"]["followTitle"] = Effect.fn("ProjectStore.followTitle")((id) =>
    sql`
      UPDATE projects w SET name = first.title FROM (
        SELECT title FROM threads WHERE project_id = ${uuid(id)} AND parent_id IS NULL ORDER BY created_at, id LIMIT 1
      ) AS first WHERE w.id = ${uuid(id)} AND NOT w.is_named AND w.name <> first.title
    `.pipe(renaming(id)),
  );

  const setPinned: ProjectStore["Service"]["setPinned"] = Effect.fn("ProjectStore.setPinned")(function* (id, isPinned) {
    yield* sql`
      UPDATE projects SET pin = CASE WHEN ${isPinned}::boolean
        THEN coalesce(pin, (SELECT coalesce(max(pin), 0) + 1 FROM projects)) END
      WHERE id = ${uuid(id)}
    `;
  });

  const pinOnly: ProjectStore["Service"]["pinOnly"] = Effect.fn("ProjectStore.pinOnly")(function* (ids) {
    yield* sql`UPDATE projects SET pin = array_position(${ids}::text[], id::text) WHERE deleted_at IS NULL`;
  });

  const settle: ProjectStore["Service"]["settle"] = Effect.fn("ProjectStore.settle")(function* (id, isSettled) {
    yield* sql`
      UPDATE projects w SET settled = ${isSettled}${isSettled ? sql`` : sql`, reopened_at = ${yield* now}`} WHERE w.id = ${uuid(id)} OR (
        ${isSettled}::boolean AND w.id IN (${downFrom(id)}) AND NOT EXISTS (
          SELECT 1 FROM threads t WHERE t.project_id = w.id AND (
            t.state = 'running' OR t.queued_at IS NOT NULL OR EXISTS (
              SELECT 1 FROM requests r WHERE r.thread_id = t.id AND r.answer IS NULL
                AND coalesce(r.ask->>'isAwaited', 'true') = 'true'
            )
          )
        )
      )
    `;
  });

  const settledIn: ProjectStore["Service"]["settledIn"] = Effect.fn("ProjectStore.settledIn")((id) =>
    Effect.map(asIds(sql`SELECT w.id::text FROM projects w WHERE w.settled AND w.id IN (${downFrom(id)})`), (found) =>
      found.map((one) => one.id),
    ),
  );

  const setSettlesOnlyByHand: ProjectStore["Service"]["setSettlesOnlyByHand"] = Effect.fn(
    "ProjectStore.setSettlesOnlyByHand",
  )(function* (id, isSo) {
    yield* sql`UPDATE projects SET settles_only_by_hand = ${isSo} WHERE id = ${uuid(id)}`;
  });

  const snooze: ProjectStore["Service"]["snooze"] = Effect.fn("ProjectStore.snooze")(function* (id, until) {
    yield* sql`
      UPDATE projects SET
        touched_at = greatest(touched_at, CASE WHEN snoozed_until <= ${yield* now} THEN snoozed_until END),
        snoozed_until = ${timeOf(until)}
      WHERE id = ${uuid(id)}
    `;
  });

  const reopen: ProjectStore["Service"]["reopen"] = Effect.fn("ProjectStore.reopen")(function* (id, { isFirst }) {
    yield* sql`
      UPDATE projects SET ${isFirst ? sql`touched_at = ${yield* now},` : sql``} snoozed_until = NULL,
        settled = CASE WHEN id = ${uuid(id)} THEN NULL ELSE settled END,
        reopened_at = CASE WHEN ${isFirst}::boolean AND id = ${uuid(id)} THEN ${yield* now} ELSE reopened_at END
      WHERE id IN (${upFrom(id)})
    `;
  });

  const comeBack = Effect.fn("ProjectStore.comeBack")(function* (threadId: ThreadId) {
    yield* sql`
      UPDATE projects SET settled = NULL
      WHERE settled AND id = (SELECT project_id FROM threads WHERE id = ${uuid(threadId)})
    `;
  });

  const setAside: ProjectStore["Service"]["setAside"] = Effect.fn("ProjectStore.setAside")(function* (ids) {
    const these = sql`${uuids(ids)}::uuid[]`;
    const gone = yield* sql`
      UPDATE projects SET deleted_at = ${yield* now} WHERE deleted_at IS NULL AND id = ANY(${these}) AND NOT EXISTS (
        SELECT 1 FROM projects i WHERE i.parent_id = ANY(${these}) AND i.deleted_at IS NULL AND NOT i.id = ANY(${these})
      ) RETURNING id
    `;
    yield* tellOfOthers;
    return gone.length > 0;
  });

  const asideWithInStore: ProjectStore["Service"]["asideWith"] = Effect.fn("ProjectStore.asideWith")((id) =>
    Effect.map(asIds(sql`SELECT id::text FROM (${asideWith(id)}) AS found`), (found) => found.map((one) => one.id)),
  );

  const aside = deleted(sql`true`);

  const asideOf = Effect.fn("ProjectStore.asideOf")((id: string) =>
    Effect.map(
      deleted(sql`EXISTS (
        SELECT 1 FROM projects m WHERE m.id = ANY(top.ids) AND (
          m.id = ${uuid(id)} OR EXISTS (SELECT 1 FROM threads t WHERE t.project_id = m.id AND t.id = ${uuid(id)})
        )
      )`),
      ([found]) => found,
    ),
  );

  const asideBefore = Effect.fn("ProjectStore.asideBefore")((time: number) =>
    Effect.map(deleted(sql`top.deleted_at < ${timeOf(time)}`), (found) => found.map(({ id }) => id)),
  );

  const restore: ProjectStore["Service"]["restore"] = Effect.fn("ProjectStore.restore")(function* (id) {
    const ids = yield* asIds(asideWith(id));
    const back = sql`${uuids(ids.map((one) => one.id))}::uuid[]`;
    yield* sql`
      UPDATE projects w SET deleted_at = NULL, parent_id = CASE WHEN w.parent_id = ANY(${back}) THEN w.parent_id
        ELSE (SELECT p.id FROM projects p WHERE p.id = w.parent_id AND p.deleted_at IS NULL) END
      WHERE w.id = ANY(${back})
    `;
    // What came meanwhile is not made up for: an event is heard of from now on.
    yield* sql`
      UPDATE subscriptions SET cursor = NULL
      WHERE thread_id IN (SELECT t.id FROM threads t WHERE t.project_id = ANY(${back}))
    `;
    yield* tellOfOthers;
    return ids.length > 0;
  });

  const remove: ProjectStore["Service"]["remove"] = Effect.fn("ProjectStore.remove")(function* (ids) {
    // It would hold nowhere then.
    yield* sql`DELETE FROM policies p WHERE ${holdsOnlyIn(ids)}`;
    // One inside that was deleted before may still be restored, to the top.
    yield* sql`
      UPDATE projects SET parent_id = NULL WHERE deleted_at IS NOT NULL
        AND parent_id = ANY(${uuids(ids)}::uuid[]) AND NOT id = ANY(${uuids(ids)}::uuid[])
    `;
    // One of its threads may have been moved elsewhere, and goes on with the agent.
    yield* sql`
        UPDATE agents SET removed_at = coalesce(removed_at, ${yield* now}) WHERE project_id = ANY(${uuids(ids)}::uuid[])
      `;
    return (yield* sql`DELETE FROM projects WHERE id = ANY(${uuids(ids)}::uuid[]) RETURNING id`).length > 0;
  });

  const above: ProjectStore["Service"]["above"] = Effect.fn("ProjectStore.above")((ids) =>
    Effect.map(
      sql`
        SELECT parent_id::text AS id FROM projects WHERE id = ANY(${uuids(ids)}::uuid[])
          AND parent_id IS NOT NULL AND NOT parent_id = ANY(${uuids(ids)}::uuid[]) LIMIT 1
      `.pipe(asIds),
      ([found]) => found?.id,
    ),
  );

  const forgetUsesOfOwn: ProjectStore["Service"]["forgetUsesOfOwn"] = Effect.fn("ProjectStore.forgetUsesOfOwn")(
    function* (ids) {
      // Here and not in `credentials`, which is in a layer above: once the threads are gone, nobody knows whose they were.
      yield* sql`
      DELETE FROM credential_uses u USING credentials c LEFT JOIN threads t ON t.id = c.thread_id
      WHERE u.secret = ${`${OWN_STORE}/`} || c.name
        AND coalesce(c.project_id, t.project_id) = ANY(${uuids(ids)}::uuid[])
    `;
    },
  );

  const layoutInStore: ProjectStore["Service"]["layout"] = Effect.fn("ProjectStore.layout")((id) =>
    Effect.map(
      asLayouts(sql`SELECT id::text, layout FROM projects WHERE id = ${uuid(id)} AND deleted_at IS NULL`),
      ([found]) => found,
    ),
  );

  const setLayout: ProjectStore["Service"]["setLayout"] = Effect.fn("ProjectStore.setLayout")(function* (id, layout) {
    const json = yield* Effect.orDie(encodeLayout(layout));
    const saved = yield* sql`
      UPDATE projects SET layout = ${json}::text::jsonb WHERE id = ${uuid(id)} AND deleted_at IS NULL RETURNING id
    `;
    return saved.length > 0;
  });

  const setEnvironments: ProjectStore["Service"]["setEnvironments"] = Effect.fn("ProjectStore.setEnvironments")(
    function* (id, environmentIds) {
      yield* sql`DELETE FROM project_environments WHERE project_id = ${id}`;
      for (const environmentId of new Set(environmentIds)) {
        yield* sql`INSERT INTO project_environments (project_id, environment_id) VALUES (${id}, ${environmentId})`;
      }
    },
    sql.withTransaction,
  );

  const detach: ProjectStore["Service"]["detach"] = Effect.fn("ProjectStore.detach")(function* (id, name) {
    yield* sql`
      DELETE FROM project_environments w USING environments e
      WHERE w.project_id = ${uuid(id)} AND e.id = w.environment_id AND e.name = ${name}
    `;
  });

  const madeForOther: ProjectStore["Service"]["madeForOther"] = Effect.fn("ProjectStore.madeForOther")(
    (id, environmentIds) =>
      Effect.map(
        sql`
        SELECT e.name FROM machines m JOIN environments e ON e.id = m.environment_id
        WHERE NOT m.kept AND m.project_id IS DISTINCT FROM ${id}::uuid
          AND m.environment_id = ANY(${uuids(environmentIds)}::uuid[])
      `.pipe(asNames),
        ([strange]) => strange?.name,
      ),
  );

  const say: ProjectStore["Service"]["say"] = Effect.fn("ProjectStore.say")(function* (id, { ref, isHere, by }, zones) {
    const json = zones === null ? null : yield* Effect.orDie(encodeZones(zones));
    yield* sql`
      INSERT INTO project_equipment (project_id, ref, is_here, by, zones)
      VALUES (${id}, ${ref}, ${isHere}, ${by}, ${json}::text::jsonb)
      ON CONFLICT (project_id, ref) DO UPDATE SET is_here = excluded.is_here, zones = excluded.zones,
        -- What a person brought in stays theirs.
        by = CASE WHEN project_equipment.is_here AND excluded.is_here AND project_equipment.by = 'person'
          THEN 'person' ELSE excluded.by END
    `;
  });

  const broughtOften: ProjectStore["Service"]["broughtOften"] = Effect.fn("ProjectStore.broughtOften")(
    (parentId, often) =>
      Effect.map(
        sql`
        SELECT e.ref FROM (
          SELECT project_id, ref FROM project_equipment WHERE is_here AND by = 'person'
          UNION
          SELECT t.project_id, a.ref FROM thread_equipment a JOIN threads t ON t.id = a.thread_id
          WHERE a.is_here AND a.by = 'person'
        ) e JOIN projects w ON w.id = e.project_id
        WHERE w.parent_id = ${uuid(parentId)} AND w.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM equipment_declined d WHERE d.project_id = w.parent_id AND d.ref = e.ref)
        GROUP BY e.ref HAVING count(*) >= ${often} ORDER BY e.ref
      `.pipe(asRefs),
        (found) => found.map(({ ref }) => ref),
      ),
  );

  const decline: ProjectStore["Service"]["decline"] = Effect.fn("ProjectStore.decline")(function* (id, ref) {
    yield* sql`
      INSERT INTO equipment_declined (project_id, ref) SELECT id, ${ref} FROM projects WHERE id = ${uuid(id)}
      ON CONFLICT DO NOTHING
    `;
  });

  const wordsOf = Effect.fn("ProjectStore.wordsOf")((id: ThreadId) =>
    asWork(sql`
      WITH RECURSIVE ${workFrom(sql, id)}
      SELECT w.project_id::text AS "projectId", coalesce((
        SELECT json_agg(json_build_object('ref', a.ref, 'isHere', a.is_here, 'by', a.by) ORDER BY a.ref)
        FROM thread_equipment a WHERE a.thread_id = w.id
      ), '[]') AS words, coalesce((
        SELECT json_agg(json_build_object('ref', p.ref, 'isHere', p.is_here, 'by', p.by) ORDER BY p.ref) FROM (
          ${wordsOfProject(sql, sql`w.project_id`)}
        ) p
      ), '[]') AS "ofProject"
      FROM work w WHERE w.parent_id IS NULL ORDER BY w.far
    `),
  );

  const wordsWithinInStore: ProjectStore["Service"]["wordsWithin"] = Effect.fn("ProjectStore.wordsWithin")((id) =>
    asWords(sql`SELECT w.ref, w.is_here AS "isHere", w.by FROM (${wordsWithin(sql, id)}) w ORDER BY w.ref`),
  );

  const sayFor = Effect.fn("ProjectStore.sayFor")(function* (
    id: ThreadId,
    { ref, isHere, by }: EquipmentWord,
    zones: Zones | null,
  ) {
    const json = zones === null ? null : yield* Effect.orDie(encodeZones(zones));
    yield* sql`
      INSERT INTO thread_equipment (thread_id, ref, is_here, by, zones)
      VALUES ((${rootOf(id)}), ${ref}, ${isHere}, ${by}, ${json}::text::jsonb)
      ON CONFLICT (thread_id, ref) DO UPDATE SET is_here = excluded.is_here, zones = excluded.zones,
        -- What a person brought in stays theirs.
        by = CASE WHEN thread_equipment.is_here AND excluded.is_here AND thread_equipment.by = 'person'
          THEN 'person' ELSE excluded.by END
    `;
  });

  const forgetFor = Effect.fn("ProjectStore.forgetFor")(function* (id: ThreadId, ref: InstanceRef) {
    yield* sql`DELETE FROM thread_equipment WHERE thread_id = (${rootOf(id)}) AND ref = ${ref}`;
  });

  const copyWords = Effect.fn("ProjectStore.copyWords")(function* (from: ThreadId, to: ThreadId) {
    yield* sql`
      INSERT INTO thread_equipment (thread_id, ref, is_here, by, zones)
      SELECT ${to}::uuid, a.ref, a.is_here, a.by, a.zones FROM thread_equipment a WHERE a.thread_id = (${rootOf(from)})
    `;
  });

  const downFromInStore: ProjectStore["Service"]["downFrom"] = Effect.fn("ProjectStore.downFrom")((id) =>
    idsIn(downFrom(id)),
  );

  const obstacles: ProjectStore["Service"]["obstacles"] = Effect.fn("ProjectStore.obstacles")((ids, zoneId) =>
    sql`
      SELECT DISTINCT w.name, k.ref AS what FROM (${kept(each(ids))}) k JOIN projects w ON w.id = k.project_id
      WHERE NOT ${hasZone(sql, sql`k.zones`, zoneId)} ORDER BY 1, 2
    `.pipe(asObstacles),
  );

  const sandboxes: ProjectStore["Service"]["sandboxes"] = Effect.fn("ProjectStore.sandboxes")((ids) =>
    sql`
      SELECT w.name, 'env/' || e.name AS what FROM machines m JOIN environments e ON e.id = m.environment_id
      JOIN projects w ON w.id = m.project_id
      WHERE m.project_id = ANY(${uuids(ids)}::uuid[]) AND NOT m.kept AND m.state <> 'deleted' ORDER BY 1, 2
    `.pipe(asObstacles),
  );

  const enter: ProjectStore["Service"]["enter"] = Effect.fn("ProjectStore.enter")(function* (ids, zoneId) {
    yield* sql`UPDATE projects SET zone_id = ${zoneId} WHERE id = ANY(${uuids(ids)}::uuid[])`;
  });

  return ProjectStore.of({
    all,
    list,
    whole,
    some,
    get,
    upFrom: upFromInStore,
    branches,
    lockTree,
    add,
    setSettings,
    setParent,
    lift,
    setName,
    followTitle,
    setPinned,
    pinOnly,
    settle,
    settledIn,
    setSettlesOnlyByHand,
    snooze,
    reopen,
    comeBack,
    setAside,
    asideWith: asideWithInStore,
    aside,
    asideOf,
    asideBefore,
    restore,
    remove,
    above,
    forgetUsesOfOwn,
    layout: layoutInStore,
    setLayout,
    setEnvironments,
    detach,
    madeForOther,
    say,
    broughtOften,
    decline,
    wordsOf,
    wordsWithin: wordsWithinInStore,
    sayFor,
    forgetFor,
    copyWords,
    downFrom: downFromInStore,
    obstacles,
    sandboxes,
    enter,
  });
});

export const ProjectStoreLive = Layer.effect(ProjectStore, makeProjectStore());
