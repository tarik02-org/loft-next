import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { ActiveChannels } from "./NotificationChoice.ts";
import { CommitSettings } from "./CommitSettings.ts";
import { CredentialRef } from "./Credential.ts";
import { Level } from "./Equipment.ts";
import { LevelId } from "./LevelId.ts";
import { Line } from "./Permission.ts";
import type { Policy } from "./Policy.ts";
import { Effort, Speed } from "./Model.ts";
import { Chosen } from "./Profile.ts";
import { Limit, ModelSettings } from "./ModelSettings.ts";
import { Restriction, Runner } from "./Restriction.ts";
import { ProjectId } from "./Project.ts";
import { MachineSettings } from "./Retention.ts";
import { TemplateId } from "./TemplateId.ts";

import { levelIn } from "./Instance.ts";
import * as JsonText from "@loft/utils/JsonText";
import type { Instance } from "./Instance.ts";
import { byName, ChosenForOne, Failover, ModelForOne, repositoriesIn, Source, Unanswered } from "./Settings.ts";
import type { Resolved, Said, Settings } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";

const said = <const Setting extends keyof Settings, Name extends Schema.Top, Value extends Schema.Top>(
  /** The field of the settings that it is from. */
  setting: Setting,
  /** Which of several it is, such as a provider or `mcp/grafana`; empty where there is one. */
  name: Name,
  value: Value,
) => Schema.Struct({ setting: Schema.Literal(setting), name, value, source: Source });

const alone = Schema.Literal("");
/** Something that holds in a project, with the place that says it. */
export const Fact = Schema.Union([
  said("notificationChannels", alone, ActiveChannels),
  said("instructions", alone, Schema.String),
  said("model", alone, Chosen),
  said("effort", alone, Effort),
  said("speed", alone, Speed),
  said("subagentModel", alone, Chosen),
  said("smallModel", alone, Chosen),
  said("imageModel", alone, ModelForOne),
  said("speechModel", alone, ChosenForOne),
  said("speechInstructions", alone, Schema.String),
  said("failover", Schema.Literal("profiles"), Failover.fields.profiles.schema),
  said("failover", Schema.Literal("allowHarnessSwitch"), Failover.fields.allowHarnessSwitch.schema),
  said("failover", Schema.Literal("maxFailoversPerTurn"), Failover.fields.maxFailoversPerTurn.schema),
  said("failover", Schema.Literal("waitMinutes"), Failover.fields.waitMinutes.schema),
  said("failover", Schema.Literal("switchAfterWait"), Failover.fields.switchAfterWait.schema),
  said("failover", Schema.Literal("delaySeconds"), Failover.fields.delaySeconds.schema),
  said("handover", alone, Schema.String),
  said("handoverOptions", Schema.String, Schema.Json),
  said("providers", Schema.String, Schema.Boolean),
  said("engines", Schema.String, Runner),
  said("restrictions", alone, Restriction),
  said("modelSettings", Schema.String, ModelSettings),
  said("limits", alone, Limit),
  said("plugins", Schema.String, Schema.Boolean),
  said("pluginOptions", Schema.String, Schema.Json),
  said("settleAfterDays", alone, Schema.Finite),
  said("settleWhenDone", alone, Schema.Boolean),
  said("settleDoneAfterHours", alone, Schema.Finite),
  said("commits", Schema.Literals(Struct.keys(CommitSettings.fields)), Schema.String),
  said("equipment", Schema.String, Level),
  said("mains", Schema.String, Schema.String),
  said("eventWakesPerMinute", alone, Schema.Finite),
  said("eventWakesPerHour", alone, Schema.Finite),
  said("startedAtOnce", alone, Schema.Finite),
  said("machines", Schema.Literals(Struct.keys(MachineSettings.fields)), Schema.Finite),
  said("isQuiet", alone, Schema.Boolean),
  said("level", alone, LevelId),
  said("approver", alone, Schema.String),
  said("approverInstructions", alone, Schema.String),
  said("unanswered", alone, Unanswered),
  said("template", alone, TemplateId),
  said("repositories", alone, Schema.String),
  /** By its name, with what it says. */
  Schema.Struct({
    setting: Schema.Literal("policies"),
    name: Schema.String,
    value: Schema.Array(Line),
    source: Source,
  }),
]);
export type Fact = typeof Fact.Type;

/** What a plugin or Loft keeps for a project, such as notes. */
export const KeptFor = Schema.Struct({
  projectId: ProjectId,
  /**
   * The zone it is kept in: a project that went to another one has left it behind. None for what is a part of the project,
   * and goes along with it.
   */
  zoneId: Schema.NullOr(ZoneId),
  count: Schema.Int,
  /** What people call one of it, and several. */
  one: Schema.String,
  several: Schema.String,
});
export type KeptFor = typeof KeptFor.Type;

/** A credential that it gets or loses with the place. Its own go along with it. */
const HadCredential = Schema.Struct({
  ref: CredentialRef,
  /** The project above that it belongs to; none for one of the zone. */
  projectId: Schema.NullOr(ProjectId),
});
/** What moving a project would change for it. All that is inside goes with it, and has the same come and go. */
export const MovePreview = Schema.Struct({
  /** Why it cannot be; nothing is changed then. */
  problem: Schema.NullOr(Schema.String),
  zone: Schema.Struct({ from: ZoneId, to: ZoneId }),
  comes: Schema.Array(Fact),
  goes: Schema.Array(Fact),
  credentials: Schema.Struct({ comes: Schema.Array(HadCredential), goes: Schema.Array(HadCredential) }),
  /** What is kept for parents, which it sees from then on, or no more, and what it leaves behind of its own. */
  kept: Schema.Struct({ comes: Schema.Array(KeptFor), goes: Schema.Array(KeptFor), stays: Schema.Array(KeptFor) }),
});
export type MovePreview = typeof MovePreview.Type;

const field = <const Setting extends string, const Name extends string, Value>(
  setting: Setting,
  name: Name,
  value: Said<Value> | undefined,
) => (value === undefined ? [] : [{ setting, name, ...value }]);
const one = <const Setting extends string, Value>(setting: Setting, value: Said<Value> | undefined) =>
  field(setting, "", value);
const each = <const Setting extends string, Value>(setting: Setting, values: ReadonlyArray<Said<Value>>) =>
  values.flatMap((single) => one(setting, single));
const named = <const Setting extends string, Value>(setting: Setting, values: ReadonlyMap<string, Said<Value>>) =>
  [...values].map(([name, { source, value }]) => ({ setting, name, source, value }));

/** What places say in lists, one by one. */
const eachOf = <Value>(lists: ReadonlyArray<Said<ReadonlyArray<Value>>>): ReadonlyArray<Said<Value>> =>
  lists.flatMap(({ source, value }) => value.map((single) => ({ source, value: single })));

/** What holds for everywhere alone, or is only about looks, does not change with the place. */
const UNMOVED: ReadonlyArray<Fact> = [];

/**
 * All that settings and policies say, one by one, with where each is from. Of equipment it is what they come to for each. Each
 * setting has its line here, or this does not compile.
 */
export function factsOf(
  settings: Resolved,
  instances: ReadonlyArray<Pick<Instance, "ref" | "usual">>,
  policies: ReadonlyArray<Pick<Policy, "id" | "name" | "lines">>,
): ReadonlyArray<Fact> {
  const facts = {
    instructions: each("instructions", settings.instructions),
    model: one("model", settings.model),
    effort: one("effort", settings.effort),
    speed: one("speed", settings.speed),
    subagentModel: one("subagentModel", settings.subagentModel),
    smallModel: one("smallModel", settings.smallModel),
    imageModel: one("imageModel", settings.imageModel),
    speechModel: one("speechModel", settings.speechModel),
    speechInstructions: each("speechInstructions", settings.speechInstructions),
    failover: [
      ...field("failover", "profiles", settings.failoverFrom.profiles),
      ...field("failover", "allowHarnessSwitch", settings.failoverFrom.allowHarnessSwitch),
      ...field("failover", "maxFailoversPerTurn", settings.failoverFrom.maxFailoversPerTurn),
      ...field("failover", "waitMinutes", settings.failoverFrom.waitMinutes),
      ...field("failover", "switchAfterWait", settings.failoverFrom.switchAfterWait),
      ...field("failover", "delaySeconds", settings.failoverFrom.delaySeconds),
    ],
    handover: one("handover", settings.handover),
    handoverOptions: named("handoverOptions", settings.handoverOptions),
    providers: named("providers", settings.providers),
    engines: named("engines", byName(settings.engines)),
    restrictions: each("restrictions", eachOf(settings.restrictions)),
    modelSettings: named("modelSettings", byName(settings.modelSettings)),
    limits: each("limits", eachOf(settings.limits)),
    plugins: named("plugins", settings.plugins),
    pluginOptions: named("pluginOptions", settings.pluginOptions),
    settleAfterDays: one("settleAfterDays", settings.settleAfterDays),
    settleWhenDone: one("settleWhenDone", settings.settleWhenDone),
    settleDoneAfterHours: one("settleDoneAfterHours", settings.settleDoneAfterHours),
    commits: Struct.keys(CommitSettings.fields).flatMap((name) => {
      const { source, value } = settings.commits.get(name) ?? {};
      return source === undefined || value === undefined ? [] : [{ setting: "commits" as const, name, source, value }];
    }),
    equipment: instances.flatMap((instance) => {
      const { level, source } = levelIn(settings, instance);
      return source === undefined ? [] : [{ setting: "equipment" as const, name: instance.ref, value: level, source }];
    }),
    mains: named("mains", settings.mains),
    eventWakesPerMinute: one("eventWakesPerMinute", settings.eventWakesPerMinute),
    eventWakesPerHour: one("eventWakesPerHour", settings.eventWakesPerHour),
    startedAtOnce: one("startedAtOnce", settings.startedAtOnce),
    machines: Struct.keys(MachineSettings.fields).flatMap((name) => {
      const { source, value } = settings.machines.get(name) ?? {};
      return source === undefined || value === undefined ? [] : [{ setting: "machines" as const, name, source, value }];
    }),
    isQuiet: one("isQuiet", settings.isQuiet),
    level: one("level", settings.level),
    approver: one("approver", settings.approver),
    approverInstructions: each("approverInstructions", settings.approverInstructions),
    unanswered: one("unanswered", settings.unanswered),
    template: one("template", settings.template),
    repositories: each("repositories", repositoriesIn(settings)),
    notifications: UNMOVED,
    notificationChannels: one("notificationChannels", settings.notificationChannels),
    view: UNMOVED,
    glance: UNMOVED,
    panels: UNMOVED,
  } satisfies Record<keyof Settings, ReadonlyArray<Fact>>;
  return [
    ...Object.values(facts).flat(),
    ...policies.map(({ id, name, lines }): Fact => ({
      setting: "policies",
      name,
      value: lines,
      source: { kind: "policy", id, name },
    })),
  ];
}

/** Enforcing the same value can still override what a thread chose for itself. */
export const factKey = ({ setting, name, value, source }: Fact): string =>
  JsonText.of([setting, name, value, source.enforced ?? false]);

/** Those of the first that the second does not have, whichever place says them. */
export const without = (facts: ReadonlyArray<Fact>, others: ReadonlyArray<Fact>): ReadonlyArray<Fact> => {
  const known = new Set(others.map(factKey));
  return facts.filter((fact) => !known.has(factKey(fact)));
};

/** What is another by it. */
export const changedBy = (before: ReadonlyArray<Fact>, after: ReadonlyArray<Fact>) => ({
  comes: without(after, before),
  goes: without(before, after),
});
