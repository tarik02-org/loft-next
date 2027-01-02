import { oneAtATime } from "@loft/database/oneAtATime";
import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { TELLS } from "@loft/database/unwatched";
import type { ChangedRows, Topic } from "@loft/domain/Change";
import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Fnv1a from "effect/encoding/Fnv1a";
import * as SqlClient from "effect/sql/SqlClient";

const asColumns = rows(Schema.Struct({ table: Schema.String, name: Schema.String }));
const asFunctions = rows(Schema.Struct({ name: Schema.String, body: Schema.String }));
const asSchemas = rows(Schema.Struct({ schema: Schema.String }));

export const CHANNEL = "loft_changes";
/** What a server listens to as well once it stops. Nothing is said there: others see that it leaves. */
export const LEAVING = "loft_leaving";
/** Before the ID of a thread, in what is told. Everything else is a topic. */
export const THREAD = "thread:";
/** Before the topic and the ID of a row, as in `row:threads:…`. */
export const ROW = "row:";
/** Before what one server says to the others. */
export const SERVER = "server:";
/** Said when a session or a token was taken away. */
export const SIGNED_OUT = "signedOut";
/** The limits of an access from outside are others now. */
export const LIMITED = "limited";
/** Said when a thread shows another branch. */
export const BRANCH = "branch";

/** Tables with what a topic is made of, and the columns of each that nobody is shown. */
const WATCHED: Record<Topic, Readonly<Record<string, ReadonlyArray<string>>>> = {
  zones: { zones: [] },
  // With the keys by which several servers know their hosts.
  environments: { environments: [], environment_zones: [], known_hosts: [] },
  settings: { global_settings: [] },
  presets: { settings_presets: ["created_at", "updated_at"], settings_preset_places: [] },
  // With levels, with what is said of tools where they are set up, and with what others may ask for.
  policies: { policies: [], policy_places: [], tool_words: [], may_ask: [], tagged: [] },
  providers: {
    providers: ["headers"],
    provider_models: [],
    provider_marks: [],
    provider_places: [],
    provider_zones: [],
    provider_limits: [],
    harnesses: [],
  },
  // Those of engines, in the memory of the process. Those of providers are told with these.
  models: {},
  // Those that wait to be let in. Each says every few seconds that it is there still.
  programs: { waiting_programs: ["heard_at"] },
  // Who is in an environment by SSH, in the memory of the process.
  visits: {},
  profiles: { profiles: [], profile_zones: [] },
  agents: { agents: [], agent_zones: [] },
  // Each change to a theme counts up the revision there.
  themes: { appearance: [] },
  // Whether a sign-in is still good is in what is sealed.
  credentials: { credentials: ["renewal", "renewal_until"], credential_zones: [], logins: [], thread_credentials: [] },
  // One that goes on is told once a minute, see `CredentialUses`.
  credentialUses: { credential_uses: ["count"] },
  connections: { connections: [], oauth_apps: ["sealed"], other_services: [] },
  turnedOff: { turned_off: [] },
  mcpServers: { mcp_servers: ["needed", "seen"], mcp_server_zones: [] },
  skills: { skills: [], skill_zones: [] },
  // Each page has an arrangement of its own from when it was opened.
  projects: {
    projects: ["layout"],
    project_environments: [],
    project_equipment: ["zone_ids"],
  },
  // Which calls go on is in the row of their thread, and nothing else of them.
  threads: {
    threads: ["last_position"],
    left_calls: ["input", "ended_by", "is_muted"],
    thread_equipment: ["zone_ids"],
    turn_slots: ["server"],
  },
  // What threads are asked, and what waits to be told: who asked, and whether that was told.
  waits: {
    thread_inbox: ["seq", "created_at", "key", "message", "position", "script", "with_id", "woke_at", "ceiling"],
    thread_wakes: ["seq", "same", "happening", "created_at", "ceiling"],
    machine_waits: ["project_id", "provider", "ceiling", "since"],
  },
  requests: {
    requests: ["call_mark", "behind", "told_at", "used_by"],
    said_by_hand: [],
    allow_offers_answered: [],
  },
  subscriptions: { subscriptions: ["cursor", "hook_key", "hook_secret", "hook_id", "hook_until"] },
  folders: { project_folders: ["by_agent"] },
  // Attachments are among the files of their project.
  files: {
    workspace_files: ["content"],
    attachments: ["created_at", "thread_id", "call_id", "modified_at", "kept_at"],
    attachments_also_in: [],
  },
  terminals: { terminals: ["kept_id", "sealed"] },
  // Those of the same table that a person opened: see `SHELLS`.
  shells: {},
  // Whoever works in one writes `last_active_at` every few seconds. It only puts off when that one goes to sleep.
  machines: { machine_creations: [], machines: ["worker", "worker_until", "away_since", "last_active_at"] },
  // Which of them are there is in the memory of the process.
  computers: { computers: ["seen_at"], ticket_uses: [] },
  machineTemplates: { machine_templates: [], machine_template_zones: [] },
  // Which there are is in the memory of the process.
  environmentProviders: { making_room: [] },
  storages: { storages: ["holder", "held_until", "move_run"] },
  notifications: { push_devices: [], notification_channels: [], told: [] },
  // Of developer mode. The server that shows another app says so itself.
  updates: { owner_password: ["hash"] },
};

/** Lists of which single rows are told, by the column with the ID in each table that a row is made of. */
const BY_ROW: Readonly<Record<ChangedRows["topic"], Readonly<Record<string, string>>>> = {
  threads: { threads: "id", left_calls: "thread_id", thread_equipment: "thread_id", turn_slots: "thread_id" },
  projects: {
    projects: "id",
    project_environments: "project_id",
    project_equipment: "project_id",
  },
};
const isByRow = (topic: string): topic is ChangedRows["topic"] => topic in BY_ROW;
const columnOf = (topic: string, table: string) => (isByRow(topic) ? BY_ROW[topic][table] : undefined);

interface Trigger {
  readonly table: string;
  /** After `loft_tell_`. */
  readonly name: string;
  /** Such as `AFTER INSERT ON`. */
  readonly on: string;
  readonly each: "ROW" | "STATEMENT";
  readonly when?: string;
  readonly tells: "topic" | "row" | "thread";
  readonly args?: ReadonlyArray<string>;
}

const TELLING = "loft: what tells of changes";
const asThere = rows(Schema.Struct({ table: Schema.String, name: Schema.String, args: Schema.String }));
/** Between the arguments of a trigger, and after the last one, as PostgreSQL says them. */
const ARG_ENDS = String.raw`\000`;

/**
 * Makes the triggers that a schema lacks, or has otherwise, one at a time: a lock on several tables could be in the way
 * of a server that runs already. All others are left alone, as PostgreSQL would wait for all who write to the table, and
 * let nobody else begin. Each says by its last argument which one it is, and nothing reads that there. Another version
 * that makes one of them otherwise leaves its own there, or none.
 */
const settle = Effect.fnUntraced(function* (schema: string, triggers: ReadonlyArray<Trigger>) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* asThere(sql`
    SELECT c.relname AS "table", t.tgname AS name, encode(t.tgargs, 'escape') AS args
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema} AND starts_with(t.tgname, ${TELLS})
  `);
  const there = new Map(found.map(({ table, name, args }) => [`${table} ${name}`, args.split(ARG_ENDS).at(-2)]));
  for (const { table, name, on, each, when, tells, args = [] } of triggers) {
    const begins = `
      CREATE OR REPLACE TRIGGER "${TELLS}${name}" ${on} "${schema}"."${table}"
      FOR EACH ${each} ${when === undefined ? "" : `WHEN (${when})`} EXECUTE FUNCTION ${TELLS}${tells}
    `;
    const mark = String(Fnv1a.hash32([begins, ...args].join(" ")));
    if (there.get(`${table} ${TELLS}${name}`) !== mark) {
      const given = [...args, mark].map((arg) => `'${arg}'`).join(", ");
      yield* oneAtATime(TELLING)(sql.unsafe(`${begins} (${given})`));
    }
  }
});

/** Has the database tell of tables in a schema, by names that `loft_tell_topic` passes on as they are. */
export const watchTopics = Effect.fn("watchTopics")(function* (topics: Topics, schema: string) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql`
    SELECT table_name AS "table", column_name AS name FROM information_schema.columns
    WHERE table_schema = ${schema} ORDER BY table_name, ordinal_position
  `.pipe(asColumns);
  const all = Object.entries(topics).flatMap(([topic, tables]) =>
    Object.entries(tables).flatMap(([table, hidden]): ReadonlyArray<Trigger> => {
      const shown = columns.filter((one) => one.table === table && !hidden.includes(one.name));
      const row = (of: "OLD" | "NEW") => `(${shown.map(({ name }) => `${of}."${name}"`).join(", ")})`;
      const column = columnOf(topic, table);
      const tells =
        column === undefined
          ? ({ tells: "topic", args: [topic] } as const)
          : ({ tells: "row", args: [topic, column] } as const);
      return [
        { table, name: "rows", on: "AFTER INSERT OR DELETE ON", each: "ROW", ...tells },
        {
          table,
          name: "values",
          on: "AFTER UPDATE ON",
          each: "ROW",
          when: `${row("OLD")} IS DISTINCT FROM ${row("NEW")}`,
          ...tells,
        },
      ];
    }),
  );
  yield* settle(schema, all);
}, query);

/** What triggers call, by what it does. */
const FUNCTIONS: Readonly<Record<Trigger["tells"], string>> = {
  topic: `
    BEGIN
      PERFORM pg_notify('${CHANNEL}', TG_ARGV[0]);
      RETURN NULL;
    END `,
  // Of a row that is gone the topic is told: others may have spoken of it, as a fork does of where it is from.
  row: `
    BEGIN
      IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'threads' AND TG_ARGV[0] = 'threads' THEN
        IF OLD.unread IS DISTINCT FROM NEW.unread AND to_jsonb(OLD) - 'unread' = to_jsonb(NEW) - 'unread' THEN
          PERFORM pg_notify('${CHANNEL}', '${ROW}threads:' || NEW.id || ':unread');
          RETURN NULL;
        END IF;
      END IF;
      PERFORM pg_notify('${CHANNEL}', CASE
        WHEN TG_OP = 'DELETE' AND TG_ARGV[1] = 'id' THEN TG_ARGV[0]
        ELSE '${ROW}' || TG_ARGV[0] || ':'
          || (to_jsonb(CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END)->>TG_ARGV[1])
      END);
      RETURN NULL;
    END `,
  thread: `
    BEGIN
      PERFORM pg_notify('${CHANNEL}', '${THREAD}' || CASE TG_OP WHEN 'DELETE' THEN OLD.id ELSE NEW.id END);
      RETURN NULL;
    END `,
};

const SHELL = { table: "terminals", each: "ROW", tells: "topic", args: ["shells"] } as const;
/** Agents run each command in a terminal, and the lists of shells have none of these. */
const SHELLS: ReadonlyArray<Trigger> = [
  { ...SHELL, name: "shell_opened", on: "AFTER INSERT ON", when: "NEW.call_id IS NULL" },
  { ...SHELL, name: "shell_closed", on: "AFTER DELETE ON", when: "OLD.call_id IS NULL" },
  {
    ...SHELL,
    name: "shell_values",
    on: "AFTER UPDATE ON",
    when: "NEW.call_id IS NULL AND (OLD.title, OLD.state, OLD.exit_code) IS DISTINCT FROM (NEW.title, NEW.state, NEW.exit_code)",
  },
];

/** Those that tell of something else than a topic, or not of each row. */
const OTHERS: ReadonlyArray<Trigger> = [
  ...SHELLS,
  // Whoever writes an item counts it in `threads.last_position`.
  { table: "threads", name: "thread", on: "AFTER INSERT OR UPDATE OR DELETE ON", each: "ROW", tells: "thread" },
  {
    table: "branches",
    name: "fork",
    on: "AFTER INSERT ON",
    each: "ROW",
    when: "NEW.is_current AND NEW.parent_id IS NOT NULL",
    tells: "topic",
    args: [BRANCH],
  },
  {
    table: "branches",
    name: "choice",
    on: "AFTER UPDATE ON",
    each: "ROW",
    when: "NEW.is_current AND NOT OLD.is_current",
    tells: "topic",
    args: [BRANCH],
  },
  ...["sessions", "api_tokens", "limited_tokens"].map((table): Trigger => ({
    table,
    name: "end",
    on: "AFTER DELETE ON",
    each: "STATEMENT",
    tells: "topic",
    args: [SIGNED_OUT],
  })),
  {
    table: "limited_tokens",
    name: "limits",
    on: "AFTER UPDATE OF limits ON",
    each: "STATEMENT",
    tells: "topic",
    args: [LIMITED],
  },
];

/**
 * Has the database tell of each change, once its transaction is over. Rows tell and not statements, as most of what the
 * server writes over and over changes no row; the same said twice in a transaction arrives once.
 *
 * This is looked after at each start and is no migration: a table that is added here is watched from then on.
 */
export const watchTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [{ schema } = { schema: "" }] = yield* asSchemas(sql`SELECT current_schema() AS schema`);
  const found = yield* asFunctions(sql`
    SELECT p.proname AS name, p.prosrc AS body FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ${schema} AND starts_with(p.proname, ${TELLS})
  `);
  const there = new Map(found.map(({ name, body }) => [name, body]));
  for (const [does, body] of Object.entries(FUNCTIONS)) {
    const name = `${TELLS}${does}`;
    if (there.get(name) !== body) {
      yield* oneAtATime(TELLING)(
        sql.unsafe(`CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$${body}$$`),
      );
    }
  }
  yield* watchTopics(WATCHED, schema);
  yield* settle(schema, OTHERS);
}).pipe(query, Effect.withSpan("watchTables"));
