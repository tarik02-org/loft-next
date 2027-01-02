import { imageChoices } from "@loft/client/models/imageChoices";
import { speechChoices } from "@loft/client/models/speechChoices";
import { useHandoverWays } from "@loft/client/queries/handover";
import { useModels, useProfiles } from "@loft/client/queries/lists";
import { useImageModels, useSpeechModels } from "@loft/client/queries/models";
import { AUTOMATIC } from "@loft/domain/Handover";
import { MACHINE_SPANS, USUAL } from "@loft/domain/Retention";
import type * as Settings from "@loft/domain/Settings";
import {
  PICKERS,
  defaultChoice,
  EVENT_WAKES_PER_HOUR,
  EVENT_WAKES_PER_MINUTE,
  SETTLE_DAYS,
  STARTED_AT_ONCE,
  USUALLY_STARTED_AT_ONCE,
  WAKES,
} from "@loft/domain/Settings";
import { changedBy, withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import { isIn } from "@loft/domain/Zones";
import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import { useIsOff } from "@loft/plugin/kit/TurnedOff";
import { Select } from "@loft/ui/select";
import { useKeptField } from "@loft/ui/keptField";
import { NumberSetting } from "@loft/ui/NumberSetting";
import {
  fromOrReset,
  shownValue,
  Override,
  SectionSource,
  SettingsRow,
  SettingsSection,
  sourceName,
} from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { Textarea } from "@loft/ui/textarea";
import { cn } from "@loft/ui/utils";

import { usePlaceSettings, useChoicesOnly } from "#/components/settings/place.tsx";
import { SettleWait } from "#/components/settings/SettleWait.tsx";
import { Looked } from "#/components/handover/Looked.tsx";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { LevelRow } from "#/components/levels/LevelRow.tsx";
import { UnansweredRow } from "#/components/permissions/UnansweredRow.tsx";
import { CommitFields } from "#/components/settings/KeyFields.tsx";
import { EquipmentTable } from "#/components/settings/EquipmentTable.tsx";
import { ConnectionChoices } from "#/components/settings/connections/ConnectionChoices.tsx";
import { allServices } from "#/components/connections/services.ts";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";
import { ModelForOneRow } from "#/components/settings/agents/ModelForOneRow.tsx";
import { ModelRow, wordsOf } from "#/components/settings/agents/ModelRow.tsx";
import { ModelRules } from "#/components/settings/agents/ModelRules.tsx";
import { TaskModels } from "#/components/settings/agents/TaskModels.tsx";
import { useProviderNames } from "#/components/settings/providers/providerNames.ts";
import { useZonesOfProviders } from "#/components/settings/providers/zonesOfProviders.ts";
import { wayOptions } from "@loft/client/models/handoverWays";
import { offeredBy } from "@loft/client/models/modelChoice";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { SETTLE_AFTER_DAYS, SETTLE_AFTER_HOURS } from "@loft/domain/settling";
import { PLACE } from "@loft/domain/settingsPages";

interface SettingsFieldsProps {
  readonly section?: "all" | "general" | "agents" | "environments" | "permissions";
  readonly projectIds?: ReadonlyArray<ProjectId>;
}

interface InstructionsProps {
  readonly kept: string;
  readonly label?: string;
  readonly placeholder?: string | undefined;
  readonly rows?: number;
  readonly maxLength?: number;
  readonly onTell: (text: string) => Promise<unknown> | void;
}

/** Told once a person is done with them. What could not be saved stays in the field, and is told again as it is left. */
export function Instructions({
  kept,
  label = PLACE.instructions.title,
  placeholder = "Where things are, how to work, what not to do",
  rows = 5,
  maxLength,
  onTell,
}: InstructionsProps) {
  const { field } = useKeptField({ name: label, value: kept, isKept: true, onTell });
  return <Textarea rows={rows} maxLength={maxLength} aria-label={label} placeholder={placeholder} {...field} />;
}

/** The instruction fields share inheritance, search and enforcement. */
export function InstructionsSection({
  part,
  name,
  prefix,
  ...props
}: {
  readonly part: SettingsPart;
  readonly name: "instructions" | "approverInstructions" | "speechInstructions";
  readonly prefix: string;
} & Pick<InstructionsProps, "placeholder" | "rows">) {
  const { local, kept, settings, inherited, change, changed } = usePlaceSettings();
  const above = inherited[name];
  const preset = above.findLast(({ source }) => source.kind === "preset")?.source;
  const isSaid = local[name] !== undefined && preset?.enforced !== true;
  return (
    <SettingsSection
      {...part}
      plain
      isChanged={local[name] !== undefined}
      says={[settings[name] ?? ""]}
      action={
        (isSaid || preset !== undefined) && (
          <>
            {preset && <SectionSource title={part.title} from={preset} />}
            {isSaid && (
              <SectionSource
                title={part.title}
                onReset={() => {
                  change(withSaid(settings, { [name]: undefined }));
                }}
              />
            )}
          </>
        )
      }
      {...(preset?.enforced || above.length === 0
        ? {}
        : {
            description: `${prefix} ${above.map(({ source }) => sourceName(source)).join(" and ")}.`,
            more: above.map(({ source, value }) => (
              <p key={sourceName(source)} className="whitespace-pre-wrap">
                <span className="font-medium">{sourceName(source)}</span>: {value}
              </p>
            )),
            moreLabel: "Show them",
          })}
    >
      <Override from={preset}>
        <Instructions
          {...props}
          label={part.title}
          kept={preset?.enforced ? above.map(({ value }) => value).join("\n\n") : (kept[name] ?? "")}
          onTell={(text) => changed(withSaid(settings, { [name]: text }))}
        />
      </Override>
    </SettingsSection>
  );
}

type PlaceSettings = ReturnType<typeof usePlaceSettings>;

const pickerOf = ({ settings, local, inherited, change }: PlaceSettings, key: keyof typeof PICKERS) => {
  const keys = PICKERS[key];
  const here = keys.find((name) => local[name] !== undefined);
  return fromOrReset(here, inherited.pickerFrom[key], () => change(changedBy(settings, { [keys[0]]: null })));
};

/** The model that threads begin with. */
export function StartingModelRow({
  part,
  placeholder = "Last used",
}: {
  readonly part: SettingsPart;
  readonly placeholder?: string;
}) {
  const place = usePlaceSettings();
  const { settings, inherited, there, change } = place;
  const offered = offeredBy({ models: useModels(), profiles: useProfiles() }, there);
  const usual = settings.model ?? inherited.model?.value;
  return (
    <SettingsRow
      {...part}
      words={wordsOf(part, usual, offered)}
      {...pickerOf(place, "model")}
      control={
        <ModelPicker
          label="Model of new threads"
          placeholder={placeholder}
          side="bottom"
          className={cn("border-border", settings.model === undefined && "text-muted-foreground")}
          {...offered}
          agents={false}
          speeds
          value={usual === undefined ? undefined : defaultChoice(inherited, usual, settings)}
          onChange={({ model, effort, speed }) => {
            change(
              withSaid(settings, {
                model,
                effort: typeof model === "string" ? (effort ?? undefined) : undefined,
                speed: typeof model === "string" ? (speed ?? "normal") : undefined,
              }),
            );
          }}
        />
      }
    />
  );
}

/** What one place says; every field shows what it gets where it says nothing. */
export function SettingsFields({ section = "all", projectIds }: SettingsFieldsProps) {
  const place = usePlaceSettings();
  const { settings: value, local, inherited, there, zoneId, change: onChange, changed: onSave, kind } = place;
  const hasRules = kind === "project";
  const choicesOnly = useChoicesOnly();
  const models = useModels();
  const imageModels = useImageModels();
  const speechModels = useSpeechModels();
  const profiles = useProfiles();
  const ways = useHandoverWays();
  const names = useProviderNames();
  const zonesOf = useZonesOfProviders();
  const isOff = useIsOff();
  const { contributed } = usePlugins();
  const offered = offeredBy({ models, profiles }, there);
  const change = (next: Saying<Settings.Settings>) => {
    onChange(withSaid(value, next));
  };

  /** The same for what is typed: it ends once that is kept. */
  const keep = (next: Saying<Settings.Settings>) => onSave(withSaid(value, next));

  const picker = (key: keyof typeof PICKERS) => pickerOf(place, key);
  const way = value.handover ?? inherited.handover?.value ?? AUTOMATIC;
  const defaults = (
    <>
      <InstructionsSection part={PLACE.instructions} name="instructions" prefix="Added to those from" />
      <SettingsSection {...PLACE.models}>
        <StartingModelRow part={PLACE.newThreads} />
        <ModelRow
          part={PLACE.subagents}
          placeholder="Same as the thread"
          said={local.subagentModel}
          above={inherited.subagentModel}
          offered={offered}
          onSay={(subagentModel) => {
            change({ subagentModel });
          }}
        />
        <ModelForOneRow
          part={PLACE.images}
          said={local.imageModel}
          above={inherited.imageModel}
          choices={imageChoices(imageModels, {
            settings: there,
            chosen: shownValue(local.imageModel, inherited.imageModel),
            isSaidAbove: inherited.imageModel !== undefined,
          })}
          onSay={(imageModel) => {
            change({ imageModel });
          }}
        />
        <ModelForOneRow
          part={PLACE.speechModel}
          said={local.speechModel}
          above={inherited.speechModel}
          choices={speechChoices(speechModels, {
            settings: there,
            chosen: shownValue(local.speechModel, inherited.speechModel),
            isSaidAbove: inherited.speechModel !== undefined,
          })}
          onSay={(speechModel) => {
            change({ speechModel });
          }}
        />
        <SettingsRow
          {...PLACE.handover}
          {...picker("handover")}
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select
                aria-label="How threads are handed off"
                value={way}
                options={wayOptions(ways, way)}
                onChange={(handover) => {
                  change({ handover, handoverOptions: { [handover]: {} } });
                }}
              />
              <Looked way={way} plain={null}>
                {({ Options }) =>
                  Options && (
                    <Options
                      value={value.handoverOptions?.[way] ?? inherited.handoverOptions.get(way)?.value ?? {}}
                      models={offered.models}
                      isDisabled={false}
                      isSetting
                      onChange={(said) => {
                        change({ handover: way, handoverOptions: { [way]: said } });
                      }}
                    />
                  )
                }
              </Looked>
            </div>
          }
        />
      </SettingsSection>
      <InstructionsSection
        part={PLACE.speechInstructions}
        name="speechInstructions"
        prefix="Added to those from"
        rows={3}
        placeholder="Loft, kubectl, Grafana. Write numbers as digits."
      />
      <PlaceChoices options={addedTo(contributed, PlaceOptions).map(({ thing }) => thing)} />
      {(hasRules || choicesOnly) && <ConnectionChoices services={allServices(contributed)} />}
      {hasRules && <TaskModels />}
      {hasRules && <ModelRules />}
    </>
  );
  const threads = (
    <SettingsSection {...PLACE.threads}>
      <NumberSetting
        isKept
        part={PLACE.settle}
        said={local.settleAfterDays}
        above={inherited.settleAfterDays}
        usual={SETTLE_AFTER_DAYS}
        {...SETTLE_DAYS}
        onSay={(settleAfterDays) => keep({ settleAfterDays })}
      />
      <SettingsRow
        {...PLACE.settleWhenDone}
        {...picker("settle")}
        control={
          <SettleWait
            title={PLACE.settleWhenDone.title}
            hours={
              (value.settleWhenDone ?? inherited.settleWhenDone?.value) === false
                ? undefined
                : (value.settleDoneAfterHours ?? inherited.settleDoneAfterHours?.value ?? SETTLE_AFTER_HOURS)
            }
            onChange={(hours) => change({ settleWhenDone: hours !== undefined, settleDoneAfterHours: hours })}
            onSave={(hours) => keep({ settleWhenDone: true, settleDoneAfterHours: hours })}
          />
        }
      />
      <NumberSetting
        isKept
        part={PLACE.minuteWakes}
        said={local.eventWakesPerMinute}
        above={inherited.eventWakesPerMinute}
        usual={EVENT_WAKES_PER_MINUTE}
        {...WAKES}
        onSay={(eventWakesPerMinute) => keep({ eventWakesPerMinute })}
      />
      <NumberSetting
        isKept
        part={PLACE.hourWakes}
        said={local.eventWakesPerHour}
        above={inherited.eventWakesPerHour}
        usual={EVENT_WAKES_PER_HOUR}
        {...WAKES}
        onSay={(eventWakesPerHour) => keep({ eventWakesPerHour })}
      />
      <NumberSetting
        isKept
        part={PLACE.startedAtOnce}
        said={local.startedAtOnce}
        above={inherited.startedAtOnce}
        usual={USUALLY_STARTED_AT_ONCE}
        {...STARTED_AT_ONCE}
        onSay={(startedAtOnce) => keep({ startedAtOnce })}
      />
      <SettingsRow
        {...PLACE.quiet}
        {...fromOrReset(local.isQuiet, inherited.isQuiet?.source, () => {
          change({ isQuiet: undefined });
        })}
        control={
          <Switch
            aria-label={PLACE.quiet.title}
            checked={value.isQuiet ?? inherited.isQuiet?.value ?? false}
            onCheckedChange={(on) => {
              change({ isQuiet: on });
            }}
          />
        }
      />
    </SettingsSection>
  );
  const tools = (
    <>
      <CommitFields projectIds={projectIds} />
      <Switches
        part={PLACE.providers}
        // One that is off is so everywhere: no place can say otherwise.
        // Nor of one that is not for the zone.
        things={names
          .filter((name) => !isOff(PROVIDERS, name) && (zoneId === undefined || isIn(zonesOf(name), zoneId)))
          .map((name) => ({ name }))}
        own={local.providers ?? {}}
        inherited={inherited.providers}
        usual
        onChange={(next) => {
          change({ providers: next });
        }}
      />
      <EquipmentTable part={PLACE.equipment} place={place} />
    </>
  );
  const times = (
    <EnvironmentTimes
      hasShare={kind !== "global"}
      share={place.share}
      own={local.machines ?? {}}
      inherited={inherited.machines}
      onChange={(machines) => keep({ machines })}
    />
  );
  const permissions = (
    <>
      {hasRules && (
        <SettingsSection id={null} title={PLACE.level.title}>
          <LevelRow
            part={PLACE.level}
            said={local.level}
            above={inherited.level}
            onSay={(level) => change({ level })}
          />
          <UnansweredRow
            said={local.unanswered}
            above={inherited.unanswered}
            onSay={(unanswered) => change({ unanswered })}
          />
        </SettingsSection>
      )}
    </>
  );
  switch (section) {
    case "agents":
      return (
        <>
          {defaults}
          {tools}
        </>
      );
    case "general":
      return threads;
    case "environments":
      return times;
    case "permissions":
      return permissions;
    case "all":
      return (
        <>
          {defaults}
          {threads}
          {tools}
          {times}
          {permissions}
        </>
      );
  }
}

const TIMES = ["coolAfterMinutes", "archiveAfterDays", "deleteAfterDays", "longestRunHours"] as const;

type Times = NonNullable<Settings.Settings["machines"]>;

interface EnvironmentTimesProps {
  /** Of everywhere, each server has limits of its own. */
  readonly hasShare: boolean;
  /** Shares of the places around it hold beside its own, and not in its place. Only a preset that is used here does. */
  readonly share: Settings.Said<number> | undefined;
  readonly own: Times;
  readonly inherited: Settings.Resolved["machines"];
  readonly onChange: (own: Times) => Promise<unknown> | void;
}

/** How long environments that Loft makes stay as they are. */
const EnvironmentTimes = ({ hasShare, share, own, inherited, onChange }: EnvironmentTimesProps) => {
  return (
    <SettingsSection {...PLACE.templates}>
      {TIMES.map((key) => (
        <NumberSetting
          isKept
          key={key}
          part={PLACE[key]}
          said={own[key]}
          above={inherited.get(key)}
          usual={USUAL[key]}
          {...MACHINE_SPANS[key]}
          onSay={(value) => onChange(withSaid(own, { [key]: value }))}
        />
      ))}
      {hasShare && (
        <NumberSetting
          isKept
          part={PLACE.atOnce}
          said={own.atOnce}
          above={share}
          placeholder="Any"
          {...MACHINE_SPANS.atOnce}
          onSay={(atOnce) => onChange(withSaid(own, { atOnce }))}
        />
      )}
    </SettingsSection>
  );
};

interface SwitchesProps {
  readonly part: SettingsPart;
  /** `title` is what people call it, where that is not its name, and `row` what links to it have. */
  readonly things: ReadonlyArray<{
    readonly name: string;
    readonly title?: string;
    readonly description?: string;
    readonly row?: string;
  }>;
  readonly own: Readonly<Record<string, boolean>>;
  readonly inherited: ReadonlyMap<string, Settings.Said<boolean>>;
  /** What it is for a thing that no place speaks of. */
  readonly usual: boolean;
  /** Given for an agent, which can only turn something off: what it is called where it does not. */
  readonly left?: string;
  readonly onChange: (own: Readonly<Record<string, boolean>>) => void;
}

/** Things that are turned on and off, each by its name. */
export function Switches({ part, things, own, inherited, usual, left, onChange }: SwitchesProps) {
  if (things.length === 0) {
    return null;
  }
  const saidOf = new Map(Object.entries(own));
  return (
    <SettingsSection {...part}>
      {things.map(({ name, title = name, row = null, ...about }) => {
        const above = inherited.get(name);
        const said = saidOf.get(name);
        return (
          <SettingsRow
            key={name}
            id={row}
            title={title}
            {...about}
            {...fromOrReset(said, above?.source, () => {
              onChange(withSaid(own, { [name]: undefined }));
            })}
            control={
              left === undefined ? (
                <Switch
                  aria-label={title}
                  checked={shownValue(said, above) ?? usual}
                  onCheckedChange={(on) => {
                    onChange({ ...own, [name]: on });
                  }}
                />
              ) : (
                <Select<"left" | "off">
                  aria-label={title}
                  className={cn("w-44", said !== false && "text-muted-foreground")}
                  disabled={said === undefined && above?.value === false}
                  value={shownValue(said, above) === false ? "off" : "left"}
                  options={[
                    ["left", left],
                    ["off", "Off"],
                  ]}
                  onChange={(next) => {
                    onChange(withSaid(own, { [name]: next === "off" ? false : undefined }));
                  }}
                />
              )
            }
          />
        );
      })}
    </SettingsSection>
  );
}
