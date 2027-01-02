import * as Schema from "effect/Schema";

import type { AgentId } from "./AgentId.ts";
import { ProjectId } from "./ProjectId.ts";
import type { Preset } from "./Preset.ts";
import type { PluginId } from "./Plugin.ts";
import { Levels, Mains } from "./Equipment.ts";
import { LevelId, USUAL_LEVEL } from "./LevelId.ts";
import { CommitSettings } from "./CommitSettings.ts";
import { FileSettings } from "./FileSettings.ts";
import { Arrangement } from "./Glance.ts";
import { wholeIn } from "./limits.ts";
import { Effort, ModelId, partsOf, Speed } from "./Model.ts";
import { ActiveChannels, NotificationChoice } from "./NotificationChoice.ts";
import { Limit, ModelSettings } from "./ModelSettings.ts";
import { Panels } from "./Panels.ts";
import { Chosen, chosenIn, ProfileId } from "./Profile.ts";
import { Restriction, Runner, Which } from "./Restriction.ts";
import { MachineSettings, USUAL } from "./Retention.ts";
import type { Retention } from "./Retention.ts";
import { repositoryOf } from "./remote.ts";
import { TemplateId } from "./TemplateId.ts";
import { SaidView } from "./ThreadView.ts";
import { UpdateSettings } from "./Update.ts";

/** The address of a repository, as `git clone` takes it. */
const Remote = Schema.String.check(
  Schema.makeFilter(
    (address) =>
      repositoryOf(address) !== undefined || "Enter the address of a repository, such as https://github.com/acme/app",
  ),
);

export const NO_APPROVER = "nobody";

export const NOTHING = "nothing";
/** A model that does one thing beside threads, such as making images, by its ID, which has a slash, or none at all. */
export const ModelForOne = Schema.Union([Schema.Literal(NOTHING), ModelId.check(Schema.isNonEmpty())]);
export type ModelForOne = typeof ModelForOne.Type;

/** The most that can be said for a number of wakes. */
export const MOST_WAKES = 1000;
export const WAKES = { min: 1, max: MOST_WAKES } as const;
export const SETTLE_DAYS = { min: 0, max: 365 } as const;
export const FAILOVER_DELAY_SECONDS = { min: 0, max: 3600 } as const;
export const FAILOVER_WAIT_MINUTES = { min: 0, max: 1440 } as const;
export const STARTED_AT_ONCE = { min: 1, max: 100 } as const;

export const Unanswered = Schema.Literals(["goOn", "wait"]);
export type Unanswered = typeof Unanswered.Type;

export const Failover = Schema.Struct({
  /** In order. An empty list turns off profiles from the places above. */
  profiles: Schema.optionalKey(Schema.UniqueArray(ProfileId.check(Schema.isNonEmpty()))),
  allowHarnessSwitch: Schema.optionalKey(Schema.Boolean),
  maxFailoversPerTurn: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** A limit that lifts within so many minutes is waited for, and nothing is switched. With 0 a backup always takes over. */
  waitMinutes: Schema.optionalKey(wholeIn(FAILOVER_WAIT_MINUTES)),
  /** Whether a backup takes over where the model still can't answer after a wait. */
  switchAfterWait: Schema.optionalKey(Schema.Boolean),
  /** How long a person can still choose something else, once it is to be switched. */
  delaySeconds: Schema.optionalKey(wholeIn(FAILOVER_DELAY_SECONDS)),
});
export type Failover = typeof Failover.Type;

/** What one place says about how agents work, and how their threads are shown. What it leaves out comes from the places above it. */
export const Settings = Schema.Struct({
  /** Given to agents before the conversation. */
  instructions: Schema.optionalKey(Schema.NonEmptyString),
  /** What a new thread starts with. */
  model: Schema.optionalKey(Chosen),
  /** Of a model; a profile has its own. */
  effort: Schema.optionalKey(Effort),
  speed: Schema.optionalKey(Speed),
  /** What subagents use when their agent does not say. */
  subagentModel: Schema.optionalKey(Chosen),
  /** What models are asked beside the conversations, for small things such as the title of a thread. */
  smallModel: Schema.optionalKey(Chosen),
  /** What makes images where an agent wants one. Without it, `imageModels.ts` says which. */
  imageModel: Schema.optionalKey(ModelForOne),
  /** What writes down speech. Without it, `speechModels.ts` says which. */
  speechModel: Schema.optionalKey(ModelForOne),
  /** How speech is written down: names that come up, and what to do with the words. Those of all places count. */
  speechInstructions: Schema.optionalKey(Schema.NonEmptyString),
  failover: Schema.optionalKey(Failover),
  /** How a conversation is handed over to another engine: the ID of a way, see `Handover.ts`. */
  handover: Schema.optionalKey(Schema.NonEmptyString),
  /** What is set of ways, by their IDs. Their plugins read it. */
  handoverOptions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  /** Whether threads may use a provider's models, by its name. */
  providers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  /** What runs which models where nobody chooses: `whoRuns.ts`. */
  engines: Schema.optionalKey(Schema.Record(Which, Runner)),
  /** What may not run some models, or what alone may. Those of all places count. */
  restrictions: Schema.optionalKey(Schema.Array(Restriction)),
  /** Whether agents have what a plugin has for them, by its ID: its tools, and what it tells them. */
  plugins: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  /** What is set of plugins for a place, by `<plugin>/<option>`. Their plugins read it. */
  pluginOptions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  /** How which models work where nobody chooses: `howModelsWork.ts`. */
  modelSettings: Schema.optionalKey(Schema.Record(Which, ModelSettings)),
  /** The most that may be chosen for some models. Those of all places count. */
  limits: Schema.optionalKey(Schema.Array(Limit)),
  /** After how many days without a word a thread settles by itself; never with zero. */
  settleAfterDays: Schema.optionalKey(wholeIn(SETTLE_DAYS)),
  /** Whether a project settles once its work is done, as plugins say it. */
  settleWhenDone: Schema.optionalKey(Schema.Boolean),
  /** After how many hours without anything new it does. */
  settleDoneAfterHours: Schema.optionalKey(
    Schema.Finite.check(
      Schema.isBetween({ minimum: 0, maximum: SETTLE_DAYS.max * 24 }),
      Schema.makeFilter((hours) => Math.round(hours * 60) / 60 === hours || "Choose a whole number of minutes"),
    ),
  ),
  /** How far agents go: `Level.ts`. */
  level: Schema.optionalKey(LevelId),
  commits: Schema.optionalKey(CommitSettings),
  /** How usual it is that threads have something to work with, such as an MCP server: `docs/internals/equipment.md`. */
  equipment: Schema.optionalKey(Levels),
  /** Which of several of a kind is meant where nobody says it. */
  mains: Schema.optionalKey(Mains),
  /** How often events and other threads may wake one. What is over that waits. */
  eventWakesPerMinute: Schema.optionalKey(wholeIn(WAKES)),
  eventWakesPerHour: Schema.optionalKey(wholeIn(WAKES)),
  /** How many threads and projects that one agent started may be at work at once. Others wait for their turn. */
  startedAtOnce: Schema.optionalKey(wholeIn(STARTED_AT_ONCE)),
  /** Of what a person is told outside of the app: `docs/internals/services.md`. What nobody says is on. */
  notifications: Schema.optionalKey(Schema.Record(NotificationChoice, Schema.optionalKey(Schema.Boolean))),
  /** Which of the channels that are on to use. An empty list leaves devices alone. */
  notificationChannels: Schema.optionalKey(ActiveChannels),
  /** Whether nothing is told of the threads here. */
  isQuiet: Schema.optionalKey(Schema.Boolean),
  /** How long environments that Loft made stay as they are, and how many run. */
  machines: Schema.optionalKey(MachineSettings),
  /** What an environment is made from where an agent names no template. One that is gone is as if it was not said. */
  template: Schema.optionalKey(TemplateId),
  /** What the work is about. Agents are told of them, and nothing is cloned by itself. */
  repositories: Schema.optionalKey(Schema.Array(Remote)),
  /** The plugin that decides before the person is asked, by its ID, or `nobody`. The first there is without it. */
  approver: Schema.optionalKey(Schema.String),
  /**
   * What it may allow, and what it has to ask about, in the person's own words.
   * Agents must never get a way to change it: it gives leave.
   */
  approverInstructions: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * What an agent does once the person has not answered for some minutes whether it may do something: it goes on with
   * something else, or it waits for as long as it takes. Neither of them allows anything.
   */
  unanswered: Schema.optionalKey(Unanswered),
  /** What of an agent's work threads show: `docs/internals/interface.md`. */
  view: Schema.optionalKey(SaidView),
  /** How the blocks beside a thread are arranged: `docs/internals/interface.md`. */
  glance: Schema.optionalKey(Arrangement),
  /** Where the kinds of tabs open, and which open by themselves: `docs/internals/interface.md`. */
  panels: Schema.optionalKey(Panels),
});
export type Settings = typeof Settings.Type;

/** A write must not silently drop fields. Old project and zone rows are read with `Settings` instead. */
export const onlyGlobal = {
  levelOrder: Schema.optionalKey(Schema.Never),
  hiddenLevels: Schema.optionalKey(Schema.Never),
  files: Schema.optionalKey(Schema.Never),
  updates: Schema.optionalKey(Schema.Never),
};
export const PlaceSettings = Schema.Struct({ ...Settings.fields, ...onlyGlobal }).pipe(Schema.decodeTo(Settings));
export type PlaceSettings = typeof PlaceSettings.Type;

/** Everywhere also holds settings of Loft itself. These never enter the cascade. */
export const GlobalSettings = Schema.Struct({
  ...Settings.fields,
  levelOrder: Schema.optionalKey(Schema.UniqueArray(LevelId)),
  hiddenLevels: Schema.optionalKey(Schema.UniqueArray(LevelId)),
  files: Schema.optionalKey(FileSettings),
  updates: Schema.optionalKey(UpdateSettings),
});
export type GlobalSettings = typeof GlobalSettings.Type;

/**
 * What one thread may say for itself. Another setting is a field here once all who ask for it know the thread, and so ask
 * `Projects.settingsOf`: to those that know only the project a thread says nothing.
 */
export const ThreadSettings = Schema.Struct({
  eventWakesPerMinute: Settings.fields.eventWakesPerMinute,
  eventWakesPerHour: Settings.fields.eventWakesPerHour,
  isQuiet: Settings.fields.isQuiet,
});
export type ThreadSettings = typeof ThreadSettings.Type;

/** What a thread says for a while. */
export const Lasting = Schema.Struct({
  settings: ThreadSettings,
  /** From then on it says nothing, in milliseconds since the epoch. */
  until: Schema.Finite,
});
export type Lasting = typeof Lasting.Type;

/** The place that says something. */
export const Source = Schema.Struct({
  kind: Schema.Literals(["global", "zone", "project", "policy", "thread", "preset", "agent"]),
  enforced: Schema.optionalKey(Schema.Boolean),
  /** Projects may be called alike. There is none for everywhere. */
  id: Schema.NullOr(Schema.String),
  name: Schema.String,
});
export type Source = typeof Source.Type;
export const sourceName = ({ kind, name }: Source): string =>
  kind === "global" ? "Everywhere" : kind === "preset" ? `preset “${name}”` : `${kind} ${name}`;

export interface Layer {
  readonly source: Source;
  readonly settings: PlaceSettings;
  /** The place that a preset is used in. */
  readonly at?: Source;
}

/** A place that has settings. */
interface Place {
  readonly id: string;
  readonly name: string;
  readonly settings: PlaceSettings;
}

/**
 * The places that count, from the widest. `projects` are those that one is inside of, from the top, and then itself:
 * see `lineTo`.
 */
export function layersOf(
  { files: _files, updates: _updates, levelOrder: _levelOrder, hiddenLevels: _hiddenLevels, ...global }: GlobalSettings,
  zone: Place | undefined,
  projects: ReadonlyArray<Place>,
  presets: ReadonlyArray<Preset> = [],
): ReadonlyArray<Layer> {
  const placed = (kind: "zone" | "project", { id, name, settings }: Place): Layer => ({
    source: { kind, id, name },
    settings,
  });
  const places: Layer[] = [
    { source: { kind: "global", id: null, name: "Everywhere" }, settings: global },
    ...(zone === undefined ? [] : [placed("zone", zone)]),
    ...projects.map((project) => placed("project", project)),
  ];
  if (presets.length === 0) {
    return places;
  }

  const defaults = new Map<number, Layer[]>();
  const enforced: Layer[] = [];
  const ordered = presets.toSorted((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { id, name, mode, holds, settings } of ordered) {
    // An attachment inside another applies just once, even for instructions.
    const index = places.findLastIndex(({ source }) =>
      holds.some((hold) => {
        switch (hold._tag) {
          case "Everywhere":
            return source.kind === "global";
          case "Zone":
            return source.kind === "zone" && source.id === hold.zoneId;
          case "Project":
            return source.kind === "project" && source.id === hold.projectId;
        }
      }),
    );
    if (index < 0) {
      continue;
    }

    const source = { kind: "preset", id, name } as const;
    const held = places[index];
    const used = { settings, ...(held === undefined ? {} : { at: held.source }) };
    if (mode === "enforced") {
      enforced.push({ source: { ...source, enforced: true }, ...used });
    } else {
      const at = defaults.get(index) ?? [];
      at.push({ source, ...used });
      defaults.set(index, at);
    }
  }
  return places.flatMap((place, index) => (defaults.get(index) ?? []).concat(place)).concat(enforced);
}

/** An agent as its threads work by it. */
export interface WorkingAgent {
  readonly id: AgentId;
  readonly name: string;
  readonly settings: Pick<Settings, "instructions" | "model" | "effort" | "speed" | "level" | "equipment" | "plugins">;
}

/** The agents of a thread and of those that it was begun from. */
export interface AgentsOver {
  /** The nearest first. */
  readonly line: ReadonlyArray<WorkingAgent>;
  /** Whether the nearest is that of the thread itself. Only then it says how to work, and not just what there is. */
  readonly isOwn: boolean;
  /** Whether somebody without an agent began the work, so that no agent has more in it than its project gives. */
  readonly isWithinPlaces: boolean;
  /**
   * Refs that the nearest has On, and that whoever gave it the work could have added without a question. They are On
   * there, though those above it have them only on demand.
   */
  readonly takes: ReadonlyArray<string>;
  /** The one that the person talks with, where that is an agent. What they bring in by hand there, they do in spite of it. */
  readonly first: AgentId | undefined;
}

interface Bound {
  readonly layers: ReadonlyArray<Layer>;
  /** Whether only what is turned off there counts. */
  readonly isForOff: boolean;
}

/** What holds a thread beside its layers. */
export interface Within {
  /** Nothing is more usual there than by each of these. */
  readonly bounds: ReadonlyArray<Bound>;
  /** But what is on demand by them may be On if it is among these refs. */
  readonly takes: ReadonlySet<string>;
  /** It goes no further than any of these. */
  readonly levels: ReadonlyArray<Said<LevelId>>;
}
const NOT_HELD: Within = { bounds: [], takes: new Set(), levels: [] };

/** An agent goes behind the places, and before what is enforced. Its level is in no layer: it must not stand in for a stricter one. */
export function withAgents(
  layers: ReadonlyArray<Layer>,
  { line, isOwn, isWithinPlaces, takes }: AgentsOver,
): { readonly layers: ReadonlyArray<Layer>; readonly within: Within } {
  const enforcedAt = layers.findIndex(({ source }) => source.enforced);
  const end = enforcedAt === -1 ? layers.length : enforcedAt;
  const all = line.map(({ id, name, settings: { level, equipment, plugins, ...work } }, index) => {
    const source = { kind: "agent", id, name } as const;
    const settings = {
      ...(isOwn && index === 0 ? work : {}),
      ...(equipment === undefined ? {} : { equipment }),
      ...(plugins === undefined ? {} : { plugins }),
    };
    return {
      layers: [...layers.slice(0, end), { source, settings }, ...layers.slice(end)],
      levels: level === undefined ? [] : [{ source, value: level }],
    };
  });
  const [nearest, ...others] = all;
  if (nearest === undefined) {
    return { layers, within: NOT_HELD };
  }
  return {
    layers: nearest.layers,
    within: {
      bounds: [
        ...others.map((one) => ({ layers: one.layers, isForOff: false })),
        // The person settles what would be asked about by choosing the agent, and not what they have turned off.
        { layers, isForOff: !isWithinPlaces },
      ],
      takes: new Set(takes),
      levels: all.flatMap((one) => one.levels),
    },
  };
}

/** What holds as an agent begins something in a place, with what it brings there by itself not yet counted. */
export const startingAs = (layers: ReadonlyArray<Layer>, agent: WorkingAgent, isByPerson = false): Resolved => {
  const held = withAgents(layers, {
    line: [agent],
    isOwn: true,
    isWithinPlaces: !isByPerson,
    takes: [],
    first: isByPerson ? agent.id : undefined,
  });
  return resolve(held.layers, held.within);
};

/** What a thread says itself, behind all of `layersOf`: it is the narrowest place. All but its level is only for a while. */
export const layerOfThread = (
  {
    id,
    title,
    settings: own,
    level,
  }: { readonly id: string; readonly title: string; readonly settings?: Lasting; readonly level?: LevelId },
  now: number,
): ReadonlyArray<Layer> => {
  const settings = {
    ...(own === undefined || own.until <= now ? {} : own.settings),
    ...(level === undefined ? {} : { level }),
  };
  return Object.keys(settings).length === 0 ? [] : [{ source: { kind: "thread", id, name: title }, settings }];
};

/** A value with the place it is from. */
export interface Said<A> {
  readonly source: Source;
  readonly value: A;
}

/** A thread can speak after the places, but not over an enforced setting. */
const replacing = <A>(said: ReadonlyArray<Said<A>>): Said<A> | undefined =>
  said.findLast(({ source }) => source.enforced) ?? said.at(-1);

/** With enforced instructions, a local text must not contradict or grant more than the preset. */
const instructionsIn = (said: ReadonlyArray<Said<string>>) => {
  const enforced = said.filter(({ source }) => source.enforced);
  return enforced.length === 0 ? said : enforced;
};

/** Every place counts. */
const adding = <A>(said: ReadonlyArray<Said<A>>): ReadonlyArray<Said<A>> => said;

/** Each name on its own: the last place that says something about it wins. */
export const byName = <A>(said: ReadonlyArray<Said<Readonly<Record<string, A>>>>): ReadonlyMap<string, Said<A>> =>
  new Map(
    said.flatMap(({ source, value }) => Object.entries(value).map(([name, one]) => [name, { source, value: one }])),
  );

/** A picker is a single choice, including when its options are left at their defaults. */
export const PICKERS = {
  model: ["model", "effort", "speed"],
  handover: ["handover", "handoverOptions"],
  settle: ["settleWhenDone", "settleDoneAfterHours"],
} as const satisfies Record<string, ReadonlyArray<keyof Settings>>;

/** Older places could store only part of a choice. Fill in the missing part from below. */
function picker<K extends keyof Settings>(layers: ReadonlyArray<Layer>, keys: readonly [K, ...K[]]) {
  const [first, ...others] = keys;
  let from: Source | undefined;
  let values: Settings = {};
  for (const { source, settings } of layers) {
    if (!keys.some((key) => settings[key] !== undefined) || (from?.enforced && !source.enforced)) {
      continue;
    }
    const primary = settings[first];
    const complete =
      primary !== undefined &&
      (source.kind === "preset" ||
        source.kind === "agent" ||
        typeof primary === "object" ||
        primary === false ||
        others.some((key) => settings[key] !== undefined));
    if (complete) {
      values = settings;
    } else {
      // A paid speed belongs to one model only, even when reading an older model-only row.
      const { speed: _speed, ...lower } = values;
      values = { ...(settings.model !== undefined && settings.model !== values.model ? lower : values), ...settings };
    }
    from = source;
  }
  const at = <Name extends K>(key: Name): Said<NonNullable<Settings[Name]>> | undefined => {
    const value = values[key];
    return value === undefined || from === undefined ? undefined : { source: from, value };
  };
  return { source: from, at };
}

/** How many sandboxes of a zone or a project may be awake at once. */
export interface AwakeShare {
  readonly place: Source;
  /** The place itself, or a preset that is used there. */
  readonly source: Source;
  readonly most: number;
}

/** Each zone and project has a share of its own, so what one says takes nothing from what another does. */
const awakeSharesIn = (layers: ReadonlyArray<Layer>): ReadonlyArray<AwakeShare> => {
  const shares = new Map<string, AwakeShare>();
  for (const { source, at: place = source, settings } of layers) {
    const most = settings.machines?.atOnce;
    if (most !== undefined && place.id !== null && (place.kind === "zone" || place.kind === "project")) {
      shares.set(place.id, { place, source, most });
    }
  }
  return [...shares.values()];
};

/** A plugin is used where nobody says otherwise, so one that says it isn't is enough. */
const pluginsWithin = (layers: ReadonlyArray<Layer>, bounds: Within["bounds"]): ReadonlyMap<string, Said<boolean>> => {
  const pluginsIn = (some: ReadonlyArray<Layer>) =>
    byName(some.flatMap(({ source, settings: { plugins } }) => (plugins ? [{ source, value: plugins }] : [])));
  const own = new Map(pluginsIn(layers));
  for (const [id, said] of bounds.flatMap((bound) => [...pluginsIn(bound.layers)])) {
    if (!said.value && own.get(id)?.value !== false) {
      own.set(id, said);
    }
  }
  return own;
};

/** What the layers say together. A new setting is a field above and its rule here. */
export function resolve(layers: ReadonlyArray<Layer>, { bounds, takes, levels }: Within = NOT_HELD) {
  const said = <Key extends keyof Settings>(key: Key): ReadonlyArray<Said<NonNullable<Settings[Key]>>> =>
    layers.flatMap(({ source, settings }) => {
      const value = settings[key];
      return value === undefined ? [] : [{ source, value }];
    });

  const model = picker(layers, PICKERS.model);
  const handover = picker(layers, PICKERS.handover);
  const options = handover.at("handoverOptions");
  const settle = picker(layers, PICKERS.settle);
  const backups = said("failover");
  const last = <K extends keyof Failover>(key: K): Said<NonNullable<Failover[K]>> | undefined => {
    const place = backups.findLast(({ value }) => value[key] !== undefined);
    const value = place?.value[key];
    return place === undefined || value === undefined ? undefined : { source: place.source, value };
  };
  const failoverFrom = {
    profiles: last("profiles"),
    allowHarnessSwitch: last("allowHarnessSwitch"),
    maxFailoversPerTurn: last("maxFailoversPerTurn"),
    waitMinutes: last("waitMinutes"),
    switchAfterWait: last("switchAfterWait"),
    delaySeconds: last("delaySeconds"),
  };
  const failover: Required<Failover> = {
    profiles: failoverFrom.profiles?.value ?? [],
    allowHarnessSwitch: failoverFrom.allowHarnessSwitch?.value ?? false,
    maxFailoversPerTurn: failoverFrom.maxFailoversPerTurn?.value ?? 2,
    waitMinutes: failoverFrom.waitMinutes?.value ?? 10,
    switchAfterWait: failoverFrom.switchAfterWait?.value ?? true,
    delaySeconds: failoverFrom.delaySeconds?.value ?? 0,
  };

  const values = {
    instructions: instructionsIn(said("instructions")),
    model: model.at("model"),
    effort: model.at("effort"),
    speed: model.at("speed"),
    subagentModel: replacing(said("subagentModel")),
    smallModel: replacing(said("smallModel")),
    imageModel: replacing(said("imageModel")),
    speechModel: replacing(said("speechModel")),
    speechInstructions: instructionsIn(said("speechInstructions")),
    failover,
    handover: handover.at("handover"),
    handoverOptions: byName(options === undefined ? [] : [options]),
    providers: byName(said("providers")),
    // Place before place: what a narrower one says of a family counts before what a wider one says of a model.
    engines: adding(said("engines")),
    restrictions: adding(said("restrictions")),
    modelSettings: adding(said("modelSettings")),
    limits: adding(said("limits")),
    plugins: pluginsWithin(layers, bounds),
    pluginOptions: byName(said("pluginOptions")),
    settleAfterDays: replacing(said("settleAfterDays")),
    settleWhenDone: settle.at("settleWhenDone"),
    settleDoneAfterHours: settle.at("settleDoneAfterHours"),
    level: replacing(said("level")),
    commits: byName(said("commits")),
    // Place before place: what one says of a kind counts before what a wider one says of an instance. See `levelOf`.
    equipment: adding(said("equipment")),
    mains: byName(said("mains")),
    eventWakesPerMinute: replacing(said("eventWakesPerMinute")),
    eventWakesPerHour: replacing(said("eventWakesPerHour")),
    startedAtOnce: replacing(said("startedAtOnce")),
    notifications: byName(said("notifications")),
    notificationChannels: replacing(said("notificationChannels")),
    isQuiet: replacing(said("isQuiet")),
    machines: byName(said("machines")),
    template: replacing(said("template")),
    repositories: adding(said("repositories")),
    approver: replacing(said("approver")),
    approverInstructions: instructionsIn(said("approverInstructions")),
    unanswered: replacing(said("unanswered")),
    view: replacing(said("view")),
    glance: replacing(said("glance")),
    panels: replacing(said("panels")),
  } satisfies Record<keyof Settings, unknown>;
  return {
    ...values,
    /** The same of `equipment`, for each that bounds it: see `levelIn` of `Instance.ts`. */
    equipmentWithin: bounds.map(({ layers: bound, isForOff }) => ({
      said: bound.flatMap(({ source, settings: { equipment } }) => (equipment ? [{ source, value: equipment }] : [])),
      isForOff,
    })),
    /** `takes` of `Within`. */
    takenAlong: takes,
    /** Those of agents, each of which holds the thread beside `level`. */
    agentLevels: levels,
    failoverFrom,
    awakeShares: awakeSharesIn(layers),
    pickerFrom: { model: model.source, handover: handover.source, settle: settle.source },
    /** The zone that this is in; none for what holds everywhere. */
    zone: layers.find(({ source }) => source.kind === "zone")?.source,
    projectIds: layers.flatMap(({ source }) =>
      source.kind === "project" && source.id !== null ? [ProjectId.make(source.id)] : [],
    ),
  };
}
export type Resolved = ReturnType<typeof resolve>;

/** What applies even without a zone or project. */
export const everywhere = ({
  settings,
  presets,
}: {
  readonly settings: GlobalSettings;
  readonly presets: ReadonlyArray<Preset>;
}): Resolved => resolve(layersOf(settings, undefined, [], presets));

/** A profile has its own choices. Fallback models must not borrow another model's options. */
export function defaultChoice(settings: Resolved, model: Chosen, own: Settings = {}) {
  if (typeof model !== "string" || (model !== settings.model?.value && model !== own.model)) {
    return { model, effort: null };
  }
  const complete = own.model !== undefined && (own.effort !== undefined || own.speed !== undefined);
  const effort = own.effort ?? (complete ? null : (settings.effort?.value ?? null));
  const speed = own.speed ?? (complete || model !== settings.model?.value ? undefined : settings.speed?.value);
  return { model, effort, ...(speed === undefined ? {} : { speed }) };
}

/** Whether threads may use a model. A provider nobody spoke of is open to all. */
export const allowsModel = ({ providers }: Pick<Resolved, "providers">, model: ModelId): boolean =>
  providers.get(partsOf(model).provider)?.value ?? true;

/** Whether agents have what a plugin has for them. They do where nobody said otherwise. */
export const usesPlugin = ({ plugins }: Pick<Resolved, "plugins">, id: PluginId): boolean =>
  plugins.get(id)?.value ?? true;

/** An option that is a model or a profile, if any place says one. */
export const modelOption = (
  { pluginOptions }: Pick<Resolved, "pluginOptions">,
  name: string,
): Said<Chosen> | undefined => {
  const said = pluginOptions.get(name);
  const chosen = said === undefined ? undefined : chosenIn(said.value);
  return said === undefined || chosen === undefined ? undefined : { source: said.source, value: chosen };
};

export const levelIn = ({ level }: Pick<Resolved, "level">): LevelId => level?.value ?? USUAL_LEVEL;

export const unansweredIn = ({ unanswered }: Pick<Resolved, "unanswered">): Unanswered => unanswered?.value ?? "goOn";

/** `eventWakesPerMinute` and `eventWakesPerHour` when no settings say. */
export const EVENT_WAKES_PER_MINUTE = 10;
export const EVENT_WAKES_PER_HOUR = 120;

/** How often what goes on beside a thread may begin a turn of its agent. */
export interface WakeLimits {
  readonly perMinute: number;
  readonly perHour: number;
}
export const wakeLimitsIn = ({
  eventWakesPerMinute,
  eventWakesPerHour,
}: Pick<Resolved, "eventWakesPerMinute" | "eventWakesPerHour">): WakeLimits => ({
  perMinute: eventWakesPerMinute?.value ?? EVENT_WAKES_PER_MINUTE,
  perHour: eventWakesPerHour?.value ?? EVENT_WAKES_PER_HOUR,
});

/** `startedAtOnce` when no settings say. */
export const USUALLY_STARTED_AT_ONCE = 5;
export const startedAtOnceIn = ({ startedAtOnce }: Pick<Resolved, "startedAtOnce">): number =>
  startedAtOnce?.value ?? USUALLY_STARTED_AT_ONCE;

/** How long environments stay that Loft made: each number on its own, a template's before that of any place. */
export const machineSettings = ({ machines }: Resolved, own: Retention = {}): Required<Retention> => ({
  ...USUAL,
  ...Object.fromEntries([...machines].flatMap(([name, { value }]) => (name === "atOnce" ? [] : [[name, value]]))),
  ...own,
});

/** The repositories that all places name, each once by the widest that does. */
export const repositoriesIn = ({ repositories }: Pick<Resolved, "repositories">): ReadonlyArray<Said<string>> => {
  const named = new Map<string, Said<string>>();
  for (const { source, value } of repositories) {
    for (const remote of value) {
      const name = repositoryOf(remote) ?? remote;
      if (!named.has(name)) {
        named.set(name, { source, value: remote });
      }
    }
  }
  return [...named.values()];
};
