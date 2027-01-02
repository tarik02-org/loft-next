import { atomically, inserted, query, rejectable } from "@loft/database/statements";
import { makeFitting, rows, uuid, uuids } from "@loft/database/Store";
import { setZones, zonesOf } from "@loft/database/zones";
import { ProjectId } from "@loft/domain/Project";
import { profileIn } from "@loft/domain/whoRuns";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, Zones } from "@loft/domain/Zones";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Profile from "@loft/domain/Profile";
import type { Chosen, ProfileId, SaveAnyProfile } from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Engines } from "../engines/Engines.ts";
import { StoredSpeed } from "../history/StoredSpeed.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { makeBalancing } from "./balancing.ts";
import { overlap } from "./places.ts";
import { Profiles } from "./Profiles.ts";
import type { PlainChoice } from "./Profiles.ts";
import { makeEligibility, poolOf, primary, setupOf } from "./targets.ts";

const encodeCompactAt = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.CompactAt)));
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(Profile.Setup.fields.options));
const encodeTargets = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.Targets)));
const encodeModels = Schema.encodeEffect(Schema.fromJsonString(Profile.ModelOrder.fields.models));

const PLACES = { table: "profiles", id: "id", named: "profile_zones", whose: "profile_id" };
const Scope = Schema.Struct({ projectId: Schema.NullOr(ProjectId), zones: Zones });
const asScopes = rows(Scope);
const asProjects = rows(Schema.Struct({ id: ProjectId, zoneId: ZoneId, line: Schema.Array(ProjectId) }));

const scopeOf = ({ projectId, zones }: typeof Scope.Type) =>
  projectId !== null ? { projectId } : zones._tag === "All" && zones.except.length === 0 ? {} : { zones };

const OrderRow = Schema.Struct({ ...Profile.ModelOrder.fields, ...Scope.fields });
const AgentRow = Schema.Struct({
  ...Profile.Profile.fields,
  ...Scope.fields,
  speed: StoredSpeed,
  purpose: Schema.NullOr(Schema.String),
  handover: Schema.NullOr(Schema.String),
  strategy: Schema.NullOr(Profile.Strategy),
  targets: Schema.NullOr(Profile.Targets),
  asks: Schema.Null,
});
const Row = Schema.Union([OrderRow, AgentRow]);

const asProfiles = rows(Row);
const asIds = rows(Schema.Struct({ id: Profile.ProfileId }));

const agentOf = ({
  projectId,
  zones,
  purpose,
  handover,
  strategy,
  targets,
  asks: _asks,
  ...profile
}: typeof AgentRow.Type): Profile.Profile => ({
  ...profile,
  ...scopeOf({ projectId, zones }),
  ...(purpose === null ? {} : { purpose }),
  ...(handover === null ? {} : { handover }),
  ...(targets === null ? {} : { targets }),
  ...(strategy === null ? {} : { strategy }),
});

const orderOf = ({ projectId, zones, ...order }: typeof OrderRow.Type): Profile.ModelOrder => ({
  ...order,
  ...scopeOf({ projectId, zones }),
});

const profileOf = (row: typeof Row.Type): Profile.AnyProfile => (row.asks === null ? agentOf(row) : orderOf(row));

/** What says how an agent works, which a profile without one has not. */
const NO_AGENT = {
  purpose: null,
  engine: null,
  model: null,
  effort: null,
  speed: "normal",
  maxSteps: null,
  handover: null,
  strategy: null,
  byWhatIsLeft: false,
  compactAt: null,
  options: "{}",
  targets: null,
} as const;

const columns = Effect.fnUntraced(function* (input: SaveAnyProfile) {
  if (Profile.isOrder(input)) {
    return { ...NO_AGENT, asks: input.asks, models: yield* encodeModels(input.models) };
  }
  const { purpose = null, engine, model, effort, speed = "normal", maxSteps, handover = null } = input;
  return {
    asks: null,
    models: null,
    purpose,
    engine,
    model,
    effort,
    speed,
    maxSteps,
    handover,
    strategy: input.strategy === "mostLeft" ? "balance" : (input.strategy ?? null),
    byWhatIsLeft: input.strategy === "mostLeft",
    compactAt: yield* encodeCompactAt(input.compactAt),
    options: yield* encodeOptions(input.options),
    targets: yield* encodeTargets(input.targets ?? null),
  };
}, Effect.orDie);

const scopeOfRow = (sql: SqlClient.SqlClient) =>
  sql`project_id::text AS "projectId", ${zonesOf(sql, PLACES, "profiles")} AS zones`;

const profileRows = (sql: SqlClient.SqlClient, condition: Statement.Fragment) => sql`
  SELECT id::text, name, purpose, engine, model, effort, speed, compact_at AS "compactAt", max_steps AS "maxSteps",
    handover, options, targets, asks, models, ${scopeOfRow(sql)},
    CASE WHEN strategy = 'balance' AND by_what_is_left THEN 'mostLeft' ELSE strategy END AS strategy
  FROM profiles WHERE ${condition} ORDER BY lower(name), id
`;

export const storedProfiles = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  profileRows(sql, sql`true`).pipe(asProfiles),
);

/** Profiles as people save them. */
export const makeProfileQueries = Effect.fn("makeProfileQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("profiles", Row);

  const checkName = Effect.fnUntraced(function* (input: SaveAnyProfile, id?: string) {
    // Overlap includes zone exceptions and project ancestry, which a unique index cannot compare.
    yield* sql`LOCK TABLE profiles IN SHARE ROW EXCLUSIVE MODE`;
    const others = yield* sql`
      SELECT ${scopeOfRow(sql)} FROM profiles WHERE lower(name) = lower(${input.name}) AND id IS DISTINCT FROM ${uuid(id ?? null)}
    `.pipe(asScopes);
    if (others.length === 0) {
      return;
    }

    const ids = [input, ...others].flatMap((one) => (one.projectId ? [one.projectId] : []));
    const projects =
      ids.length === 0
        ? []
        : yield* sql`
              WITH RECURSIVE line AS (
                SELECT id AS root, id, parent_id, zone_id FROM projects WHERE id = ANY(${uuids(ids)}::text[]::uuid[])
                UNION ALL SELECT l.root, p.id, p.parent_id, p.zone_id FROM projects p JOIN line l ON p.id = l.parent_id
              ) SELECT root::text AS id, zone_id::text AS "zoneId", array_agg(id::text) AS line FROM line GROUP BY root, zone_id
            `.pipe(asProjects);

    const places = new Map(projects.map((one) => [one.id, one]));
    if (others.some((other) => overlap(input, scopeOf(other), places))) {
      return yield* new Rejected({
        reason: { _tag: "NameTaken" },
        detail: "A profile with this name is already available there.",
      });
    }
  });

  const saveZones = (id: string, input: SaveAnyProfile) =>
    setZones(PLACES, id, input.projectId === undefined ? (input.zones ?? ALL_ZONES) : NO_ZONE).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchTag("NotFound", () =>
        Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: "Choose a zone that still exists." })),
      ),
    );

  const write = <A, E>(effect: Effect.Effect<A, E>) => effect.pipe(sql.withTransaction, rejectable);

  return {
    /** By their names, without those that cannot be read. */
    list: Effect.map(profileRows(sql, sql`true`).pipe(fitting), (found) => found.map(profileOf)),
    /** One that cannot be read is a defect, and not one that is gone. */
    get: (id: string) =>
      Effect.map(profileRows(sql, sql`id = ${uuid(id)}`).pipe(asProfiles), ([one]) => one && profileOf(one)),
    add: Effect.fn("Profiles.add")(function* (input: SaveAnyProfile, newId?: string) {
      const { compactAt, options, targets, strategy, byWhatIsLeft, asks, models, ...own } = yield* columns(input);
      const { purpose, engine, model, effort, speed, maxSteps, handover } = own;
      yield* checkName(input);
      const { id } = yield* sql`
        INSERT INTO profiles (
          id, project_id, name, purpose, engine, model, effort, speed, compact_at, max_steps, handover, options, targets,
          strategy, by_what_is_left, asks, models
        ) VALUES (
          ${newId ?? sql`DEFAULT`}, ${input.projectId ?? null}, ${input.name}, ${purpose}, ${engine}, ${model}, ${effort}, ${speed},
          nullif(${compactAt}::text::jsonb, 'null'), ${maxSteps}, ${handover}, ${options}::text::jsonb,
          nullif(${targets}::text::jsonb, 'null'), ${strategy}, ${byWhatIsLeft}, ${asks},
          ${models}::text::jsonb
        ) RETURNING id::text
      `.pipe(asIds, inserted);
      yield* saveZones(id, input);
      return id;
    }, write),
    /** Changes nothing where there is none. */
    change: Effect.fn("Profiles.change")(function* (id: string, input: SaveAnyProfile) {
      const { compactAt, options, targets, strategy, byWhatIsLeft, asks, models, ...own } = yield* columns(input);
      const { purpose, engine, model, effort, speed, maxSteps, handover } = own;
      yield* checkName(input, id);
      const changed = yield* sql`
        UPDATE profiles SET project_id = ${input.projectId ?? null}, name = ${input.name}, purpose = ${purpose}, engine = ${engine}, model = ${model}, effort = ${effort}, speed = ${speed},
          compact_at = nullif(${compactAt}::text::jsonb, 'null'), max_steps = ${maxSteps}, handover = ${handover},
          options = ${options}::text::jsonb, targets = nullif(${targets}::text::jsonb, 'null'), strategy = ${strategy},
          by_what_is_left = ${byWhatIsLeft}, asks = ${asks}, models = ${models}::text::jsonb
        WHERE id = ${uuid(id)} RETURNING id
      `;
      if (changed.length > 0) {
        yield* saveZones(id, input);
      }
    }, write),
    remove: (id: string) => Effect.asVoid(sql`DELETE FROM profiles WHERE id = ${uuid(id)}`),
  };
});
export type ProfileQueries = Effect.Success<ReturnType<typeof makeProfileQueries>>;

export const makeProfiles = Effect.fn("makeProfiles")(function* (store: ProfileQueries) {
  const engines = yield* Engines;
  const threads = yield* ThreadStore;
  const eligibility = yield* makeEligibility();
  const balancing = yield* makeBalancing();
  const provideSql = Effect.provideService(SqlClient.SqlClient, yield* SqlClient.SqlClient);

  const get = Effect.fnUntraced(function* (id: string) {
    return (yield* query(store.get(id))) ?? (yield* new NotFound({ entity: "Profile", id }));
  });

  /** One of an engine that is turned off is kept as it is: it knows its options best. */
  const checkProfile = Effect.fnUntraced(function* (input: SaveAnyProfile) {
    const { projectId, zones } = input;
    if (projectId !== undefined && (zones !== undefined || uuid(projectId) === null)) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "Choose zones or one project." });
    }

    if (Profile.isOrder(input)) {
      return;
    }
    const { engine, options } = input;
    const running = yield* engines.find(engine);
    if (running === undefined) {
      return;
    }
    yield* running.readOptions(options).pipe(
      Effect.catchTag(
        "SchemaError",
        ({ message }) =>
          new Rejected({
            reason: { _tag: "Invalid" },
            detail: `${running.engine.name} doesn't accept these options: ${message}`,
          }),
      ),
    );
  });

  // Whoever chooses a model reads them all.
  const all = query(store.list);
  const list = Effect.map(all, Profile.agentsOf);

  const create = Effect.fn("Profiles.create")(function* (input: SaveAnyProfile, newId?: string) {
    yield* checkProfile(input);
    const id = yield* store.add(input, newId);
    return yield* Effect.orDie(get(id));
  });

  const update = Effect.fn("Profiles.update")(function* (id: ProfileId, input: SaveAnyProfile) {
    yield* checkProfile(input);
    const before = yield* get(id);
    if (Profile.isOrder(input) || Profile.isOrder(before)) {
      if (!Profile.isOrder(input) || !Profile.isOrder(before)) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "What a profile is for can't be changed." });
      }
      yield* store.change(id, input);
      return yield* get(id);
    }
    const { engine, model, effort, speed = "normal" } = input;
    yield* Effect.gen(function* () {
      yield* store.change(id, input);
      yield* query(
        threads.followProfile(
          id,
          {
            engine,
            model,
            effort,
            speed,
            setup: setupOf(input),
          },
          input,
        ),
      );
    }).pipe(atomically, provideSql);
    return yield* get(id);
  });

  const remove = Effect.fn("Profiles.remove")(function* (id: ProfileId) {
    yield* query(store.remove(id));
    yield* balancing.forget(id);
  });

  const choose = Effect.fn("Profiles.choose")(function* (
    chosen: Chosen,
    { settings, starting, engine, preferred, effort, speed = "normal", context = null, cache = null }: PlainChoice,
  ) {
    if (typeof chosen === "string") {
      // Who says the engine says all of it. Otherwise the provider may be another one that has the same model.
      const route = engine === undefined ? yield* engines.route(settings, chosen, preferred) : undefined;
      const runs = engine ?? route?.engine ?? preferred ?? null;
      return {
        model: route?.id ?? chosen,
        engine: runs,
        effort,
        ...(speed === "normal" ? {} : { speed }),
        context,
        cache,
        profileId: null,
        setup: null,
      };
    }
    const profile = yield* get(chosen.profile);
    if (Profile.isOrder(profile) || !profileIn(settings, profile)) {
      return yield* new NotFound({ entity: "Profile", id: chosen.profile });
    }
    const first = primary(profile);
    const { targets = [], strategy = "failover" } = profile;
    if (targets.length === 0) {
      return first;
    }

    const known = { settings, models: yield* engines.models };
    const eligible = yield* eligibility(known, starting ? undefined : first);
    const others = targets.some((target) => typeof target !== "string") ? yield* list : [];
    const order = poolOf(
      profile,
      others.filter((one) => profileIn(settings, one)),
      known,
    );
    const healthy = yield* Effect.filter(order, (one) => Effect.map(eligible(one), (result) => result !== undefined));
    const picked = starting ? yield* balancing.pick(profile.id, strategy, healthy) : healthy[0];
    return picked ?? first;
  });

  return Profiles.of({ list, all, create, update, remove, choose });
});

export const ProfilesLive = Layer.effect(Profiles, Effect.flatMap(makeProfileQueries(), makeProfiles)).pipe(
  Layer.provide(ThreadStoreLive),
);
