import { readBy } from "@loft/utils/answering";
import type { EngineId } from "@loft/domain/Engine";
import type { Model } from "@loft/domain/Model";
import { ANY_MODEL, isMeant, modelNamed, whichInWords } from "@loft/domain/Restriction";
import type { Runner, Which } from "@loft/domain/Restriction";
import type * as Settings from "@loft/domain/Settings";
import { byName } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { routesFor } from "@loft/domain/whoRuns";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { OneOf } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { fromOrReset, SectionSource, SettingsRow, SettingsSection, sourceName } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import { PlusIcon, SlidersHorizontalIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { usePlaceSettings } from "#/components/settings/place.tsx";
import { HowDialog } from "#/components/settings/agents/HowDialog.tsx";
import { hasChoice } from "#/components/settings/agents/Restrictions.tsx";
import { WhichMark } from "#/components/settings/agents/WhichMark.tsx";
import { WhichModels } from "#/components/settings/agents/WhichModels.tsx";
import { familiesIn, inOrder, offering, providing, standingOf } from "@loft/client/settings/standing";
import { settingsInWords } from "@loft/client/models/settingsWords";
import { useEngines } from "@loft/client/queries/models";
import { useEngineNames } from "@loft/client/queries/engineNames";

/** No name of one. */
const ANY_PROVIDER = "";

type Engines = NonNullable<Settings.Settings["engines"]>;
type Work = NonNullable<Settings.Settings["modelSettings"]>;

interface AgentsProps {
  readonly part: SettingsPart;
  readonly models: ReadonlyArray<Model>;
  readonly providers: ReadonlyArray<string>;
}

/** Which agent runs which models where nobody chooses. */
export function Harnesses({ part, models, providers }: AgentsProps) {
  const {
    local,
    modelSources: aboveWork,
    lockedModels,
    settings: value,
    there: settings,
    inherited,
    change,
  } = usePlaceSettings();
  const { engines: own = {}, modelSettings: ownWork = {} } = value;
  const onChange = (engines: Engines) => change(withSaid(value, { engines }));
  const onWork = (modelSettings: Work) => change(withSaid(value, { modelSettings }));
  const engines = useEngines();
  const nameOf = useEngineNames();
  const [isAdding, setIsAdding] = useState(false);
  const [changing, setChanging] = useState<Which>();

  const above = byName(inherited.engines);
  const listed = [...above.keys(), ...Object.keys(own), ...aboveWork.keys(), ...Object.keys(ownWork)];
  if (models.length === 0 && listed.length === 0) {
    return null;
  }
  const isAgentAsked = hasChoice(engines, providers) || above.size > 0 || Object.keys(own).length > 0;
  const running = engines.map(({ id }) => id);
  const names = { model: modelNamed(models) };
  const noteOn = (which: Which, runner: Runner): string | undefined => {
    if (running.length === 0) {
      // Nobody has said yet which there are.
      return undefined;
    }
    const { engine } = runner;
    const standing = standingOf({ which, ...runner }, settings, models, running);
    switch (standing._tag) {
      case "Fine":
        return undefined;
      case "Forbidden":
        return "A restriction rules this out.";
      case "NotThrough":
        return `Not available through ${standing.providers.join(" or ")} here, so another provider is used.`;
      case "Off": {
        const { instead } = standing;
        const others = instead.map(nameOf).join(" and ");
        return `${nameOf(engine)} is turned off. ${others === "" ? "Nothing runs these models now" : `${others} ${instead.length === 1 ? "runs" : "run"} them instead`}.`;
      }
    }
  };
  /** What runs them where nobody chooses, as far as one can say so of all of them. */
  const engineOf = (which: Which) => {
    const said = own[which] ?? above.get(which)?.value;
    const first = models.find((model) => isMeant(which, model));
    const id = said?.engine ?? (first && routesFor(settings, models, first.id)[0]?.engine);
    return engines.find((one) => one.id === id);
  };
  return (
    <SettingsSection
      {...part}
      action={
        <Button
          size="xs"
          variant="outline"
          aria-label={`Add to ${part.title}`}
          onClick={() => {
            setIsAdding(true);
          }}
        >
          <PlusIcon />
          Add
        </Button>
      }
    >
      {inOrder([...listed, ANY_MODEL]).map((which) => {
        const said = own[which];
        const from = above.get(which);
        const runner = said ?? from?.value;
        const { engine, providers: through } = runner ?? {};
        const title = which === ANY_MODEL ? "Any other model" : whichInWords(which, names);
        const able = offering(which, models);
        const saidWork = ownWork[which] ?? {};
        const fromAbove = aboveWork.get(which);
        return (
          <SettingsRow
            key={which}
            id={null}
            title={title}
            mark={<WhichMark which={which} models={models} />}
            description={runner && noteOn(which, runner)}
            isChanged={local.engines?.[which] !== undefined || local.modelSettings?.[which] !== undefined}
            {...fromOrReset(said, from?.source, () => {
              onChange(withSaid(own, { [which]: undefined }));
            })}
            control={
              isAgentAsked && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Select<EngineId | "">
                    aria-label={`Harness of: ${title}`}
                    className="w-44"
                    value={engine ?? ""}
                    options={[
                      ...(engine === undefined
                        ? [["", which === ANY_MODEL ? "First available" : "Default"] as const]
                        : []),
                      ...[
                        ...new Set([
                          ...running.filter((id) => able.has(id)),
                          ...(engine === undefined ? [] : [engine]),
                        ]),
                      ].map((id) => [id, nameOf(id)] as const),
                    ]}
                    onChange={(next) => {
                      if (next !== "") {
                        const having = providing(which, next, models);
                        onChange({
                          ...own,
                          [which]: runnerOf(
                            next,
                            through?.filter((one) => having.includes(one)),
                          ),
                        });
                      }
                    }}
                  />
                  {engine !== undefined && (
                    <Through
                      title={title}
                      engine={engine}
                      providers={through ?? []}
                      all={providing(which, engine, models)}
                      onChange={(next) => {
                        onChange({ ...own, [which]: next });
                      }}
                    />
                  )}
                </div>
              )
            }
          >
            <div className={cn("flex flex-wrap items-center gap-1.5 pt-1.5", which !== ANY_MODEL && "ps-8")}>
              {fromAbove?.map(({ source, value: work }) => (
                <Fragment key={`${source.kind}:${source.id}`}>
                  {source.kind === "preset" && <SectionSource title={title} from={source} />}
                  {settingsInWords(work).map((words) => (
                    <span key={words} className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {words} from {sourceName(source)}
                    </span>
                  ))}
                </Fragment>
              ))}
              <Button
                size="xs"
                variant={Object.keys(saidWork).length === 0 ? "ghost-muted" : "outline"}
                aria-label={`How it works: ${title}`}
                onClick={() => {
                  setChanging(which);
                }}
              >
                <SlidersHorizontalIcon />
                {settingsInWords(saidWork).join(" · ") || (fromAbove === undefined ? "Default" : "Change")}
              </Button>
            </div>
          </SettingsRow>
        );
      })}
      <DialogPresence>
        {isAdding ? (
          <DefaultDialog
            models={models}
            inherited={above}
            onSave={(which, runner) => {
              onChange({ ...own, [which]: runner });
            }}
            onClose={() => {
              setIsAdding(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
      <DialogPresence>
        {changing === undefined ? undefined : (
          <HowDialog
            title={
              changing === ANY_MODEL
                ? "How any other model works"
                : `How ${lowered(whichInWords(changing, names))} work`
            }
            which={changing}
            models={models}
            engine={engineOf(changing)}
            value={ownWork[changing] ?? {}}
            enforced={lockedModels.get(changing)}
            onSave={(next) => {
              onWork(withSaid(ownWork, { [changing]: next }));
            }}
            onClose={() => {
              setChanging(undefined);
            }}
          />
        )}
      </DialogPresence>
    </SettingsSection>
  );
}

/** `All Claude models` within a sentence. */
const lowered = (words: string) => words.replace(/^All /, "all ");

/** Without a provider, it is any. */
const runnerOf = (engine: EngineId, [first, ...others]: ReadonlyArray<string> = []): Runner =>
  first === undefined ? { engine } : { engine, providers: [first, ...others] };

interface ThroughProps {
  readonly title: string;
  readonly engine: EngineId;
  /** The first that can. */
  readonly providers: ReadonlyArray<string>;
  /** Those that have the models. */
  readonly all: ReadonlyArray<string>;
  readonly onChange: (runner: Runner) => void;
}

/** Through which provider, where there are several, and through which ones while that cannot. */
function Through({ title, engine, providers, all, onChange }: ThroughProps) {
  if (all.length < 2 && providers.length === 0) {
    return null;
  }
  const left = all.filter((name) => !providers.includes(name));
  const places = left.length === 0 ? providers : [...providers, ANY_PROVIDER];
  return (
    <div className="flex flex-col gap-1.5">
      {places.map((provider, at) => (
        <Select
          key={provider}
          aria-label={at === 0 ? `Provider of: ${title}` : `Provider ${at + 1} of: ${title}`}
          className="w-44"
          value={provider}
          options={[
            [ANY_PROVIDER, at === 0 ? "Any provider" : provider === ANY_PROVIDER ? "Then no other" : "Remove"],
            ...(provider === ANY_PROVIDER ? left : [...new Set([...all, ...providers])]).map(
              (name) => [name, `${at === 0 ? "Through" : "Then"} ${name}`] as const,
            ),
          ]}
          onChange={(next) => {
            // One that has a place already trades with this one.
            const others = places
              .map((name, place) => (place === at ? next : name === next ? provider : name))
              .filter((name) => name !== ANY_PROVIDER);
            onChange(runnerOf(engine, others));
          }}
        />
      ))}
    </div>
  );
}

interface DefaultDialogProps {
  readonly inherited: ReadonlyMap<Which, Settings.Said<Runner>>;
  readonly models: ReadonlyArray<Model>;
  readonly onSave: (which: Which, runner: Runner) => void;
  readonly onClose: () => void;
}

function DefaultDialog({ inherited, models, onSave, onClose }: DefaultDialogProps) {
  const engines = useEngines();
  const [which, setWhich] = useState<Which | undefined>(familiesIn(models)[0]);
  const [chosen, setChosen] = useState<EngineId>();
  const [asked, setAsked] = useState(ANY_PROVIDER);
  const able = which === undefined ? new Set(engines.map(({ id }) => id)) : offering(which, models);
  const options = engines.filter(({ id }) => able.has(id));
  const engine = options.length === 1 ? options[0]?.id : options.some(({ id }) => id === chosen) ? chosen : undefined;
  const through = which === undefined ? [] : providing(which, engine, models);
  const provider = through.length > 1 && through.includes(asked) ? asked : ANY_PROVIDER;
  return (
    <FormDialog
      title="New default"
      onClose={onClose}
      onSubmit={() =>
        readBy(() => {
          if (which === undefined) {
            throw new Error("Choose models");
          }
          const from = inherited.get(which)?.source;
          if (from?.enforced) {
            throw new Error(`Enforced by ${sourceName(from)}. Choose other models.`);
          }
          if (engine === undefined) {
            throw new Error("Choose a harness");
          }
          onSave(which, runnerOf(engine, provider === ANY_PROVIDER ? [] : [provider]));
        })
      }
    >
      <WhichModels models={models} hasAll={false} value={which} onChange={setWhich} />
      <OneOf label="Harness" options={options} value={engine} onChange={setChosen} />
      {through.length > 1 && (
        <OneOf
          label="Provider"
          options={[{ id: ANY_PROVIDER, name: "Any provider" }, ...through.map((name) => ({ id: name, name }))]}
          value={provider}
          onChange={setAsked}
        />
      )}
    </FormDialog>
  );
}
