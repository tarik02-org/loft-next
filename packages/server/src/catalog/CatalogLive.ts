import { oncePerMoment } from "@loft/database/Moment";
import { now } from "@loft/database/time";
import { CommandShell } from "@loft/domain/CommandShell";
import * as Environment from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import { NotFound, Rejected } from "@loft/domain/error";
import { CopyRule } from "@loft/domain/FileSettings";
import { Level, levelNamed } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import { Line } from "@loft/domain/Permission";
import { Policy } from "@loft/domain/Policy";
import { Preset } from "@loft/domain/Preset";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import * as Settings from "@loft/domain/Settings";
import type { GlobalSettingsChange } from "@loft/domain/SettingsChange";
import { ToolWords, wordsAfter } from "@loft/domain/ToolWords";
import type { SayOfTools } from "@loft/domain/ToolWords";
import { WORKSPACE } from "@loft/domain/WorkspaceFile";
import * as Zone from "@loft/domain/Zone";
import { NO_ZONE } from "@loft/domain/Zones";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { atomically, inserted, mustBeThere, query, rejectable } from "@loft/database/statements";
import { makeFitting, rows, uuid, uuids } from "@loft/database/Store";
import { CredentialUser } from "./CredentialUser.ts";
import { InstanceNames } from "./InstanceNames.ts";
import { InstanceNamesLive } from "./InstanceNamesLive.ts";
import { Catalog } from "./Catalog.ts";
import { changeSettings } from "./changeSettings.ts";
import { holdingPlaces } from "./holdingPlaces.ts";
import { allowsLocal } from "../site/allowsLocal.ts";
import { ENVIRONMENT_ZONES } from "./zonedTables.ts";

// None of these is left out where it is broken: with it would go what agents may not do.
const asZones = rows(Zone.Zone);
const asPolicies = rows(Policy);
const PresetRow = Schema.Struct({ ...Preset.fields, description: Schema.NullOr(Schema.String) });
const asPresets = rows(PresetRow);
const asDefaults = rows(
  Schema.Struct({ settings: Settings.GlobalSettings, presets: Schema.Array(PresetRow), hasAgents: Schema.Boolean }),
);
const asLevels = rows(Level);
const Shells = Schema.Array(CommandShell);
const EnvironmentRow = Schema.Struct({
  ...Environment.Environment.fields,
  copies: Schema.NullOr(CopyRule),
  folder: Schema.NullOr(Environment.Environment.fields.folder.schema),
  shell: Schema.NullOr(Schema.String),
  shells: Schema.NullOr(Shells),
  isOff: Schema.Boolean,
});
const asEnvironments = rows(EnvironmentRow);
const asSettings = rows(Schema.Struct({ settings: Settings.GlobalSettings }));
const asIds = rows(Schema.Struct({ id: Schema.String }));
const asCredentialUsers = rows(Schema.Struct({ ...CredentialUser.fields, id: Environment.Environment.fields.id }));
const asNames = rows(Schema.Struct({ name: Schema.String }));
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Settings.PlaceSettings));
const asToolWords = rows(Schema.Struct({ words: ToolWords }));
const encodeToolWords = Schema.encodeEffect(Schema.fromJsonString(ToolWords));
const encodeLines = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Line)));
const encodeShells = Schema.encodeEffect(Schema.fromJsonString(Shells));
const encodeTarget = Schema.encodeEffect(Schema.fromJsonString(Environment.Target));

const presetOf = ({ description, ...preset }: typeof PresetRow.Type): Preset =>
  description === null ? preset : { ...preset, description };

const updated =
  (entity: NotFound["entity"], id: string) =>
  <A>(row: A | undefined) =>
    row === undefined ? Effect.fail(new NotFound({ entity, id })) : Effect.succeed(row);

/** Agents say where they work by one name, so an environment cannot be called as the project's own files are. */
const checkName = (name: string) =>
  name === WORKSPACE
    ? Effect.fail(
        new Rejected({
          reason: { _tag: "NameTaken" },
          detail: `"${WORKSPACE}" is what the server's own files are called`,
        }),
      )
    : Effect.void;

export const makeCatalog = Effect.fn("makeCatalog")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const isLocalAllowed = yield* allowsLocal;

  const names = yield* InstanceNames;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  const zoneRows = (condition: Statement.Fragment) =>
    sql`SELECT o.id::text, o.name, o.is_usual AS "isUsual", o.settings FROM zones o WHERE ${condition} ORDER BY o.created_at`.pipe(
      asZones,
      query,
    );
  const environments = (condition: Statement.Fragment) => sql`
      SELECT o.id::text, o.name, o.target, ${zonesOf(sql, ENVIRONMENT_ZONES, "o")} AS zones, o.copies, o.folder,
        o.shell, o.shells,
        EXISTS (SELECT 1 FROM turned_off t WHERE t.page = ${ENVIRONMENTS} AND t.row = o.id::text) AS "isOff"
      FROM environments o WHERE ${condition} ORDER BY o.name
    `;
  const environmentOf = ({
    copies,
    folder,
    shell,
    shells,
    isOff,
    ...environment
  }: typeof EnvironmentRow.Type): Environment.Environment => ({
    ...environment,
    ...(copies === null ? {} : { copies }),
    ...(folder === null ? {} : { folder }),
    ...(shell === null ? {} : { shell }),
    ...(shells === null ? {} : { shells }),
    ...((environment.target._tag === "Local" && !isLocalAllowed) || (environment.target._tag === "Ssh" && isOff)
      ? { isTurnedOff: true }
      : {}),
  });
  const fitting = (yield* makeFitting())("environments", EnvironmentRow);
  const environmentRows = (condition: Statement.Fragment) =>
    Effect.map(environments(condition).pipe(asEnvironments, query), (all) => all.map(environmentOf));

  const policyPlaces = holdingPlaces(sql, "policy_places", "policy_id");
  const policyRows = (condition: Statement.Fragment) =>
    sql`
      SELECT o.id::text, o.name, o.lines, ${policyPlaces.holds} AS holds
      FROM policies o WHERE NOT o.is_level AND ${condition} ORDER BY lower(o.name)
    `.pipe(asPolicies, query);

  const presetPlaces = holdingPlaces(sql, "settings_preset_places", "preset_id");
  const presets = (condition: Statement.Fragment) => sql`
    SELECT o.id::text, o.name, o.description, o.mode, o.priority::float8, o.settings, ${presetPlaces.holds} AS holds
    FROM settings_presets o WHERE ${condition} ORDER BY o.priority DESC, o.id DESC
  `;
  const presetRows = (condition: Statement.Fragment) =>
    Effect.map(presets(condition).pipe(asPresets, query), (all) => all.map(presetOf));

  const levelRows = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text, name, lines, replaced_by AS "replacedBy" FROM policies
      WHERE is_level AND ${condition} ORDER BY lower(name)
    `.pipe(asLevels, query);

  /** The row a write answered with; none was written if there is nothing to change. */
  const written = Effect.fnUntraced(function* <A>(
    ids: ReadonlyArray<{ readonly id: string }>,
    read: (condition: Statement.Fragment) => Effect.Effect<ReadonlyArray<A>>,
  ) {
    const [id] = ids;
    const [row] = id === undefined ? [] : yield* read(sql`id = ${id.id}`);
    return row;
  });

  const setEnvironmentZones = (id: string, { zones }: Environment.SaveEnvironment) =>
    provideSql(setZones(ENVIRONMENT_ZONES, id, zones));

  /** Writes a row with what belongs to it. */
  const save = <Input, A, E, R>(
    row: Effect.Effect<ReadonlyArray<{ readonly id: string }>, E, R>,
    parts: (id: string, input: Input) => Effect.Effect<void, E, R>,
    input: Input,
    read: (condition: Statement.Fragment) => Effect.Effect<ReadonlyArray<A>>,
  ) =>
    Effect.gen(function* () {
      const ids = yield* row;
      for (const { id } of ids) {
        yield* parts(id, input);
      }
      return yield* written(ids, read);
    }).pipe(sql.withTransaction, rejectable);

  const zones = oncePerMoment(() => zoneRows(sql`true`).pipe(Effect.withSpan("Catalog.zones")))(undefined);

  const usualZone = Effect.flatMap(zoneRows(sql`o.is_usual`), ([zone]) =>
    zone === undefined ? Effect.die(new Error("No zone is the usual one")) : Effect.succeed(zone),
  );

  const createZone: Catalog["Service"]["createZone"] = Effect.fn("Catalog.createZone")(function* (input, newId) {
    const settings = yield* Effect.orDie(encodeSettings(input.settings));
    const row = asIds(sql`
      INSERT INTO zones (id, name, settings, created_at)
      VALUES (${newId ?? sql`DEFAULT`}, ${input.name}, ${settings}::text::jsonb, ${yield* now}) RETURNING id::text
    `);
    return yield* Effect.flatMap(written(yield* row.pipe(rejectable), zoneRows), mustBeThere());
  });

  const updateZone: Catalog["Service"]["updateZone"] = Effect.fn("Catalog.updateZone")(
    function* (id, { name, isUsual, settings = {} }) {
      if (!(yield* changeSettings(["zones", id], settings))) {
        return yield* new NotFound({ entity: "Zone", id });
      }
      if (name !== undefined) {
        yield* rejectable(sql`UPDATE zones SET name = ${name} WHERE id = ${uuid(id)}`);
      }
      if (isUsual === true) {
        // One after the other, as there is never more than one.
        yield* sql`UPDATE zones SET is_usual = false WHERE is_usual AND id <> ${uuid(id)}`;
        yield* sql`UPDATE zones SET is_usual = true WHERE id = ${uuid(id)}`;
      }
      return yield* Effect.flatMap(written([{ id }], zoneRows), mustBeThere());
    },
    atomically,
    provideSql,
  );

  const removeZone: Catalog["Service"]["removeZone"] = Effect.fn("Catalog.removeZone")(function* (id) {
    const [zone] = yield* zoneRows(sql`o.id = ${uuid(id)} AND o.is_usual`);
    if (zone !== undefined) {
      return yield* new Rejected({
        reason: { _tag: "InUse" },
        detail: `New projects are in ${zone.name}. Use another zone for them first`,
      });
    }
    yield* sql`DELETE FROM zones WHERE id = ${uuid(id)}`.pipe(
      rejectable,
      Effect.catchTag(
        "Rejected",
        ({ reason }) =>
          new Rejected({
            reason,
            detail:
              "Projects, also recently deleted ones, or things of a plugin, such as memories, still belong to this zone",
          }),
      ),
    );
    return undefined;
  });

  const settingsInCatalog = Effect.map(
    sql`SELECT settings FROM global_settings`.pipe(asSettings, query),
    ([row]) => row?.settings ?? {},
  );

  const defaults = oncePerMoment(() =>
    sql`
      SELECT coalesce((SELECT settings FROM global_settings), '{}') AS settings,
        (SELECT coalesce(jsonb_agg(p), '[]') FROM (${presets(sql`true`)}) p) AS presets,
        EXISTS (SELECT 1 FROM agents) AS "hasAgents"
    `.pipe(
      asDefaults,
      inserted,
      query,
      Effect.map(({ presets: all, ...found }) => ({ ...found, presets: all.map(presetOf) })),
    ),
  )(undefined);

  const changeSettingsInCatalog = Effect.fn("Catalog.changeSettings")(
    (change: GlobalSettingsChange) => Effect.asVoid(changeSettings(["global_settings"], change)),
    atomically,
    provideSql,
  );

  const policies = policyRows(sql`true`);

  const createPolicy: Catalog["Service"]["createPolicy"] = Effect.fn("Catalog.createPolicy")(function* (input, newId) {
    const json = yield* Effect.orDie(encodeLines(input.lines));
    const row = asIds(sql`
      INSERT INTO policies (id, name, lines, is_level)
      VALUES (${newId ?? sql`DEFAULT`}, ${input.name}, ${json}::text::jsonb, false) RETURNING id::text
    `);
    return yield* Effect.flatMap(save(row, policyPlaces.set, input, policyRows), mustBeThere());
  });

  const updatePolicy: Catalog["Service"]["updatePolicy"] = Effect.fn("Catalog.updatePolicy")(function* (id, input) {
    const json = yield* Effect.orDie(encodeLines(input.lines));
    const row = asIds(sql`
      UPDATE policies SET name = ${input.name}, lines = ${json}::text::jsonb
      WHERE id = ${uuid(id)} AND NOT is_level RETURNING id::text
    `);
    return yield* Effect.flatMap(save(row, policyPlaces.set, input, policyRows), updated("Policy", id));
  });

  const removePolicy: Catalog["Service"]["removePolicy"] = Effect.fn("Catalog.removePolicy")((id) =>
    sql`DELETE FROM policies WHERE id = ${uuid(id)} AND NOT is_level`.pipe(query, Effect.asVoid),
  );

  const presetsInCatalog = oncePerMoment(() => presetRows(sql`true`))(undefined);

  const createPreset: Catalog["Service"]["createPreset"] = Effect.fn("Catalog.createPreset")(function* (input, newId) {
    const settings = yield* Effect.orDie(encodeSettings(input.settings));
    const time = yield* now;
    const row = asIds(sql`
      INSERT INTO settings_presets (id, name, description, mode, priority, settings, created_at, updated_at)
      VALUES (${newId ?? sql`DEFAULT`}, ${input.name}, ${input.description ?? null}, ${input.mode},
        ${input.priority}, ${settings}::text::jsonb, ${time}, ${time}) RETURNING id::text
    `);
    return yield* Effect.flatMap(save(row, presetPlaces.set, input, presetRows), mustBeThere());
  });

  const updatePreset: Catalog["Service"]["updatePreset"] = Effect.fn("Catalog.updatePreset")(function* (id, input) {
    const row = asIds(sql`
      UPDATE settings_presets SET name = ${input.name}, description = ${input.description ?? null},
        mode = ${input.mode}, priority = ${input.priority}, updated_at = ${yield* now}
      WHERE id = ${uuid(id)} RETURNING id::text
    `);
    return yield* Effect.flatMap(save(row, presetPlaces.set, input, presetRows), updated("Preset", id));
  });

  const configurePreset: Catalog["Service"]["configurePreset"] = Effect.fn("Catalog.configurePreset")(
    function* (id, change) {
      if (!(yield* changeSettings(["settings_presets", id], change))) {
        return yield* new NotFound({ entity: "Preset", id });
      }
      return yield* Effect.flatMap(written([{ id }], presetRows), mustBeThere());
    },
    atomically,
    provideSql,
  );

  const removePreset: Catalog["Service"]["removePreset"] = Effect.fn("Catalog.removePreset")((id) =>
    sql`DELETE FROM settings_presets WHERE id = ${uuid(id)}`.pipe(query, Effect.asVoid),
  );

  const toolWords = sql`SELECT words || jsonb_build_object('set', name) AS words FROM tool_words ORDER BY name`.pipe(
    asToolWords,
    query,
    Effect.map((all) => all.map(({ words }) => words)),
  );

  const sayOfTools = Effect.fn("Catalog.sayOfTools")(
    function* (change: SayOfTools) {
      const { set } = change;
      yield* query(
        sql`INSERT INTO tool_words (name, words) VALUES (${set}, '{"categories":{},"tools":{}}') ON CONFLICT DO NOTHING`,
      );
      const [row] = yield* sql`
        SELECT words || jsonb_build_object('set', name) AS words FROM tool_words WHERE name = ${set} FOR UPDATE
      `.pipe(asToolWords, query);
      const before = row?.words ?? { categories: {}, tools: {} };
      const json = yield* Effect.orDie(encodeToolWords({ ...wordsAfter(before, change), set }));
      yield* query(sql`UPDATE tool_words SET words = ${json}::text::jsonb - 'set' WHERE name = ${set}`);
    },
    atomically,
    provideSql,
  );

  const levels = levelRows(sql`true`);

  const createLevel: Catalog["Service"]["createLevel"] = Effect.fn("Catalog.createLevel")(
    function* ({ name, lines, hideOriginal, makeDefault }, newId) {
      const json = yield* Effect.orDie(encodeLines(lines));
      const ids = yield* sql`
        INSERT INTO policies (id, name, lines, is_level)
        VALUES (${newId ?? sql`DEFAULT`}, ${name}, ${json}::text::jsonb, true) RETURNING id::text
      `.pipe(asIds, rejectable);

      const level = yield* Effect.flatMap(written(ids, levelRows), mustBeThere());
      if (hideOriginal !== undefined || makeDefault) {
        yield* changeSettings(["global_settings"], ({ hiddenLevels = [] }) =>
          Effect.succeed({
            ...(makeDefault ? { level: level.id } : {}),
            ...(hideOriginal !== undefined && !hiddenLevels.includes(hideOriginal)
              ? { hiddenLevels: [...hiddenLevels, hideOriginal] }
              : {}),
          }),
        );
      }

      return level;
    },
    atomically,
    provideSql,
  );

  const updateLevel: Catalog["Service"]["updateLevel"] = Effect.fn("Catalog.updateLevel")(function* (
    id,
    { name, lines },
  ) {
    const json = yield* Effect.orDie(encodeLines(lines));
    const ids = yield* sql`
      UPDATE policies SET name = ${name}, lines = ${json}::text::jsonb
      WHERE id = ${uuid(id)} AND is_level AND replaced_by IS NULL RETURNING id::text
    `.pipe(asIds, rejectable);
    return yield* Effect.flatMap(written(ids, levelRows), updated("Level", id));
  });

  const removeLevel = Effect.fn("Catalog.removeLevel")(function* (id: LevelId, replacedBy: LevelId) {
    const left = (yield* levelRows(sql`true`)).filter((level) => level.id !== id);
    if (levelNamed(left, replacedBy).id !== replacedBy) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "Name another level that is there" });
    }
    yield* query(sql`UPDATE policies SET replaced_by = ${replacedBy} WHERE id = ${uuid(id)} AND is_level`);
    return undefined;
  });

  // Every run of an agent reads them.
  const thereNow = (condition: Statement.Fragment) =>
    Effect.map(environments(sql`o.removed_at IS NULL AND ${condition}`).pipe(fitting, query), (all) =>
      all.map(environmentOf),
    );
  const environmentsInCatalog = oncePerMoment(() => thereNow(sql`true`))(undefined);

  const environmentsAmong: Catalog["Service"]["environmentsAmong"] = Effect.fn("Catalog.environmentsAmong")(
    ({ ids, names: called }) =>
      ids.length === 0 && called.length === 0
        ? Effect.succeed([])
        : thereNow(sql`(o.id = ANY(${uuids(ids)}::uuid[]) OR o.name = ANY(${called}::text[]))`),
  );

  const environment: Catalog["Service"]["environment"] = Effect.fn("Catalog.environment")(function* (id) {
    const [found] = yield* environmentRows(sql`o.id = ${uuid(id)}`);
    return found ?? (yield* new NotFound({ entity: "Environment", id }));
  });

  const createEnvironment: Catalog["Service"]["createEnvironment"] = Effect.fn("Catalog.createEnvironment")(
    function* (input, newId) {
      yield* checkName(input.name);
      const target = yield* Effect.orDie(encodeTarget(input.target));
      const row = asIds(sql`
      INSERT INTO environments (id, name, target, copies, folder, shell)
      VALUES (${newId ?? sql`DEFAULT`}, ${input.name}, ${target}::text::jsonb, ${input.copies ?? null}, ${input.folder ?? null},
        ${input.shell ?? null}) RETURNING id::text
    `);
      return yield* Effect.flatMap(save(row, setEnvironmentZones, input, environmentRows), mustBeThere());
    },
  );

  const updateEnvironment: Catalog["Service"]["updateEnvironment"] = Effect.fn("Catalog.updateEnvironment")(
    function* (id, input) {
      yield* checkName(input.name);
      const target = yield* Effect.orDie(encodeTarget(input.target));
      const row = Effect.gen(function* () {
        const [before] = yield* asNames(sql`SELECT name FROM environments WHERE id = ${uuid(id)} FOR UPDATE`);
        const ids = yield* asIds(sql`
        UPDATE environments SET name = ${input.name}, target = ${target}::text::jsonb,
          copies = ${input.copies ?? null}, folder = ${input.folder ?? null}, shell = ${input.shell ?? null}
        WHERE id = ${uuid(id)} RETURNING id::text
      `);
        if (before !== undefined) {
          yield* names.rename(refOf(ENV, before.name), refOf(ENV, input.name));
        }
        return ids;
      });
      return yield* Effect.flatMap(save(row, setEnvironmentZones, input, environmentRows), updated("Environment", id));
    },
  );

  const noteShells: Catalog["Service"]["noteShells"] = Effect.fn("Catalog.noteShells")(function* (id, shells) {
    const json = yield* Effect.orDie(encodeShells(shells));
    yield* query(sql`
      UPDATE environments SET shells = ${json}::text::jsonb
      WHERE id = ${uuid(id)} AND shells IS DISTINCT FROM ${json}::text::jsonb
    `);
  });

  const leadEnvironment: Catalog["Service"]["leadEnvironment"] = Effect.fn("Catalog.leadEnvironment")(
    function* (id, wanted) {
      const target = yield* Effect.orDie(encodeTarget(wanted));
      yield* query(sql`UPDATE environments SET target = ${target}::text::jsonb WHERE id = ${uuid(id)}`);
    },
  );

  const retireEnvironment: Catalog["Service"]["retireEnvironment"] = Effect.fn("Catalog.retireEnvironment")((id) =>
    Effect.gen(function* () {
      const gone = yield* asNames(sql`
        UPDATE environments SET removed_at = ${yield* now} WHERE id = ${id} RETURNING name
      `);
      yield* Effect.forEach(gone, ({ name }) => names.forget(refOf(ENV, name)), { discard: true });
      yield* sql`DELETE FROM project_environments WHERE environment_id = ${id}`;
      yield* provideSql(Effect.orDie(setZones(ENVIRONMENT_ZONES, id, NO_ZONE)));
    }).pipe(sql.withTransaction, query),
  );

  const credentialUsers = sql`
    SELECT o.id::text, o.name, o.target->>'credential' AS ref, ${zonesOf(sql, ENVIRONMENT_ZONES, "o")} AS zones
    FROM environments o WHERE o.removed_at IS NULL AND o.target->>'credential' IS NOT NULL ORDER BY o.name
  `.pipe(asCredentialUsers, query);

  const removeEnvironment: Catalog["Service"]["removeEnvironment"] = Effect.fn("Catalog.removeEnvironment")((id) =>
    Effect.gen(function* () {
      const gone = yield* asNames(sql`DELETE FROM environments WHERE id = ${uuid(id)} RETURNING name`);
      yield* Effect.forEach(gone, ({ name }) => names.forget(refOf(ENV, name)), { discard: true });
      yield* sql`DELETE FROM turned_off WHERE page = ${ENVIRONMENTS} AND row = ${id}`;
    }).pipe(
      sql.withTransaction,
      rejectable,
      Effect.catchTag(
        "Rejected",
        ({ reason }) =>
          new Rejected({
            reason,
            detail: "Loft makes environments there. Remove it from the sandbox providers first",
          }),
      ),
      Effect.asVoid,
    ),
  );

  return Catalog.of({
    zones,
    usualZone,
    createZone,
    updateZone,
    removeZone,
    settings: settingsInCatalog,
    defaults,
    changeSettings: changeSettingsInCatalog,
    policies,
    createPolicy,
    updatePolicy,
    removePolicy,
    presets: presetsInCatalog,
    createPreset,
    updatePreset,
    configurePreset,
    removePreset,
    toolWords,
    sayOfTools,
    levels,
    createLevel,
    updateLevel,
    removeLevel,
    environments: environmentsInCatalog,
    environmentsAmong,
    environment,
    createEnvironment,
    updateEnvironment,
    noteShells,
    leadEnvironment,
    retireEnvironment,
    credentialUsers,
    removeEnvironment,
  });
});

export const CatalogLive = Layer.effect(Catalog, makeCatalog()).pipe(Layer.provide(InstanceNamesLive));
