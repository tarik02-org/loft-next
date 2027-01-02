import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { LevelId } from "./LevelId.ts";
import type { Effort, ModelId } from "./Model.ts";
import type { NotificationChoice } from "./NotificationChoice.ts";
import type { Chosen, ProfileId } from "./Profile.ts";
import { MACHINE_SPANS, USUAL } from "./Retention.ts";
import { hoursAfterDone, SETTLE_AFTER_DAYS, SETTLE_AFTER_HOURS } from "./settling.ts";
import {
  FAILOVER_DELAY_SECONDS,
  FAILOVER_WAIT_MINUTES,
  levelIn,
  SETTLE_DAYS,
  startedAtOnceIn,
  unansweredIn,
  wakeLimitsIn,
} from "./Settings.ts";
import type { Failover, Resolved, Said, Settings, Source } from "./Settings.ts";
import type { SettingsChange } from "./SettingsChange.ts";
import type { SettingsPart } from "./SettingsPart.ts";
import { BACKUPS, NOTIFICATIONS, PERMISSIONS, PLACE, TASKS } from "./settingsPages.ts";
import type { KnownPageName } from "./settingsPages.ts";
import { wholeIn } from "./limits.ts";
import type { Span } from "./limits.ts";

// What settings say, in words, and which of them an agent may propose to change.

/** What people call what settings have only the IDs of. */
export interface Named {
  readonly model: (id: ModelId) => string;
  readonly profile: (id: ProfileId) => string;
  readonly level: (id: LevelId) => string;
}

export interface SettingValue {
  readonly words: string;
  /** The place that says it; none where nobody does. */
  readonly source: Source | undefined;
}

/** What an agent wants a setting to be. Names of models are known by now. */
export type WantedValue = boolean | number | { readonly model: Chosen; readonly effort?: Effort };

interface Proposable {
  /** What it can be, for agents. */
  readonly takes: string;
  /** Nothing for what it cannot be. */
  readonly change: (wanted: WantedValue) => SettingsChange | undefined;
}

interface KnownSetting {
  readonly page: KnownPageName;
  readonly part: SettingsPart;
  readonly value: (said: Resolved, named: Named) => SettingValue;
  /** Left out for all that only the person changes: what it does not name cannot be proposed. */
  readonly proposable?: Proposable;
}

const onOff = (isOn: boolean) => (isOn ? "On" : "Off");
const counted = (unit: string, zero: string) => (count: number) =>
  count === 0 ? zero : `${count} ${unit}${count === 1 ? "" : "s"}`;
const never = (unit: string) => counted(unit, "Never");

const valueOf = <A>(said: Said<A> | undefined, usual: A, inWords: (value: A) => string): SettingValue => ({
  words: inWords(said === undefined ? usual : said.value),
  source: said?.source,
});

const switched = (changeTo: (isOn: boolean) => SettingsChange): Proposable => ({
  takes: "true or false",
  change: (wanted) => (typeof wanted === "boolean" ? changeTo(wanted) : undefined),
});
const number = (span: Span, unit: string, changeTo: (count: number) => SettingsChange): Proposable => {
  const isIn = Schema.is(wholeIn(span));
  return {
    takes: `a whole number of ${unit} from ${span.min} to ${span.max}`,
    change: (wanted) => (isIn(wanted) ? changeTo(wanted) : undefined),
  };
};

const chosenInWords = (chosen: Chosen, { model, profile }: Named): string =>
  typeof chosen === "string" ? model(chosen) : `Profile “${profile(chosen.profile)}”`;
const modelValue = (said: Said<Chosen> | undefined, named: Named, usual: string): SettingValue => ({
  words: said === undefined ? usual : chosenInWords(said.value, named),
  source: said?.source,
});
const choosing = (changeTo: (model: Chosen) => SettingsChange): Proposable => ({
  takes: "a model by its name or ID, or a `profile` in place of `value`",
  change: (wanted) => (typeof wanted === "object" && wanted.effort === undefined ? changeTo(wanted.model) : undefined),
});

const toldOf = (part: SettingsPart, choice: NotificationChoice): KnownSetting => ({
  page: "notifications",
  part,
  value: ({ notifications }) => valueOf(notifications.get(choice), true, onOff),
  proposable: switched((isOn) => ({ notifications: { [choice]: isOn } })),
});

const backup = <K extends Exclude<keyof Failover, "profiles">>(
  key: K,
  inWords: (value: Required<Failover>[K]) => string,
  proposable?: Proposable,
): KnownSetting => ({
  page: "harnesses",
  part: BACKUPS[key],
  value: ({ failover, failoverFrom }) => ({ words: inWords(failover[key]), source: failoverFrom[key]?.source }),
  ...(proposable === undefined ? {} : { proposable }),
});

const machine = (
  key: keyof typeof USUAL,
  inWords: (count: number) => string,
  proposable?: Proposable,
): KnownSetting => ({
  page: "general",
  part: PLACE[key],
  value: ({ machines }) => valueOf(machines.get(key), USUAL[key], inWords),
  ...(proposable === undefined ? {} : { proposable }),
});

const MOST_FAILOVERS: Span = { min: 0, max: 20 };
const MOST_HOURS = SETTLE_DAYS.max * 24;
const isHours = Schema.is(wholeIn({ min: 0, max: MOST_HOURS }));

/** Those whose value can be said in a line. Another one that agents may propose is a line here. */
export const KNOWN_SETTINGS: ReadonlyArray<KnownSetting> = [
  {
    page: "general",
    part: PLACE.newThreads,
    value: ({ model, effort, speed }, named) => ({
      words: [
        model === undefined ? "Last used" : chosenInWords(model.value, named),
        ...(effort === undefined ? [] : [`${effort.value} effort`]),
        ...(speed === undefined || speed.value === "normal" ? [] : [speed.value]),
      ].join(", "),
      source: (model ?? effort ?? speed)?.source,
    }),
    proposable: {
      takes: "a model by its name or ID, with an `effort` if it should have one, or a `profile` in place of both",
      change: (wanted) =>
        typeof wanted === "object" && (typeof wanted.model === "string" || wanted.effort === undefined)
          ? { model: wanted.model, effort: wanted.effort ?? null, speed: null }
          : undefined,
    },
  },
  {
    page: "general",
    part: PLACE.subagents,
    value: ({ subagentModel }, named) => modelValue(subagentModel, named, "Same as the thread"),
    proposable: choosing((subagentModel) => ({ subagentModel })),
  },
  {
    page: "permissions",
    part: PERMISSIONS.level,
    value: (said, { level }) => ({ words: level(levelIn(said)), source: said.level?.source }),
  },
  {
    page: "general",
    part: PLACE.settle,
    value: ({ settleAfterDays }) => valueOf(settleAfterDays, SETTLE_AFTER_DAYS, never("day")),
    proposable: number(SETTLE_DAYS, "days, where 0 is never,", (settleAfterDays) => ({ settleAfterDays })),
  },
  {
    page: "general",
    part: PLACE.settleWhenDone,
    value: (said) => {
      const hours = hoursAfterDone(said);
      return {
        words: hours === null ? "Never" : hours === 0 ? "At once" : `After ${counted("hour", "")(hours)}`,
        source: said.pickerFrom.settle,
      };
    },
    proposable: {
      takes: `false for never, or after how many hours, from 0 to ${MOST_HOURS}`,
      change: (wanted) => {
        const hours = wanted === true ? SETTLE_AFTER_HOURS : wanted;
        return hours === false
          ? { settleWhenDone: false, settleDoneAfterHours: null }
          : isHours(hours)
            ? { settleWhenDone: true, settleDoneAfterHours: hours }
            : undefined;
      },
    },
  },
  {
    page: "general",
    part: PLACE.minuteWakes,
    value: (said) => ({ words: String(wakeLimitsIn(said).perMinute), source: said.eventWakesPerMinute?.source }),
  },
  {
    page: "general",
    part: PLACE.hourWakes,
    value: (said) => ({ words: String(wakeLimitsIn(said).perHour), source: said.eventWakesPerHour?.source }),
  },
  {
    page: "general",
    part: PLACE.startedAtOnce,
    value: (said) => ({ words: String(startedAtOnceIn(said)), source: said.startedAtOnce?.source }),
  },
  {
    page: "general",
    part: PLACE.quiet,
    value: ({ isQuiet }) => valueOf(isQuiet, false, onOff),
    proposable: switched((isQuiet) => ({ isQuiet })),
  },
  machine(
    "coolAfterMinutes",
    never("minute"),
    number(MACHINE_SPANS.coolAfterMinutes, "minutes, where 0 is never,", (coolAfterMinutes) => ({
      machines: { coolAfterMinutes },
    })),
  ),
  machine("archiveAfterDays", never("day")),
  machine("deleteAfterDays", never("day")),
  machine("longestRunHours", never("hour")),
  toldOf(NOTIFICATIONS.asks, "asks"),
  toldOf(NOTIFICATIONS.failed, "failed"),
  toldOf(NOTIFICATIONS.done, "done"),
  toldOf(NOTIFICATIONS.names, "names"),
  backup("allowHarnessSwitch", onOff),
  backup(
    "waitMinutes",
    never("minute"),
    number(FAILOVER_WAIT_MINUTES, "minutes", (waitMinutes) => ({ failover: { waitMinutes } })),
  ),
  backup(
    "switchAfterWait",
    onOff,
    switched((switchAfterWait) => ({ failover: { switchAfterWait } })),
  ),
  backup(
    "maxFailoversPerTurn",
    counted("switch", "Never"),
    number(MOST_FAILOVERS, "switches", (maxFailoversPerTurn) => ({ failover: { maxFailoversPerTurn } })),
  ),
  backup(
    "delaySeconds",
    counted("second", "At once"),
    number(FAILOVER_DELAY_SECONDS, "seconds", (delaySeconds) => ({ failover: { delaySeconds } })),
  ),
  {
    page: "tasks",
    part: TASKS.small,
    // Only the person changes it: the approver may have this model.
    value: ({ smallModel }, named) => modelValue(smallModel, named, "The provider's cheapest"),
  },
  {
    page: "permissions",
    part: PERMISSIONS.unanswered,
    value: (said) => ({
      words: unansweredIn(said) === "goOn" ? "Agents continue" : "Agents wait",
      source: said.unanswered?.source,
    }),
  },
];

export const knownSetting = (page: string, row: string | undefined): KnownSetting | undefined =>
  KNOWN_SETTINGS.find((one) => one.page === page && one.part.id === row);

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
type Values = Readonly<Record<string, unknown>>;

/** What a place says itself of all that a change speaks of, as the change that leads back there. */
export function saidBefore(settings: Settings, change: SettingsChange): SettingsChange {
  const beside = (own: Values, wanted: Values): Values =>
    Object.fromEntries(
      Object.entries(wanted).map(([key, value]) => {
        const before = own[key];
        // A model or a profile is one value, and not several by their names.
        return [
          key,
          NAMED.has(key) && isRecord(value) ? beside(isRecord(before) ? before : {}, value) : (before ?? null),
        ];
      }),
    );
  return beside(settings, change);
}
const NAMED: ReadonlySet<string> = new Set<keyof Settings>(["failover", "machines", "notifications"]);

/** Whether a place says all that a change would have it say. */
export const saysAlready = (settings: Settings, change: SettingsChange): boolean =>
  Equal.equals(saidBefore(settings, change), change);
