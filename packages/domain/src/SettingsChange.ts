import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { SAID_BY_AGENTS } from "./Agent.ts";
import { CommitSettings } from "./CommitSettings.ts";
import { FileSettings } from "./FileSettings.ts";
import { ModelSettings } from "./ModelSettings.ts";
import { MachineSettings } from "./Retention.ts";
import { Failover, PICKERS, Settings, onlyGlobal, GlobalSettings } from "./Settings.ts";
import { UpdateSettings } from "./Update.ts";

// What a person has changed of settings, and nothing of what they only saw: others may have changed that meanwhile.

const { fields } = Settings;
/** What the place says from now on; `null` for nothing more. */
const said = <S extends Schema.Constraint>({ schema }: { readonly schema: S }) =>
  Schema.optionalKey(Schema.NullOr(schema));
/** The same for each name that is changed. */
const saidOfNames = <K extends Schema.Record.Key, V extends Schema.Constraint>({
  schema,
}: {
  readonly schema: { readonly key: K; readonly value: V };
}) => Schema.optionalKey(Schema.Record(schema.key, Schema.NullOr(schema.value)));

const modelChange = Schema.Struct({
  effort: said(ModelSettings.fields.effort),
  context: said(ModelSettings.fields.context),
  cache: said(ModelSettings.fields.cache),
  subagentCache: said(ModelSettings.fields.subagentCache),
  options: ModelSettings.fields.options,
  // An option may itself be JSON null.
  resetOptions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
} satisfies Record<keyof ModelSettings | "resetOptions", unknown>);
export type ModelChange = typeof modelChange.Type;

/**
 * Those of which each name is changed by itself. The fields of one that has some are its names too, and each has its
 * line here, or this does not compile.
 */
const named = {
  failover: Schema.optionalKey(
    Schema.Struct({
      profiles: said(Failover.fields.profiles),
      allowHarnessSwitch: said(Failover.fields.allowHarnessSwitch),
      maxFailoversPerTurn: said(Failover.fields.maxFailoversPerTurn),
      waitMinutes: said(Failover.fields.waitMinutes),
      switchAfterWait: said(Failover.fields.switchAfterWait),
      delaySeconds: said(Failover.fields.delaySeconds),
    } satisfies Record<keyof Failover, unknown>),
  ),
  providers: saidOfNames(fields.providers),
  engines: saidOfNames(fields.engines),
  modelSettings: Schema.optionalKey(Schema.Record(fields.modelSettings.schema.key, Schema.NullOr(modelChange))),
  plugins: saidOfNames(fields.plugins),
  pluginOptions: saidOfNames(fields.pluginOptions),
  equipment: saidOfNames(fields.equipment),
  mains: saidOfNames(fields.mains),
  notifications: Schema.optionalKey(
    Schema.Record(fields.notifications.schema.key, Schema.optionalKey(Schema.NullOr(Schema.Boolean))),
  ),
  commits: Schema.optionalKey(
    Schema.Struct({
      name: said(CommitSettings.fields.name),
      email: said(CommitSettings.fields.email),
      key: said(CommitSettings.fields.key),
    } satisfies Record<keyof CommitSettings, unknown>),
  ),
  machines: Schema.optionalKey(
    Schema.Struct({
      coolAfterMinutes: said(MachineSettings.fields.coolAfterMinutes),
      archiveAfterDays: said(MachineSettings.fields.archiveAfterDays),
      deleteAfterDays: said(MachineSettings.fields.deleteAfterDays),
      longestRunHours: said(MachineSettings.fields.longestRunHours),
      atOnce: said(MachineSettings.fields.atOnce),
    } satisfies Record<keyof MachineSettings, unknown>),
  ),
};

const global = {
  files: Schema.optionalKey(
    Schema.Struct({
      keepDays: said(FileSettings.fields.keepDays),
      copyUpToMb: said(FileSettings.fields.copyUpToMb),
      cleanThreadsAfterDays: said(FileSettings.fields.cleanThreadsAfterDays),
    } satisfies Record<keyof FileSettings, unknown>),
  ),
  updates: Schema.optionalKey(
    Schema.Struct({
      minimumReleaseAgeDays: said(UpdateSettings.fields.minimumReleaseAgeDays),
      exceptions: said(UpdateSettings.fields.exceptions),
      mode: said(UpdateSettings.fields.mode),
      kinds: said(UpdateSettings.fields.kinds),
      from: said(UpdateSettings.fields.from),
      credential: said(UpdateSettings.fields.credential),
    } satisfies Record<keyof UpdateSettings, unknown>),
  ),
};

/** Each setting has its line here or above, or this does not compile. */
const changes = Schema.Struct({
  instructions: said(fields.instructions),
  model: said(fields.model),
  effort: said(fields.effort),
  speed: said(fields.speed),
  subagentModel: said(fields.subagentModel),
  smallModel: said(fields.smallModel),
  imageModel: said(fields.imageModel),
  speechModel: said(fields.speechModel),
  speechInstructions: said(fields.speechInstructions),
  handover: said(fields.handover),
  handoverOptions: said(fields.handoverOptions),
  restrictions: said(fields.restrictions),
  limits: said(fields.limits),
  settleAfterDays: said(fields.settleAfterDays),
  settleWhenDone: said(fields.settleWhenDone),
  settleDoneAfterHours: said(fields.settleDoneAfterHours),
  level: said(fields.level),
  eventWakesPerMinute: said(fields.eventWakesPerMinute),
  eventWakesPerHour: said(fields.eventWakesPerHour),
  startedAtOnce: said(fields.startedAtOnce),
  notificationChannels: said(fields.notificationChannels),
  isQuiet: said(fields.isQuiet),
  template: said(fields.template),
  approver: said(fields.approver),
  approverInstructions: said(fields.approverInstructions),
  unanswered: said(fields.unanswered),
  repositories: said(fields.repositories),
  view: said(fields.view),
  glance: said(fields.glance),
  panels: said(fields.panels),
  ...named,
} satisfies Record<keyof Settings, unknown>);

export const SettingsChange = Schema.Struct({ ...changes.fields, ...onlyGlobal }).pipe(Schema.decodeTo(changes));
export type SettingsChange = typeof SettingsChange.Type;

/** The same of an agent. */
export const AgentSettingsChange = Schema.Struct(Struct.pick(changes.fields, SAID_BY_AGENTS));
export type AgentSettingsChange = typeof AgentSettingsChange.Type;

export const GlobalSettingsChange = Schema.Struct({
  ...changes.fields,
  ...global,
  levelOrder: said(GlobalSettings.fields.levelOrder),
  hiddenLevels: said(GlobalSettings.fields.hiddenLevels),
} satisfies Record<keyof GlobalSettings, unknown>);
export type GlobalSettingsChange = typeof GlobalSettingsChange.Type;

export const ZoneChange = Schema.Struct({
  name: Schema.optionalKey(Schema.NonEmptyString),
  /** The one that was the usual one is not any more. */
  isUsual: Schema.optionalKey(Schema.Literal(true)),
  settings: Schema.optionalKey(SettingsChange),
});
export type ZoneChange = typeof ZoneChange.Type;

const isNamed = (key: string): boolean => Object.hasOwn(named, key) || Object.hasOwn(global, key);

type Values = Readonly<Record<string, unknown>>;
const keysOf = (...all: ReadonlyArray<Values>) => new Set(all.flatMap(Object.keys));
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const namesIn = (value: unknown): Values => (isRecord(value) ? value : {});

/** By an empty text, list or object a place says nothing, as without any. */
const saysNothing = (value: unknown): boolean =>
  value === undefined ||
  value === "" ||
  (typeof value === "object" && value !== null && Object.keys(value).length === 0);

/** What a person says of some settings; `undefined` for nothing more, where the settings can do without. */
export type Saying<All extends object> = {
  readonly [Key in keyof All]?: All[Key] | (object extends Pick<All, Key> ? undefined : never);
};

/**
 * Settings, or what one of them has of several, once a person says something else of some: a place that says nothing
 * of one has no key for it. All others stay, also those that nobody here knows.
 */
export function withSaid<All extends object>(all: All, change: Saying<All>): All {
  const left = Object.entries({ ...all, ...change }).filter(
    ([key, value]) => !(Object.hasOwn(change, key) && saysNothing(value)),
  );
  // SAFETY: these are fields of both, and what is gone may be left out of settings.
  return Object.fromEntries(left) as All;
}

/** The values that are not as they were; `null` for those that are gone. */
const differing = (shown: Values, wanted: Values): Values =>
  Object.fromEntries(
    [...keysOf(shown, wanted)].flatMap((key) =>
      Equal.equals(shown[key], wanted[key]) ? [] : [[key, wanted[key] ?? null]],
    ),
  );
const replaced = (before: Values, change: Values): Values =>
  Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, value]) => value !== null));

/** As in `usualFor`, even options of the same harness are independent. */
export function changeOfModel(
  { options: from = {}, ...shown }: ModelSettings = {},
  { options: to = {}, ...wanted }: ModelSettings = {},
): ModelChange {
  const options = Object.fromEntries(
    Object.entries(to).flatMap(([engine, values]) => {
      const edits = Object.entries(values).filter(([name, value]) => !Equal.equals(value, from[engine]?.[name]));
      return edits.length === 0 ? [] : [[engine, Object.fromEntries(edits)] as const];
    }),
  );
  const resetOptions = Object.fromEntries(
    Object.entries(from).flatMap(([engine, values]) => {
      const gone = Object.keys(values).filter((name) => to[engine]?.[name] === undefined);
      return gone.length === 0 ? [] : [[engine, gone] as const];
    }),
  );
  return withSaid<ModelChange>(differing(shown, wanted), { options, resetOptions });
}

function changesOfModels(from: Settings["modelSettings"] = {}, to: Settings["modelSettings"] = {}) {
  return Object.fromEntries(
    [...keysOf(from, to)].flatMap((which) => {
      const edit = changeOfModel(from[which], to[which]);
      return Object.keys(edit).length === 0 ? [] : [[which, edit] as const];
    }),
  );
}

export function changedModel(
  { options: from = {}, ...before }: ModelSettings = {},
  { options: set = {}, resetOptions = {}, ...change }: ModelChange,
): ModelSettings {
  const options = Object.fromEntries(
    [...keysOf(from, set)].flatMap((engine) => {
      const entries = Object.entries({ ...from[engine], ...set[engine] }).filter(
        ([name]) => !resetOptions[engine]?.includes(name),
      );
      return entries.length === 0 ? [] : [[engine, Object.fromEntries(entries)] as const];
    }),
  );
  return withSaid<ModelSettings>(replaced(before, change), { options });
}

function changedModels(from: Settings["modelSettings"] = {}, change: SettingsChange["modelSettings"] = {}) {
  const edits = Object.entries(change).map(([which, edit]) => {
    const model = edit === null ? {} : changedModel(from[which], edit);
    return [which, Object.keys(model).length === 0 ? null : model] as const;
  });
  return replaced(from, Object.fromEntries(edits));
}

/** An edit or reset replaces the entire choice, including the fields that did not change. */
function wholePickers(delta: Values, wanted: Values) {
  const result = { ...delta };
  for (const keys of Object.values(PICKERS)) {
    if (keys.some((key) => Object.hasOwn(delta, key))) {
      for (const key of keys) {
        result[key] = wanted[key] ?? null;
      }
    }
  }
  return result;
}

/** What a person has changed who was shown some settings and wants others. */
export function changeOf(shown: GlobalSettings, wanted: GlobalSettings): GlobalSettingsChange {
  const before: Values = shown;
  const change = Object.entries(wholePickers(differing(shown, wanted), wanted)).flatMap(([key, value]) => {
    if (!isNamed(key)) {
      return [[key, value]];
    }
    const names =
      key === "modelSettings"
        ? changesOfModels(shown.modelSettings, wanted.modelSettings)
        : differing(namesIn(before[key]), namesIn(value));
    return Object.keys(names).length === 0 ? [] : [[key, names]];
  });
  // SAFETY: each key of settings has its value, or what is changed of that, as the schema above says.
  return Object.fromEntries(change) as GlobalSettingsChange;
}

/** The settings after a change. A place that says nothing about a setting has no key for it. */
export function changedBy(settings: GlobalSettings, change: GlobalSettingsChange): GlobalSettings {
  const before: Values = settings;
  const next = Object.entries(wholePickers(change, change)).map(([key, value]) => {
    if (!isNamed(key) || value === null) {
      return [key, value];
    }
    const names =
      key === "modelSettings"
        ? changedModels(settings.modelSettings, change.modelSettings)
        : replaced(namesIn(before[key]), namesIn(value));
    return [key, Object.keys(names).length === 0 ? null : names];
  });
  // SAFETY: as in `changeOf`, without those that say nothing.
  return replaced(settings, Object.fromEntries(next));
}
